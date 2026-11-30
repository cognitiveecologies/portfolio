import { DatabaseSync } from 'node:sqlite';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { NOTES_INDEX_DB } from './paths.ts';
import { db } from './db.ts';
import { HttpError } from './http.ts';
import { SUGGEST_THRESHOLD, scoreMatch } from './matcher.ts';
import type { Item, PullResult, SyncReport } from '../shared/types.ts';

/**
 * Brings the writer's own words from their other apps into projects, through an optional notes index: a SQLite file
 * (NOTES_INDEX_DB) in which each passage is labelled as the writer's own ('mine'), condensed by an AI, or someone
 * else's, and grouped into named collections. This reads only the writer's own passages and opens the database
 * read-only: nothing here can change it. The tables it expects are described in docs/notes-index.md.
 *
 * NOTES_INDEX_APPS ("id=Label,id=Label") limits which apps' collections may feed a project, for example to leave out
 * an app whose notes still contain pasted AI replies. Unset, every app in the index may.
 */

function configuredApps(): Record<string, string> | null {
  const raw = (process.env.NOTES_INDEX_APPS ?? '').trim();
  if (!raw) return null;
  const out: Record<string, string> = {};
  for (const part of raw.split(',')) {
    const [id, label] = part.split('=').map((x) => x.trim());
    if (id) out[id] = label || id;
  }
  return out;
}
const titleCase = (s: string) => s.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
export const isAllowedApp = (app: string) => { const c = configuredApps(); return c ? Object.hasOwn(c, app) : true; };
export const appLabel = (app: string) => configuredApps()?.[app] ?? titleCase(app);

const sha = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16);

export const indexAvailable = () => existsSync(NOTES_INDEX_DB);

/** Changes whenever the notes index does, without reading it. */
export function indexFingerprint(): string {
  return [NOTES_INDEX_DB, `${NOTES_INDEX_DB}-wal`]
    .map((f) => { try { const st = statSync(f); return `${st.size}:${st.mtimeMs}`; } catch { return '-'; } })
    .join('|');
}

export function withIndex<T>(fn: (a: DatabaseSync) => T): T {
  if (!indexAvailable()) throw new HttpError(404, "No notes index is configured (set NOTES_INDEX_DB).");
  const a = new DatabaseSync(NOTES_INDEX_DB, { readOnly: true });
  try {
    a.exec('PRAGMA query_only = 1');
    return fn(a);
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(503, `Couldn't read the notes index: ${(e as Error).message}`);
  } finally {
    try { a.close(); } catch { /* already closed */ }
  }
}

/** Phrases the writer has marked "not for forward-facing use", from the notes index's settings file. Passages with them never come across. */
export function privateTerms(): string[] {
  if (!NOTES_INDEX_DB) return [];
  try {
    const cfg = JSON.parse(readFileSync(join(dirname(NOTES_INDEX_DB), 'config.json'), 'utf8')) as { privateTerms?: unknown };
    if (Array.isArray(cfg.privateTerms)) return cfg.privateTerms.map((t) => String(t).toLowerCase()).filter(Boolean);
  } catch { /* no settings file: nothing is marked private */ }
  return [];
}

// ---------- what there is to feed from ----------

export interface IndexContainer { app: string; ref: string; kind: string; name: string; count: number }

/** The named collections (boards, pockets, chapters, webs, story layers) with how many of the writer's own passages each holds. */
export function listContainers(): IndexContainer[] {
  return withIndex((a) =>
    (a.prepare(
      `SELECT c.app, c.ref, c.kind, c.name,
              (SELECT COUNT(*) FROM item_container ic JOIN items i ON i.id = ic.item_id WHERE ic.container_id = c.id AND i.voice = 'mine') AS count
         FROM containers c ORDER BY c.app, c.name COLLATE NOCASE`,
    ).all() as unknown as IndexContainer[]).filter((c) => c.count > 0 && isAllowedApp(c.app)));
}

export const feedKey = (app: string, ref: string) => `${app}:${ref}`;
const splitKey = (key: string): [string, string] => { const n = key.indexOf(':'); return [key.slice(0, n), key.slice(n + 1)]; };

