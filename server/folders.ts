import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECTS_DIR } from './paths.ts';
import { db } from './db.ts';
import { HttpError } from './http.ts';
import { SUGGEST_THRESHOLD, scoreMatch } from './matcher.ts';
import { privateTerms } from './notes-index.ts';
import { listProjects, writeProject } from './store.ts';
import type { InboxItem, Item, PullResult, SyncReport, User } from '../shared/types.ts';

/**
 * The software behind a Tech portfolio (optional: set PROJECTS_DIR): each app folder's README and CLAUDE.md, and that app's
 * section of a Design Decisions Catalog kept beside the folders, if there is one. The first two were written by an AI assistant about the app, so they are facts about it and never the writer's words;
 * they come in marked as condensed and can't be quoted. The catalog's quotation marks hold the writer's own messages, and only those spans come in as the writer's words, which is what pull-quotes may be taken from.
 */

export const CATALOG_FILE = 'Design-Decisions-Catalog.md';

/**
 * Optional settings in PROJECTS_DIR/portfolio-folders.json:
 *   personal: folder names never proposed on their own (apps about money, health, relationships or a life timeline);
 *             they can still be started by hand.
 *   aliases:  folder name -> the name the catalog uses for that app, when they differ.
 */
export const FOLDER_SETTINGS = 'portfolio-folders.json';
function folderSettings(root: string): { personal: Set<string>; alias: Record<string, string> } {
  try {
    const cfg = JSON.parse(readFileSync(join(root, FOLDER_SETTINGS), 'utf8')) as { personal?: unknown; aliases?: unknown };
    const personal = new Set(Array.isArray(cfg.personal) ? cfg.personal.map((x) => String(x).toLowerCase()) : []);
    const alias: Record<string, string> = {};
    if (cfg.aliases && typeof cfg.aliases === 'object') for (const [k, v] of Object.entries(cfg.aliases)) alias[k.toLowerCase()] = String(v);
    return { personal, alias };
  } catch { return { personal: new Set(), alias: {} }; }
}

const flat = (s: string) => s.replace(/\s+/g, ' ').trim();
const sha = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16);
const read = (f: string) => { try { return readFileSync(f, 'utf8'); } catch { return ''; } };
const mtime = (f: string) => { try { return statSync(f).mtimeMs; } catch { return 0; } };

// ---------- the catalog ----------

export interface CatalogApp { names: string[]; text: string }

/** One entry per "#### App: what it is (dates)" heading, with everything under it. */
export function parseCatalog(md: string): CatalogApp[] {
  const apps: CatalogApp[] = [];
  let cur: { head: string; lines: string[] } | null = null;
  const close = () => {
    if (!cur) return;
    const [before] = cur.head.split(':');
    const names = new Set<string>();
    for (const part of before.replace(/\((\d[^)]*)\)/g, '').split(/[()]/)) { const n = flat(part); if (n) names.add(n); }
    apps.push({ names: [...names], text: cur.lines.join('\n').trim() });
    cur = null;
  };
  for (const line of md.split('\n')) {
    if (/^#{1,4} /.test(line) && !/^#### /.test(line)) { close(); continue; } // a bigger heading ends the section
    const h = /^#### (.+)$/.exec(line);
    if (h) { close(); cur = { head: h[1], lines: [] }; continue; }
    cur?.lines.push(line);
  }
  close();
  return apps;
}

/** The writer's own words in a catalog section: whole quoted spans of five words or more, one line at a time, none of them joined with an ellipsis. */
export function quotedSpans(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split('\n')) {
    for (const m of line.matchAll(/"([^"\n]{20,}?)"/g)) {
      const s = m[1].trim();
      if (/…|\.\.\./.test(s) || s.split(/\s+/).length < 5 || out.includes(s)) continue;
      out.push(s);
    }
  }
  return out;
}

// ---------- the folders ----------

export interface FolderApp {
  folder: string;
  /** What to call it: the catalog's name if there is one, else the heading of its README, else the folder. */
  name: string;
  personal: boolean;
  readme: string;
  claude: string;
  catalog: CatalogApp | null;
}

const h1 = (md: string) => /^# (.+)$/m.exec(md)?.[1].trim() ?? '';
const title = (s: string) => s.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

