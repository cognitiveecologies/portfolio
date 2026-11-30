import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { basename, extname, join, resolve } from 'node:path';
import { db } from './db.ts';
import { EXPORTS_DIR, UPLOADS_DIR } from './paths.ts';
import { HttpError, slugify } from './http.ts';
import { getTheme } from '../themes/index.ts';
import { renderMarkdown } from './markdown.ts';
import type { PortfolioDoc, RenderContext } from '../shared/portfolio-doc.ts';
import type { StoredFile } from '../shared/types.ts';

const fileFor = (userId: number, id: number) =>
  db.prepare('SELECT * FROM files WHERE id = ? AND user_id = ?').get(id, userId) as unknown as StoredFile | undefined;

/** For the live page: images are served from /files, straight off disk. */
export function liveContext(userId: number): RenderContext {
  return {
    fileUrl: (id) => {
      const f = fileFor(userId, id);
      return f ? `/files/${encodeURIComponent(f.stored_path)}` : null;
    },
  };
}

export function renderLive(doc: PortfolioDoc, themeSlug: string, userId: number): string {
  return getTheme(themeSlug).render(doc, liveContext(userId));
}

const run = (cmd: string, args: string[], timeoutMs: number, cwd?: string) =>
  new Promise<void>((ok, fail) => {
    const child = spawn(cmd, args, { cwd, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', (c) => (err += c));
    const timer = setTimeout(() => { child.kill('SIGKILL'); fail(new Error(`${basename(cmd)} took longer than ${timeoutMs / 1000}s.`)); }, timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); fail(e); });
    child.on('close', (code) => { clearTimeout(timer); code === 0 ? ok() : fail(new Error(err.trim().split('\n').slice(-2).join(' ') || `${basename(cmd)} exited with ${code}`)); });
  });

/**
 * Runs Chrome until the PDF is written, then stops it and waits for it to be gone. Recent headless Chrome writes
 * the file promptly but often never exits, so waiting for it to end would always time out; and it must be fully
 * stopped before its scratch folder is deleted, or the deletion races with its last writes.
 */