export function indexStatus(userId: number) {
  if (!indexAvailable()) return { available: false, path: NOTES_INDEX_DB, apps: [] as { app: string; label: string; containers: IndexContainer[] }[] };
  const all = listContainers();
  const feeding = db.prepare("SELECT f.container, f.project_id, p.title FROM feeds f JOIN projects p ON p.id = f.project_id WHERE f.source = 'index' AND p.user_id = ?").all(userId) as unknown as { container: string; project_id: number; title: string }[];
  return {
    available: true, path: NOTES_INDEX_DB,
    apps: [...new Set(all.map((c) => c.app))].map((app) => ({
      app, label: appLabel(app),
      containers: all.filter((c) => c.app === app).map((c) => ({ ...c, feeds: feeding.filter((f) => f.container === feedKey(c.app, c.ref)).map((f) => ({ project_id: f.project_id, title: f.title })) })),
    })).filter((a) => a.containers.length),
  };
}

// ---------- feeds ----------

export function indexFeedsFor(projectId: number) {
  const rows = db.prepare("SELECT id, container, last_synced_at FROM feeds WHERE project_id = ? AND source = 'index' ORDER BY id").all(projectId) as unknown as { id: number; container: string; last_synced_at: string }[];
  if (!rows.length || !indexAvailable()) return rows.map((r) => ({ ...r, app: splitKey(r.container)[0], name: splitKey(r.container)[1], count: 0 }));
  const known = new Map(listContainers().map((c) => [feedKey(c.app, c.ref), c]));
  return rows.map((r) => {
    const c = known.get(r.container);
    return { ...r, app: splitKey(r.container)[0], label: appLabel(splitKey(r.container)[0]), name: c?.name ?? splitKey(r.container)[1], count: c?.count ?? 0 };
  });
}

export function addIndexFeed(projectId: number, container: string) {
  const [app, ref] = splitKey(container.trim());
  if (!isAllowedApp(app)) throw new HttpError(400, 'That app can\'t feed a project.');
  if (!listContainers().some((c) => c.app === app && c.ref === ref)) throw new HttpError(400, 'The notes index has nothing under that name.');
  db.prepare("INSERT OR IGNORE INTO feeds (project_id, source, container) VALUES (?, 'index', ?)").run(projectId, feedKey(app, ref));
}

export function removeFeed(feedId: number, userId: number) {
  const row = db.prepare('SELECT f.id FROM feeds f JOIN projects p ON p.id = f.project_id WHERE f.id = ? AND p.user_id = ?').get(feedId, userId);
  if (!row) throw new HttpError(404, 'No such feed.');
  // Items already pulled stay; the feed only decides what is fetched next time.
  db.prepare('DELETE FROM feeds WHERE id = ?').run(feedId);
}

