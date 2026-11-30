import { DatabaseSync } from 'node:sqlite';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { APPCEPTION_DB, DATA_DIR } from './paths.ts';
import { db } from './db.ts';
import { HttpError } from './http.ts';
import { SUGGEST_THRESHOLD, normalise, scoreMatch } from './matcher.ts';
import { listProjects } from './store.ts';
import type { AppceptionProject, AppceptionStatus, Item, ItemType, PullResult, SyncReport } from '../shared/types.ts';

/**
 * Reads Appception's library. Appception's files are never opened: each read works on a fresh copy of the
 * database and its write-ahead log, so a running Appception is not disturbed and nothing here can write to it.
 */

interface AppDoc {
  id: number;
  project: string;
  application: string;
  title: string;
  type: string;
  audience: string;
  written_at: string;
  outcome: string;
  source_prompt: string;
  body: string;
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16);
const words = (s: string) => (s.trim().match(/\S+/g) ?? []).length;

/** Stands in for the empty project name, so writing Appception has no project for can still be linked and pulled. */
export const UNASSIGNED = '(no project)';
const projectKey = (d: Pick<AppDoc, 'project'>) => d.project.trim() || UNASSIGNED;

export const appceptionAvailable = () => existsSync(APPCEPTION_DB);

/** Runs `fn` against a private copy of Appception's database. Retries if the copy caught a write half-done. */
function withSnapshot<T>(fn: (snap: DatabaseSync) => T): T {
  if (!appceptionAvailable()) throw new HttpError(404, 'No Appception library is configured (set APPCEPTION_DB).');
  const tmpRoot = join(DATA_DIR, 'tmp');
  mkdirSync(tmpRoot, { recursive: true });
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    const dir = mkdtempSync(join(tmpRoot, 'appception-'));
    let snap: DatabaseSync | undefined;
    try {
      // The log is copied first: a checkpoint between the two copies then leaves a log that is merely redundant.
      if (existsSync(`${APPCEPTION_DB}-wal`)) copyFileSync(`${APPCEPTION_DB}-wal`, join(dir, 'a.db-wal'));
      copyFileSync(APPCEPTION_DB, join(dir, 'a.db'));
      snap = new DatabaseSync(join(dir, 'a.db'));
      const check = snap.prepare('PRAGMA quick_check').get() as { quick_check: string };
      if (check.quick_check !== 'ok') throw new Error('The copy of the Appception library was inconsistent.');
      return fn(snap);
    } catch (e) {
      lastErr = e;
    } finally {
      try { snap?.close(); } catch { /* already closed */ }
      rmSync(dir, { recursive: true, force: true });
    }
  }
  throw new HttpError(503, `Couldn't read Appception's library: ${(lastErr as Error)?.message ?? 'unknown error'}`);
}

const writingDocs = (snap: DatabaseSync) =>
  snap
    .prepare(
      `SELECT id, project, application, title, type, audience, written_at, outcome, source_prompt, body
         FROM documents WHERE kind = 'writing' ORDER BY id`,
    )
    .all() as unknown as AppDoc[];

/** Which Appception project each one grew out of ("Tide Tables" out of "Salt Marsh"). Older libraries have no such table. */
function lineageOf(snap: DatabaseSync): Map<string, string> {
  const has = snap.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'project_links'").get();
  if (!has) return new Map();
  const rows = snap.prepare('SELECT project, predecessor FROM project_links').all() as { project: string; predecessor: string }[];
  return new Map(rows.filter((r) => r.project.trim() && r.predecessor.trim()).map((r) => [r.project.trim(), r.predecessor.trim()]));
}

// ---------- how an Appception document becomes an item ----------

/**
 * Your own account of a project (a description, artist statement, abstract, proposal, pitch or bio) comes in as a
 * statement. Everything written to a reader (letters, short answers, personal and funding statements) stays a document.
 */
const STATEMENT = /project description|artist statement|abstract|proposal|pitch|\bbio/i;
export const itemTypeFor = (type: string): ItemType => (STATEMENT.test(type) ? 'statement' : 'document');

const capitalise = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

export function itemTitle(d: Pick<AppDoc, 'title' | 'application' | 'type'>): string {
  const base = (d.title || d.application || 'Untitled').trim();
  const type = d.type.trim();
  return type && !normalise(base).includes(normalise(type)) ? `${base} — ${capitalise(type)}` : base;
}

interface Meta { application: string; type: string; audience: string; written_at: string; outcome: string; source_hash: string; mapped_type?: ItemType }

const metaOf = (d: AppDoc): Meta => ({
  application: d.application, type: d.type, audience: d.audience, written_at: d.written_at,
  outcome: d.outcome, source_hash: sha(d.body), mapped_type: itemTypeFor(d.type),
});