function printPdf(chrome: string, args: string[], pdf: string, timeoutMs: number): Promise<void> {
  return new Promise((ok, fail) => {
    const child = spawn(chrome, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    let last = -1;
    let decided = false;
    let failure: Error | undefined;
    let killTimer: NodeJS.Timeout | undefined;
    const hasPdf = () => existsSync(pdf) && statSync(pdf).size > 0;
    child.stderr.on('data', (c) => (err += c));

    const stop = (e?: Error) => {
      if (decided) return;
      decided = true;
      failure = e;
      clearInterval(poll);
      clearTimeout(timer);
      child.kill('SIGTERM');
      killTimer = setTimeout(() => child.kill('SIGKILL'), 3000);
    };
    // Done once the file exists and hasn't grown between two checks.
    const poll = setInterval(() => {
      const size = existsSync(pdf) ? statSync(pdf).size : 0;
      if (size > 0 && size === last) stop();
      last = size;
    }, 400);
    const timer = setTimeout(() => stop(new Error(`Chrome took longer than ${timeoutMs / 1000}s.`)), timeoutMs);
    child.on('error', (e) => { stop(e); fail(e); });
    child.on('close', (code) => {
      clearTimeout(killTimer);
      if (!decided) stop(hasPdf() ? undefined : new Error(err.trim().split('\n').slice(-2).join(' ') || `Chrome exited with ${code}`));
      failure ? fail(failure) : ok();
    });
  });
}

/** Deleting scratch files must never be the reason an export fails. */
function tidy(path: string) {
  try { rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* left for the next sweep */ }
}

/** Clears scratch left behind by an export that was interrupted (a crash, or the Mac going to sleep mid-print). */
function sweepScratch() {
  if (!existsSync(EXPORTS_DIR)) return;
  for (const name of readdirSync(EXPORTS_DIR)) if (name.startsWith('.chrome-') || name.includes('-pdf-source-')) tidy(join(EXPORTS_DIR, name));
}

const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

/** A folder for this export, and a context that copies each image into its assets/ folder as it is asked for. */
function bundleContext(userId: number, dir: string): RenderContext {
  const assets = join(dir, 'assets');
  const seen = new Map<number, string | null>();
  return {
    fileUrl: (id) => {
      if (seen.has(id)) return seen.get(id)!;
      const f = fileFor(userId, id);
      const src = f ? resolve(UPLOADS_DIR, f.stored_path) : '';
      if (!f || !src.startsWith(UPLOADS_DIR) || !existsSync(src)) { seen.set(id, null); return null; }
      mkdirSync(assets, { recursive: true });
      const name = `${id}${extname(f.stored_path).toLowerCase()}`;
      copyFileSync(src, join(assets, name));
      seen.set(id, `assets/${name}`);
      return `assets/${name}`;
    },
  };
}

/** Large photos are scaled down (macOS's own `sips`) so a portfolio folder stays easy to email or host. */
export async function shrinkBigImages(dir: string) {
  const assets = join(dir, 'assets');
  if (!existsSync(assets)) return;
  for (const name of readdirSync(assets)) {
    const p = join(assets, name);
    if (statSync(p).size > 1_500_000 && /\.(jpe?g|png)$/i.test(name)) {
      try { await run('sips', ['-Z', '2400', p], 30_000); } catch { /* keep the original */ }
    }
  }
}

function exportDir(doc: PortfolioDoc, kind: string): { dir: string; name: string } {
  const name = `${slugify(doc.title) || 'portfolio'}-${kind}-${stamp()}`;
  const dir = join(EXPORTS_DIR, name);
  mkdirSync(dir, { recursive: true });
  return { dir, name };
}

async function zip(dir: string, name: string): Promise<string> {
  const out = join(EXPORTS_DIR, `${name}.zip`);
  try {
    await run('zip', ['-qr', out, name], 120_000, EXPORTS_DIR);
  } catch (e) {
    throw new HttpError(500, `Couldn't make the zip file: ${(e as Error).message}`);
  }
  return out;
}

export interface Exported { path: string; filename: string; contentType: string }

/** Writes a themed page (and its copied-in images) straight into `dir` — the shared core of exportHtml and publish. */
export function renderToDir(doc: PortfolioDoc, themeSlug: string, userId: number, dir: string) {
  mkdirSync(dir, { recursive: true });
  rmSync(join(dir, 'assets'), { recursive: true, force: true }); // drop images from a project no longer included
  writeFileSync(join(dir, 'index.html'), getTheme(themeSlug).render(doc, bundleContext(userId, dir)));
}

export async function exportHtml(doc: PortfolioDoc, themeSlug: string, userId: number): Promise<Exported> {
  const { dir, name } = exportDir(doc, 'site');
  renderToDir(doc, themeSlug, userId, dir);
  await shrinkBigImages(dir);
  return { path: await zip(dir, name), filename: `${name}.zip`, contentType: 'application/zip' };
}

export async function exportMarkdown(doc: PortfolioDoc, userId: number): Promise<Exported> {
  const { dir, name } = exportDir(doc, 'markdown');
  writeFileSync(join(dir, 'portfolio.md'), renderMarkdown(doc, bundleContext(userId, dir)));
  await shrinkBigImages(dir);
  return { path: await zip(dir, name), filename: `${name}.zip`, contentType: 'application/zip' };
}

const CHROMES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
];
export const findChrome = () => process.env.CHROME_BIN ?? CHROMES.find(existsSync) ?? null;

/** Prints the themed page to PDF with headless Chrome, so the PDF looks like the page. */
export async function exportPdf(doc: PortfolioDoc, themeSlug: string, userId: number): Promise<Exported> {
  const chrome = findChrome();
  if (!chrome) throw new HttpError(501, "PDF export needs Google Chrome (or Chromium, Brave or Edge), and none was found. Open the preview and use File → Print → Save as PDF instead.");
  sweepScratch();
  const { dir, name } = exportDir(doc, 'pdf-source');
  writeFileSync(join(dir, 'index.html'), getTheme(themeSlug).render(doc, bundleContext(userId, dir)));
  await shrinkBigImages(dir);
  const pdf = join(EXPORTS_DIR, `${name.replace('-pdf-source', '')}.pdf`);
  // A throwaway profile, so this can't collide with a Chrome the person already has open.
  const profile = mkdtempSync(join(EXPORTS_DIR, '.chrome-'));
  try {
    await printPdf(chrome, [
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-pdf-header-footer',
      `--user-data-dir=${profile}`, `--print-to-pdf=${pdf}`, `file://${join(dir, 'index.html')}`,
    ], pdf, 90_000);
  } catch (e) {
    throw new HttpError(500, `Chrome couldn't make the PDF: ${(e as Error).message}`);
  } finally {
    tidy(profile);
    tidy(dir); // the page was only scaffolding for the print
  }
  if (!existsSync(pdf)) throw new HttpError(500, "Chrome finished but didn't write a PDF.");
  return { path: pdf, filename: basename(pdf), contentType: 'application/pdf' };
}