/** Collections whose name matches a project's that don't feed it yet: a board called "Tide Tables" for the project "Tide Tables". */
export function suggestFeeds(userId: number, skipProjects: Set<number>) {
  if (!indexAvailable()) return [];
  const containers = listContainers().filter((c) => c.count >= 2);
  const projects = db.prepare('SELECT id, title FROM projects WHERE user_id = ?').all(userId) as unknown as { id: number; title: string }[];
  const fed = new Set((db.prepare("SELECT f.project_id || '|' || f.container AS k FROM feeds f WHERE f.source = 'index'").all() as { k: string }[]).map((r) => r.k));
  const out: { project_id: number; project: string; container: IndexContainer; score: number }[] = [];
  for (const p of projects) {
    if (skipProjects.has(p.id)) continue;
    for (const c of containers) {
      if (fed.has(`${p.id}|${feedKey(c.app, c.ref)}`)) continue;
      const score = scoreMatch(p.title, c.name);
      if (score >= SUGGEST_THRESHOLD) out.push({ project_id: p.id, project: p.title, container: c, score });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

// ---------- pulling ----------

interface Meta { app: string; kind: string; container: string; place: string; written_at: string; source_hash: string }
interface Passage { app: string; kind: string; ref: string; title: string; text: string; place: string; date: string | null }

type Verdict = 'new' | 'update' | 'unchanged' | 'conflict' | 'skipped';

/**
 * Brings the writer's own passages from every notes-index collection feeding this project into it, as notes. Idempotent, and
 * it follows the same rules as the Appception pull: an item you edited is never overwritten, one you deleted stays gone.
 */
export function pullIndexProject(projectId: number): PullResult {
  const feeds = db.prepare("SELECT id, container FROM feeds WHERE project_id = ? AND source = 'index' ORDER BY id").all(projectId) as unknown as { id: number; container: string }[];
  const result: PullResult = { added: 0, updated: 0, unchanged: 0, conflicts: [], skipped: 0 };
  if (feeds.length === 0) return result;

  const banned = privateTerms();
  const wanted = new Map<string, { p: Passage; container: string }>();
  withIndex((a) => {
    for (const f of feeds) {
      const [app, ref] = splitKey(f.container);
      if (!isAllowedApp(app)) continue;
      const rows = a.prepare(
        `SELECT i.app, i.kind, i.ref, i.title, i.text, i.place, i.date FROM items i
           JOIN item_container ic ON ic.item_id = i.id JOIN containers c ON c.id = ic.container_id
          WHERE c.app = ? AND c.ref = ? AND i.voice = 'mine'
          ORDER BY i.date, i.id`,
      ).all(app, ref) as unknown as Passage[];
      for (const p of rows) {
        if (!isAllowedApp(p.app)) continue;
        const low = p.text.toLowerCase();
        if (!p.text.trim() || banned.some((t) => low.includes(t))) continue;
        const key = `${p.app}|${p.kind}|${p.ref}`;
        if (!wanted.has(key)) wanted.set(key, { p, container: f.container });
      }
    }
  });

  const existing = new Map(
    (db.prepare("SELECT * FROM items WHERE project_id = ? AND source = 'index'").all(projectId) as unknown as Item[]).map((i) => [i.source_ref, i]),
  );
  const skipped = new Set((db.prepare('SELECT source_ref FROM appception_skipped WHERE project_id = ?').all(projectId) as { source_ref: string }[]).map((r) => r.source_ref));
  // The same words often sit in two apps (a scrap and the note it was adopted into): one copy is enough.
  const seenText = new Set([...existing.values()].map((i) => sha(i.body)));

  const insert = db.prepare("INSERT INTO items (project_id,item_type,title,body,source,source_ref,source_meta,position) VALUES (?,'note',?,?,'index',?,?,?)");
  const update = db.prepare('UPDATE items SET title = ?, body = ?, source_meta = ? WHERE id = ?');
  let position = (db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS n FROM items WHERE project_id = ?').get(projectId) as { n: number }).n;

  db.exec('BEGIN');
  try {
    for (const [ref, { p, container }] of wanted) {
      const meta: Meta = { app: p.app, kind: p.kind, container, place: p.place ?? '', written_at: p.date ?? '', source_hash: sha(p.text) };
      const title = (p.title && p.title.trim()) || p.kind;
      const have = existing.get(ref);
      let verdict: Verdict;
      if (!have) verdict = skipped.has(ref) ? 'skipped' : 'new';
      else {
        let imported = '';
        try { imported = (JSON.parse(have.source_meta) as Meta).source_hash ?? ''; } catch { /* hand-made row */ }
        verdict = sha(p.text) === imported ? 'unchanged' : sha(have.body) !== imported ? 'conflict' : 'update';
      }
      if (verdict === 'new') {
        if (seenText.has(sha(p.text))) { result.unchanged++; continue; }
        insert.run(projectId, title, p.text, ref, JSON.stringify(meta), position++);
        seenText.add(sha(p.text));
        result.added++;
      } else if (verdict === 'update' && have) { update.run(title, p.text, JSON.stringify(meta), have.id); result.updated++; }
      else if (verdict === 'conflict' && have) result.conflicts.push(have.title || title);
      else if (verdict === 'skipped') result.skipped++;
      else result.unchanged++;
    }
    db.prepare("UPDATE feeds SET last_synced_at = datetime('now') WHERE project_id = ? AND source = 'index'").run(projectId);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return result;
}

/** Pulls every index-fed project in this library. No model call. */
export function syncIndex(userId: number): SyncReport {
  const fed = db.prepare("SELECT DISTINCT f.project_id, p.title FROM feeds f JOIN projects p ON p.id = f.project_id WHERE f.source = 'index' AND p.user_id = ?").all(userId) as unknown as { project_id: number; title: string }[];
  const report: SyncReport = { at: new Date().toISOString(), projects: fed.length, added: 0, updated: 0, unchanged: 0, conflicts: [], skipped: 0, changed: [] };
  for (const { project_id, title } of fed) {
    const r = pullIndexProject(project_id);
    report.added += r.added; report.updated += r.updated; report.unchanged += r.unchanged; report.skipped += r.skipped;
    report.conflicts.push(...r.conflicts);
    if (r.added || r.updated) report.changed.push({ project_id, title, added: r.added, updated: r.updated, source: 'index' });
  }
  return report;
}