type Verdict = 'new' | 'update' | 'unchanged' | 'conflict' | 'skipped';

function classify(projectId: number, d: AppDoc, existing: Item | undefined, skipped: Set<string>): Verdict {
  if (!existing) return skipped.has(String(d.id)) ? 'skipped' : 'new';
  let imported = '';
  try { imported = (JSON.parse(existing.source_meta) as Meta).source_hash ?? ''; } catch { /* hand-made row */ }
  const sourceChanged = sha(d.body) !== imported;
  const editedHere = sha(existing.body) !== imported;
  if (!sourceChanged) return 'unchanged';
  return editedHere ? 'conflict' : 'update';
}

function stateFor(projectId: number) {
  const items = db
    .prepare("SELECT * FROM items WHERE project_id = ? AND source = 'appception'")
    .all(projectId) as unknown as Item[];
  const skipped = new Set(
    (db.prepare('SELECT source_ref FROM appception_skipped WHERE project_id = ?').all(projectId) as { source_ref: string }[])
      .map((r) => r.source_ref),
  );
  return { byRef: new Map(items.map((i) => [i.source_ref, i])), skipped };
}

// ---------- reading ----------

export function appceptionStatus(userId: number): AppceptionStatus {
  if (!appceptionAvailable()) return { available: false, path: APPCEPTION_DB, projects: [] };
  const { docs, lineage } = withSnapshot((snap) => ({ docs: writingDocs(snap), lineage: lineageOf(snap) }));

  const mine = listProjects(userId);
  const links = db
    .prepare(
      `SELECT l.id, l.project_id, l.container AS appception_project, l.last_synced_at AS last_pulled_at, p.title
         FROM feeds l JOIN projects p ON p.id = l.project_id WHERE l.source = 'appception' AND p.user_id = ?`,
    )
    .all(userId) as unknown as { id: number; project_id: number; appception_project: string; last_pulled_at: string; title: string }[];

  const byProject = new Map<string, AppDoc[]>();
  for (const d of docs) byProject.set(projectKey(d), [...(byProject.get(projectKey(d)) ?? []), d]);

  const states = new Map<number, ReturnType<typeof stateFor>>();
  const projects: AppceptionProject[] = [...byProject.entries()]
    // Named projects by size; the catch-all for writing with no project goes last.
    .sort((a, b) => Number(a[0] === UNASSIGNED) - Number(b[0] === UNASSIGNED) || b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .map(([name, ds]) => {
      const mine_links = links.filter((l) => l.appception_project === name);
      const linkedIds = new Set(mine_links.map((l) => l.project_id));
      return {
        name,
        doc_count: ds.length,
        word_count: ds.reduce((n, d) => n + words(d.body), 0),
        predecessor: lineage.get(name) ?? '',
        links: mine_links.map((l) => {
          if (!states.has(l.project_id)) states.set(l.project_id, stateFor(l.project_id));
          const st = states.get(l.project_id)!;
          const pending = ds.filter((d) => {
            const v = classify(l.project_id, d, st.byRef.get(String(d.id)), st.skipped);
            return v === 'new' || v === 'update';
          }).length;
          return { link_id: l.id, project_id: l.project_id, title: l.title, last_pulled_at: l.last_pulled_at, pending };
        }),
        suggestions: name === UNASSIGNED ? [] : mine
          .filter((p) => !linkedIds.has(p.id))
          .map((p) => ({ project_id: p.id, title: p.title, score: scoreMatch(p.title, name) }))
          .filter((s) => s.score >= SUGGEST_THRESHOLD)
          .sort((a, b) => b.score - a.score),
      };
    });

  return { available: true, path: APPCEPTION_DB, projects };
}

// ---------- links ----------

export function addLink(projectId: number, name: string) {
  const clean = name.trim();
  if (!clean) throw new HttpError(400, 'Pick an Appception project.');
  const known = withSnapshot(writingDocs).some((d) => projectKey(d) === clean);
  if (!known) throw new HttpError(400, `Appception has no project called "${clean}".`);
  db.prepare("INSERT OR IGNORE INTO feeds (project_id, source, container) VALUES (?, 'appception', ?)").run(projectId, clean);
}

export function removeLink(linkId: number, userId: number) {
  const row = db
    .prepare("SELECT l.id FROM feeds l JOIN projects p ON p.id = l.project_id WHERE l.id = ? AND l.source = 'appception' AND p.user_id = ?")
    .get(linkId, userId);
  if (!row) throw new HttpError(404, 'No such link.');
  // Items already pulled stay; the link only decides what is fetched next time.
  db.prepare('DELETE FROM feeds WHERE id = ?').run(linkId);
}

export function linksFor(projectId: number) {
  return db
    .prepare("SELECT id, container AS appception_project, last_synced_at AS last_pulled_at FROM feeds WHERE project_id = ? AND source = 'appception' ORDER BY id")
    .all(projectId) as unknown as { id: number; appception_project: string; last_pulled_at: string }[];
}

// ---------- pulling ----------

/** Brings every document under this project's linked Appception names into the project. Idempotent. */
export function pullProject(projectId: number): PullResult {
  const links = linksFor(projectId);
  const result: PullResult = { added: 0, updated: 0, unchanged: 0, conflicts: [], skipped: 0 };
  if (links.length === 0) return result;

  const names = new Set(links.map((l) => l.appception_project));
  const docs = withSnapshot(writingDocs).filter((d) => names.has(projectKey(d)));
  const { byRef, skipped } = stateFor(projectId);

  const insert = db.prepare(
    `INSERT INTO items (project_id,item_type,title,body,source,source_ref,source_meta,position)
     VALUES (?,?,?,?,'appception',?,?,?)`,
  );
  const update = db.prepare('UPDATE items SET title = ?, body = ?, source_meta = ? WHERE id = ?');
  const retype = db.prepare('UPDATE items SET item_type = ?, source_meta = ? WHERE id = ?');
  let position = (db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS n FROM items WHERE project_id = ?').get(projectId) as { n: number }).n;

  db.exec('BEGIN');
  try {
    for (const d of docs) {
      const existing = byRef.get(String(d.id));
      const verdict = classify(projectId, d, existing, skipped);
      if (verdict === 'new') {
        insert.run(projectId, itemTypeFor(d.type), itemTitle(d), d.body, String(d.id), JSON.stringify(metaOf(d)), position++);
        result.added++;
      } else if (verdict === 'update' && existing) {
        update.run(itemTitle(d), d.body, JSON.stringify(metaOf(d)), existing.id);
        result.updated++;
      } else if (verdict === 'conflict' && existing) {
        result.conflicts.push(existing.title || itemTitle(d));
      } else if (verdict === 'skipped') {
        result.skipped++;
      } else {
        result.unchanged++;
      }
      // Items brought in before statements were told apart from letters are sorted once. An item whose type you
      // have since set yourself is recognised by its type no longer being "document", and is left alone.
      if (existing && existing.item_type === 'document' && itemTypeFor(d.type) === 'statement') {
        let meta: Partial<Meta> = {};
        try { meta = JSON.parse(existing.source_meta) as Meta; } catch { /* hand-made row */ }
        if (!meta.mapped_type) retype.run('statement', JSON.stringify({ ...meta, mapped_type: 'statement' }), existing.id);
      }
    }
    db.prepare("UPDATE feeds SET last_synced_at = datetime('now') WHERE project_id = ? AND source = 'appception'").run(projectId);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return result;
}

/** Forget which imported items were deleted, so the next pull brings them back. */
export function restoreSkipped(projectId: number): number {
  return Number(db.prepare('DELETE FROM appception_skipped WHERE project_id = ?').run(projectId).changes);
}

export function skippedCount(projectId: number): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM appception_skipped WHERE project_id = ?').get(projectId) as { n: number }).n;
}

/** Pulls every fed project in this library. Makes no model call, and never touches Appception's files. */
export function syncAll(userId: number): SyncReport {
  const fed = db
    .prepare("SELECT DISTINCT l.project_id, p.title FROM feeds l JOIN projects p ON p.id = l.project_id WHERE l.source = 'appception' AND p.user_id = ?")
    .all(userId) as { project_id: number; title: string }[];
  const report: SyncReport = { at: new Date().toISOString(), projects: fed.length, added: 0, updated: 0, unchanged: 0, conflicts: [], skipped: 0, changed: [] };
  for (const { project_id, title } of fed) {
    const r = pullProject(project_id);
    report.added += r.added; report.updated += r.updated; report.unchanged += r.unchanged; report.skipped += r.skipped;
    report.conflicts.push(...r.conflicts);
    if (r.added || r.updated) report.changed.push({ project_id, title, added: r.added, updated: r.updated, source: 'appception' });
  }
  return report;
}

/** Changes whenever Appception's library does, without reading it: the size and modified time of its two files. */
export function appceptionFingerprint(): string {
  return [APPCEPTION_DB, `${APPCEPTION_DB}-wal`]
    .map((f) => { try { const st = statSync(f); return `${st.size}:${st.mtimeMs}`; } catch { return '-'; } })
    .join('|');
}