export function scanFolders(root = PROJECTS_DIR): FolderApp[] {
  if (!existsSync(root)) return [];
  const catalog = parseCatalog(read(join(root, CATALOG_FILE)));
  const { personal, alias } = folderSettings(root);
  const out: FolderApp[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'portfolio-sites' || entry.name === 'sites-out') continue; // the last two are publish output
    const dir = join(root, entry.name);
    const readme = read(join(dir, 'README.md')) || read(join(dir, 'readme.md'));
    const claude = read(join(dir, 'CLAUDE.md'));
    const heading = h1(readme) || h1(claude);
    const wanted = [alias[entry.name.toLowerCase()], heading, entry.name].filter(Boolean) as string[];
    const match = catalog.find((c) => c.names.some((n) => wanted.some((w) => scoreMatch(n, w) >= 0.9))) ?? null;
    if (!readme.trim() && !claude.trim() && !match) continue; // nothing to say about it
    out.push({
      folder: entry.name, name: match?.names[0] ?? (heading && heading.length < 50 ? heading : title(entry.name)),
      personal: personal.has(entry.name.toLowerCase()), readme, claude, catalog: match,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

interface Wanted { ref: string; item_type: 'document' | 'note'; title: string; body: string; voice: 'condensed' | 'quoted'; file: string }

/** What a folder contributes to a project, with anything holding a phrase the writer has marked private left out. */
function wantedFor(app: FolderApp): { items: Wanted[]; left_out: string[] } {
  const banned = privateTerms();
  const left_out: string[] = [];
  const items: Wanted[] = [];
  const add = (w: Wanted | null) => {
    if (!w || !w.body.trim()) return;
    if (banned.some((t) => w.body.toLowerCase().includes(t))) { left_out.push(w.title); return; }
    items.push({ ...w, body: w.body.slice(0, 40_000) });
  };
  add({ ref: 'readme', item_type: 'document', title: 'README', body: app.readme, voice: 'condensed', file: 'README.md' });
  add({ ref: 'claude', item_type: 'document', title: 'CLAUDE.md (how the app works)', body: app.claude, voice: 'condensed', file: 'CLAUDE.md' });
  if (app.catalog) {
    add({ ref: 'catalog', item_type: 'document', title: 'Design decisions (from the catalog)', body: app.catalog.text, voice: 'condensed', file: CATALOG_FILE });
    // The quotes are checked as a whole, not per span: one private phrase anywhere keeps them all out.
    add({ ref: 'quotes', item_type: 'note', title: 'In your words (from the catalog)', body: quotedSpans(app.catalog.text).join('\n\n'), voice: 'quoted', file: CATALOG_FILE });
  }
  return { items, left_out };
}

// ---------- feeds and pulling ----------

export function folderAvailable() { return existsSync(PROJECTS_DIR); }

/** Changes whenever a README, CLAUDE.md or the catalog does, without reading them. */
export function folderFingerprint(): string {
  if (!folderAvailable()) return '-';
  const bits = [mtime(join(PROJECTS_DIR, CATALOG_FILE))];
  for (const f of db.prepare("SELECT DISTINCT container FROM feeds WHERE source = 'folder'").all() as { container: string }[]) {
    for (const n of ['README.md', 'readme.md', 'CLAUDE.md']) bits.push(mtime(join(PROJECTS_DIR, f.container, n)));
  }
  return bits.join('|');
}

interface Meta { voice: string; file: string; folder: string; written_at: string; source_hash: string }

export function addFolderFeed(projectId: number, folder: string) {
  if (!scanFolders().some((a) => a.folder === folder)) throw new HttpError(400, `There is no app folder called "${folder}".`);
  db.prepare("INSERT OR IGNORE INTO feeds (project_id, source, container) VALUES (?, 'folder', ?)").run(projectId, folder);
}

/** Brings the feeding folders' documents into a project, with the same rules as the other pulls: your edits and deletions are respected. */
export function pullFolderProject(projectId: number): PullResult {
  const feeds = db.prepare("SELECT container FROM feeds WHERE project_id = ? AND source = 'folder' ORDER BY id").all(projectId) as { container: string }[];
  const result: PullResult = { added: 0, updated: 0, unchanged: 0, conflicts: [], skipped: 0 };
  if (!feeds.length) return result;

  const apps = new Map(scanFolders().map((a) => [a.folder, a]));
  const existing = new Map((db.prepare("SELECT * FROM items WHERE project_id = ? AND source = 'folder'").all(projectId) as unknown as Item[]).map((i) => [i.source_ref, i]));
  const skipped = new Set((db.prepare('SELECT source_ref FROM appception_skipped WHERE project_id = ?').all(projectId) as { source_ref: string }[]).map((r) => r.source_ref));
  const insert = db.prepare("INSERT INTO items (project_id,item_type,title,body,source,source_ref,source_meta,position) VALUES (?,?,?,?,'folder',?,?,?)");
  const update = db.prepare('UPDATE items SET title = ?, body = ?, source_meta = ? WHERE id = ?');
  let position = (db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS n FROM items WHERE project_id = ?').get(projectId) as { n: number }).n;

  db.exec('BEGIN');
  try {
    for (const { container } of feeds) {
      const app = apps.get(container);
      if (!app) continue;
      for (const w of wantedFor(app).items) {
        const ref = `${container}|${w.ref}`;
        const written = (() => { const t = mtime(join(PROJECTS_DIR, w.file === CATALOG_FILE ? CATALOG_FILE : `${container}/${w.file}`)); return t ? String(new Date(t).getFullYear()) : ''; })();
        const meta: Meta = { voice: w.voice, file: w.file, folder: container, written_at: written, source_hash: sha(w.body) };
        const have = existing.get(ref);
        if (!have) {
          if (skipped.has(ref)) { result.skipped++; continue; }
          insert.run(projectId, w.item_type, w.title, w.body, ref, JSON.stringify(meta), position++);
          result.added++;
          continue;
        }
        let imported = '';
        try { imported = (JSON.parse(have.source_meta) as Meta).source_hash ?? ''; } catch { /* hand-made row */ }
        if (sha(w.body) === imported) result.unchanged++;
        else if (sha(have.body) !== imported) result.conflicts.push(have.title);
        else { update.run(w.title, w.body, JSON.stringify(meta), have.id); result.updated++; }
      }
    }
    db.prepare("UPDATE feeds SET last_synced_at = datetime('now') WHERE project_id = ? AND source = 'folder'").run(projectId);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return result;
}

export function syncFolders(userId: number): SyncReport {
  const fed = db.prepare("SELECT DISTINCT f.project_id, p.title FROM feeds f JOIN projects p ON p.id = f.project_id WHERE f.source = 'folder' AND p.user_id = ?").all(userId) as { project_id: number; title: string }[];
  const report: SyncReport = { at: new Date().toISOString(), projects: fed.length, added: 0, updated: 0, unchanged: 0, conflicts: [], skipped: 0, changed: [] };
  for (const { project_id, title } of fed) {
    const r = pullFolderProject(project_id);
    report.added += r.added; report.updated += r.updated; report.unchanged += r.unchanged; report.skipped += r.skipped;
    report.conflicts.push(...r.conflicts);
    if (r.added || r.updated) report.changed.push({ project_id, title, added: r.added, updated: r.updated, source: 'folder' });
  }
  return report;
}

// ---------- proposals ----------

const fedFolders = () => new Set((db.prepare("SELECT container FROM feeds WHERE source = 'folder'").all() as { container: string }[]).map((r) => r.container));

/** Every folder that doesn't feed a project yet, personal ones included, for starting one by hand. */
export function unfedFolders(): { folder: string; name: string; personal: boolean }[] {
  const fed = fedFolders();
  return scanFolders().filter((a) => !fed.has(a.folder)).map((a) => ({ folder: a.folder, name: a.name, personal: a.personal }));
}

/** One proposal per app that looks like part of a Tech portfolio: not personal, and not already feeding a project. */
export function techProposals(user: User): InboxItem[] {
  if (!user.is_default || !folderAvailable()) return [];
  const fed = fedFolders();
  const projects = listProjects(user.id);
  return scanFolders().filter((a) => !a.personal && !fed.has(a.folder)).flatMap((a) => {
    const { items, left_out } = wantedFor(a);
    if (items.length === 0) return []; // nothing it is allowed to read
    const quoted = items.find((i) => i.ref === 'quotes');
    const parts = [items.some((i) => i.ref === 'readme') && 'its README', items.some((i) => i.ref === 'claude') && 'its CLAUDE.md', items.some((i) => i.ref === 'catalog') && 'its section of the Design Decisions Catalog'].filter(Boolean) as string[];
    return [{
      key: `tech:${a.folder}`, kind: 'tech' as const, project_id: null, title: a.name,
      detail: `${parts.length ? `Reads ${parts.join(', ')}` : 'Nothing to read yet'}${quoted ? `, with ${quotedSpans(a.catalog!.text).length} of your own quoted messages about why you built it that way` : ''}.${left_out.length ? ` Left out because it holds a phrase you've marked private: ${left_out.join(', ')}.` : ''}`,
      tech: {
        folder: a.folder, name: a.name,
        candidates: projects.map((p) => ({ project_id: p.id, title: p.title, score: scoreMatch(p.title, a.name) })).filter((c) => c.score >= SUGGEST_THRESHOLD).map(({ project_id, title }) => ({ project_id, title })),
      },
    }];
  });
}

/** Starts a Tech project from a folder, or feeds an existing project from it. Facts that are the writer's to state (status, dates, summary) stay blank. */
export function acceptTech(userId: number, folder: string, intoProject?: number) {
  const app = scanFolders().find((a) => a.folder === folder);
  if (!app) throw new HttpError(400, `There is no app folder called "${folder}".`);
  let id = intoProject;
  if (!id) id = writeProject(null, userId, { title: app.name, kind: 'software', status: 'developing' }).id;
  else if (!db.prepare('SELECT 1 FROM projects WHERE id = ? AND user_id = ?').get(id, userId)) throw new HttpError(404, 'That project is not in this library.');
  addFolderFeed(id, folder);
  return { project_id: id, pulled: pullFolderProject(id) };
}

/** Whether an item is the writer's own wording. Anything an assistant wrote about the work is not, however it came in. */
export const isCondensed = (i: Pick<Item, 'source_meta'>) => {
  try { return (JSON.parse(i.source_meta) as { voice?: string }).voice === 'condensed'; } catch { return false; }
};
