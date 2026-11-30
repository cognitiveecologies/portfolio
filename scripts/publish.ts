#!/usr/bin/env -S tsx
/**
 * Renders the portfolios listed in publish.config.json into a static-sites folder (one folder per site),
 * commits the result there as its own git repo, and pushes if that repo already has an "origin" remote.
 * The folder is PORTFOLIO_SITES_DIR, or ./sites-out (gitignored) by default.
 *
 * Usage: npm run publish:sites
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import '../server/env.ts';
import { db } from '../server/db.ts';
import { getPortfolio } from '../server/portfolios.ts';
import { renderToDir, shrinkBigImages } from '../server/export.ts';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CONFIG_PATH = process.env.PORTFOLIO_PUBLISH_CONFIG ?? join(ROOT, 'publish.config.json');
const SITES_DIR = process.env.PORTFOLIO_SITES_DIR || join(ROOT, 'sites-out');

interface SiteConfig { slug: string; portfolioId: number }

function loadConfig(): SiteConfig[] {
  if (!existsSync(CONFIG_PATH)) {
    throw new Error(
      `No publish.config.json found at ${CONFIG_PATH}.\n` +
      `Create one listing which portfolio feeds which site slug, e.g.:\n` +
      `[\n  { "slug": "tech", "portfolioId": 1 },\n  { "slug": "writing", "portfolioId": 2 },\n  { "slug": "academic", "portfolioId": 3 }\n]`,
    );
  }
  const sites = JSON.parse(readFileSync(CONFIG_PATH, 'utf8')) as SiteConfig[];
  if (!Array.isArray(sites) || sites.length === 0) throw new Error('publish.config.json must be a non-empty array of {slug, portfolioId}.');
  return sites;
}

function defaultUserId(): number {
  const row = db.prepare('SELECT id FROM users WHERE is_default = 1').get() as { id: number } | undefined;
  if (!row) throw new Error('No default profile found in the library.');
  return row.id;
}

function git(args: string[]) {
  execFileSync('git', args, { cwd: SITES_DIR, stdio: 'inherit' });
}

function hasOrigin(): boolean {
  try { execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: SITES_DIR, stdio: 'ignore' }); return true; }
  catch { return false; }
}

async function main() {
  const sites = loadConfig();
  const userId = defaultUserId();

  mkdirSync(SITES_DIR, { recursive: true });
  if (!existsSync(join(SITES_DIR, '.git'))) {
    git(['init']);
    git(['config', 'user.name', 'Portfolio Publisher']);
    git(['config', 'user.email', 'portfolio@localhost']);
  }

  for (const site of sites) {
    const portfolio = getPortfolio(site.portfolioId, userId);
    const dir = join(SITES_DIR, site.slug);
    renderToDir(portfolio.doc, portfolio.theme, userId, dir);
    await shrinkBigImages(dir);
    console.log(`Rendered "${portfolio.title}" (${portfolio.theme}) -> ${site.slug}/`);
  }

  git(['add', '-A']);
  try {
    git(['commit', '-m', `Publish ${new Date().toISOString()}\n\nRendered by Portfolio`]);
  } catch {
    console.log('Nothing changed since the last publish.');
    return;
  }

  if (hasOrigin()) {
    git(['push', 'origin', 'HEAD']);
    console.log('Pushed to origin.');
  } else {
    console.log(
      `Committed locally at ${SITES_DIR}.\n` +
      `To publish it, create an empty GitHub repo and run:\n` +
      `  cd "${SITES_DIR}"\n  git branch -M main\n  git remote add origin <your-repo-url>\n  git push -u origin main`,
    );
  }
}

main().catch((e) => { console.error(e.message); process.exit(1); });
