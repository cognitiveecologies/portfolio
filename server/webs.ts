import { DatabaseSync } from 'node:sqlite';
import { db } from './db.ts';
import { HttpError } from './http.ts';
import { indexAvailable, isAllowedApp, privateTerms, withIndex } from './notes-index.ts';
import { ownedProject } from './store.ts';
import { UNASSIGNED } from './appception.ts';
import type { Item } from '../shared/types.ts';
import type { DocWeb } from '../shared/portfolio-doc.ts';

/**
 * Webs are named collections of ideas the writer keeps in another app (containers of kind 'web' in the notes index).
 * Portfolio copies each web's passages word for word (read-only) and works out which projects each one runs through, by how close its passages are in
 * meaning to the project's own writing, using the vectors the notes index already holds. Nothing is attached to a project until
 * the person accepts it, and a passage only reaches a page if they have pinned it.
 */

export interface WebRow { id: number; user_id: number; source_ref: string; name: string; status: 'active' | 'excluded' }
interface PassageRow { id: number; web_id: number; source_ref: string; text: string; date: string; pinned: number }

// ---------- copying the webs ----------

/** Reads the webs in the notes index. A web whose name holds a phrase marked private starts out excluded. */
export function syncWebs(userId: number): { webs: number; passages: number } {
  if (!indexAvailable()) return { webs: 0, passages: 0 };
  const banned = privateTerms();
  const found = withIndex((a) => {
    const out: { ref: string; name: string; passages: { ref: string; text: string; date: string }[] }[] = [];
    const webs = a.prepare("SELECT id, app, ref, name FROM containers WHERE kind = 'web' ORDER BY id").all() as unknown as { id: number; app: string; ref: string; name: string }[];
    for (const c of webs.filter((w) => isAllowedApp(w.app))) {
      const rows = a.prepare(
        `SELECT i.app, i.kind, i.ref, i.text, i.date FROM items i JOIN item_container ic ON ic.item_id = i.id
          WHERE ic.container_id = ? AND i.app = ? AND i.voice = 'mine' ORDER BY i.date, i.id`,
      ).all(c.id, c.app) as unknown as { app: string; kind: string; ref: string; text: string; date: string | null }[];
      const passages = rows
        .filter((r) => r.text.trim() && !banned.some((t) => r.text.toLowerCase().includes(t)))
        .map((r) => ({ ref: `${r.app}|${r.kind}|${r.ref}`, text: r.text, date: r.date ?? '' }));
      if (passages.length) out.push({ ref: c.ref, name: c.name, passages });
    }
    return out;
  });

  let count = 0;
  db.exec('BEGIN');
  try {
    const keepWebs = new Set<number>();
    for (const w of found) {
      const excluded = banned.some((t) => w.name.toLowerCase().includes(t));
      const row = db.prepare(
        `INSERT INTO webs (user_id, source_ref, name, status) VALUES (?,?,?,?)
         ON CONFLICT (user_id, source_ref) DO UPDATE SET name = excluded.name RETURNING id`,
      ).get(userId, w.ref, w.name, excluded ? 'excluded' : 'active') as { id: number };
      keepWebs.add(row.id);
      const keep = new Set<string>();
      for (const p of w.passages) {
        db.prepare(
          `INSERT INTO web_passages (web_id, source_ref, text, date) VALUES (?,?,?,?)
           ON CONFLICT (web_id, source_ref) DO UPDATE SET text = excluded.text, date = excluded.date`,
        ).run(row.id, p.ref, p.text, p.date);
        keep.add(p.ref); count++;
      }
      for (const old of db.prepare('SELECT id, source_ref FROM web_passages WHERE web_id = ?').all(row.id) as { id: number; source_ref: string }[]) {
        if (!keep.has(old.source_ref)) db.prepare('DELETE FROM web_passages WHERE id = ?').run(old.id);
      }
    }
    for (const w of db.prepare('SELECT id FROM webs WHERE user_id = ?').all(userId) as { id: number }[]) {
      if (!keepWebs.has(w.id)) db.prepare('DELETE FROM webs WHERE id = ?').run(w.id);
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return { webs: found.length, passages: count };
}

// ---------- closeness in meaning ----------

type Vec = Float32Array;
const unblob = (b: Uint8Array): Vec => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
const dot = (a: Vec, b: Vec) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
function normalised(sum: Vec): Vec { let n = 0; for (const x of sum) n += x * x; n = Math.sqrt(n) || 1; return sum.map((x) => x / n); }

const WEIGHT: Record<string, number> = { statement: 1, work: 1, draft: 1, note: 0.7, document: 0.5 };

/** The vectors the notes index holds for a project's own writing, weighted so statements count for more than letters. Null when it has none. */
function centroid(a: DatabaseSync, items: Item[]): Vec | null {
  const vec = a.prepare('SELECT v.vec FROM items i JOIN vectors v ON v.item_id = i.id WHERE i.app = ? AND (i.ref = ? OR i.ref LIKE ?)');
  const exact = a.prepare('SELECT v.vec FROM items i JOIN vectors v ON v.item_id = i.id WHERE i.app = ? AND i.kind = ? AND i.ref = ?');
  let sum: Vec | null = null;
  for (const it of items) {
    let rows: { vec: Uint8Array }[] = [];
    if (it.source === 'appception') rows = vec.all('appception', it.source_ref, `${it.source_ref}#%`) as unknown as typeof rows;
    else if (it.source === 'index') {
      const [app, kind, ...ref] = it.source_ref.split('|');
      rows = exact.all(app, kind, ref.join('|')) as unknown as typeof rows;
    }
    const w = WEIGHT[it.item_type] ?? 0.7;
    for (const r of rows) {
      const v = unblob(r.vec);
      sum ??= new Float32Array(v.length);
      for (let i = 0; i < v.length; i++) sum[i] += v[i] * w;
    }
  }
  return sum ? normalised(sum) : null;
}

const MAX_ITEMS = 150;
const itemsOf = (projectId: number) =>
  db.prepare("SELECT * FROM items WHERE project_id = ? AND body <> '' AND source IN ('appception','index') ORDER BY id DESC LIMIT ?").all(projectId, MAX_ITEMS) as unknown as Item[];

/** How close each passage of the given webs is to the project (cosine of normalised vectors), by passage id. */
function passageScores(a: DatabaseSync, project: Vec, passages: PassageRow[]): Map<number, number> {
  const exact = a.prepare('SELECT v.vec FROM items i JOIN vectors v ON v.item_id = i.id WHERE i.app = ? AND i.kind = ? AND i.ref = ?');
  const out = new Map<number, number>();
  for (const p of passages) {
    const [app, kind, ...ref] = p.source_ref.split('|');
    const r = exact.get(app, kind, ref.join('|')) as { vec: Uint8Array } | undefined;
    if (r) out.set(p.id, dot(project, unblob(r.vec)));
  }
  return out;
}

/** A web's closeness to a project: the mean of its three nearest passages, so one stray passage can't carry it. */
const relevance = (scores: number[]) => {
  const top = [...scores].sort((x, y) => y - x).slice(0, 3);
  return top.length ? top.reduce((s, x) => s + x, 0) / top.length : 0;
};

/** How much closer than usual a web must be to a project to be suggested for it (cosine units). Set from how the writer's real projects and webs scored against each other. */
export const SUGGEST_FLOOR = 0.015;
const MAX_PER_PROJECT = 2;

/** Recomputes which webs look like they run through which projects. Needs the notes index's vectors; without them there are no suggestions. */
export function refreshSuggestions(userId: number): number {
  if (!indexAvailable()) return 0;
  const webs = db.prepare("SELECT id FROM webs WHERE user_id = ? AND status = 'active'").all(userId) as { id: number }[];
  const passages = webs.length ? (db.prepare(`SELECT p.* FROM web_passages p JOIN webs w ON w.id = p.web_id WHERE w.user_id = ? AND w.status = 'active'`).all(userId) as unknown as PassageRow[]) : [];
  const skip = new Set((db.prepare("SELECT f.project_id FROM feeds f WHERE f.source = 'appception' AND f.container = ?").all(UNASSIGNED) as { project_id: number }[]).map((r) => r.project_id));
  const projects = (db.prepare('SELECT id FROM projects WHERE user_id = ?').all(userId) as { id: number }[]).filter((p) => !skip.has(p.id));

  let written = 0;
  const raw: { project_id: number; web_id: number; score: number }[] = [];
  withIndex((a) => {
    for (const p of projects) {
      const c = centroid(a, itemsOf(p.id));
      if (!c) continue;
      const scores = passageScores(a, c, passages);
      const byWeb = new Map<number, number[]>();
      for (const ps of passages) if (scores.has(ps.id)) byWeb.set(ps.web_id, [...(byWeb.get(ps.web_id) ?? []), scores.get(ps.id)!]);
      for (const [web_id, s] of byWeb) raw.push({ project_id: p.id, web_id, score: relevance(s) });
    }
  });
  // Some webs sit near everything the writer has written (a general idea about art, say), and would head every list.
  // So each is measured against how near it is to this person's projects on average: what is kept is how much closer
  // than usual it is to this one.
  const mean = new Map<number, number>();
  for (const w of new Set(raw.map((r) => r.web_id))) {
    const mine = raw.filter((r) => r.web_id === w);
    mean.set(w, mine.reduce((n, r) => n + r.score, 0) / mine.length);
  }
  const rows: { project_id: number; web_id: number; score: number }[] = [];
  if (new Set(raw.map((r) => r.project_id)).size >= 3) {
    for (const p of projects) {
      raw.filter((r) => r.project_id === p.id).map((r) => ({ ...r, score: r.score - mean.get(r.web_id)! }))
        .sort((x, y) => y.score - x.score).slice(0, MAX_PER_PROJECT).forEach((r) => rows.push(r));
    }
  }
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM web_suggestions WHERE project_id IN (SELECT id FROM projects WHERE user_id = ?)').run(userId);
    const ins = db.prepare('INSERT INTO web_suggestions (project_id, web_id, score) VALUES (?,?,?)');
    for (const r of rows) { ins.run(r.project_id, r.web_id, r.score); written++; }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return written;
}

/** Suggestions worth showing: closer than usual, not yet accepted, and for webs still included. */
export function pendingSuggestions(userId: number) {
  return db.prepare(
    `SELECT s.project_id, s.web_id, s.score, p.title AS project, w.name AS web,
            (SELECT COUNT(*) FROM web_passages wp WHERE wp.web_id = w.id) AS passages
       FROM web_suggestions s JOIN projects p ON p.id = s.project_id JOIN webs w ON w.id = s.web_id
      WHERE p.user_id = ? AND w.status = 'active' AND s.score >= ?
        AND NOT EXISTS (SELECT 1 FROM project_webs pw WHERE pw.project_id = s.project_id AND pw.web_id = s.web_id)
      ORDER BY s.score DESC`,
  ).all(userId, SUGGEST_FLOOR) as unknown as { project_id: number; web_id: number; score: number; project: string; web: string; passages: number }[];
}

// ---------- using them ----------

export function linkWeb(projectId: number, webId: number, userId: number) {
  ownedProject(projectId, userId);
  if (!db.prepare('SELECT 1 FROM webs WHERE id = ? AND user_id = ?').get(webId, userId)) throw new HttpError(404, 'No such web.');
  db.prepare('INSERT OR IGNORE INTO project_webs (project_id, web_id) VALUES (?,?)').run(projectId, webId);
}

export function unlinkWeb(projectId: number, webId: number, userId: number) {
  ownedProject(projectId, userId);
  db.prepare('DELETE FROM project_webs WHERE project_id = ? AND web_id = ?').run(projectId, webId);
}

export function listWebs(userId: number) {
  const webs = db.prepare('SELECT * FROM webs WHERE user_id = ? ORDER BY name COLLATE NOCASE').all(userId) as unknown as WebRow[];
  return webs.map((w) => ({
    ...w,
    passages: (db.prepare('SELECT id, text, date, pinned FROM web_passages WHERE web_id = ? ORDER BY date, id').all(w.id) as unknown as PassageRow[])
      .map((p) => ({ id: p.id, text: p.text, date: p.date, pinned: p.pinned === 1 })),
    projects: db.prepare('SELECT p.id AS project_id, p.title FROM project_webs pw JOIN projects p ON p.id = pw.project_id WHERE pw.web_id = ? ORDER BY p.title COLLATE NOCASE').all(w.id) as unknown as { project_id: number; title: string }[],
  }));
}

export function setWebStatus(webId: number, userId: number, status: unknown) {
  if (status !== 'active' && status !== 'excluded') throw new HttpError(400, 'Status must be active or excluded.');
  const r = db.prepare('UPDATE webs SET status = ? WHERE id = ? AND user_id = ?').run(status, webId, userId);
  if (!r.changes) throw new HttpError(404, 'No such web.');
}

export function setPinned(passageId: number, userId: number, pinned: unknown) {
  const r = db.prepare('UPDATE web_passages SET pinned = ? WHERE id = ? AND web_id IN (SELECT id FROM webs WHERE user_id = ?)').run(pinned ? 1 : 0, passageId, userId);
  if (!r.changes) throw new HttpError(404, 'No such passage.');
}

/** What a portfolio's "Recurring ideas" block shows: webs accepted for at least one selected project that have at least one pinned passage. */
export function docWebs(userId: number, projectIds: number[]): DocWeb[] {
  if (projectIds.length === 0) return [];
  const out: DocWeb[] = [];
  const ids = projectIds.map(() => '?').join(',');
  const webs = db.prepare(
    `SELECT DISTINCT w.* FROM webs w JOIN project_webs pw ON pw.web_id = w.id
      WHERE w.user_id = ? AND w.status = 'active' AND pw.project_id IN (${ids}) ORDER BY w.name COLLATE NOCASE`,
  ).all(userId, ...projectIds) as unknown as WebRow[];
  for (const w of webs) {
    const quotes = db.prepare('SELECT id AS passage_id, text FROM web_passages WHERE web_id = ? AND pinned = 1 ORDER BY date, id').all(w.id) as unknown as { passage_id: number; text: string }[];
    if (quotes.length === 0) continue; // pinning is the writer's consent for an idea to appear on a page
    const projects = db.prepare(`SELECT p.id AS project_id, p.title FROM project_webs pw JOIN projects p ON p.id = pw.project_id WHERE pw.web_id = ? AND pw.project_id IN (${ids})`).all(w.id, ...projectIds) as unknown as { project_id: number; title: string }[];
    const order = new Map(projectIds.map((id, i) => [id, i]));
    projects.sort((a, b) => order.get(a.project_id)! - order.get(b.project_id)!);
    out.push({ web_id: w.id, name: w.name, projects, quotes });
  }
  return out;
}

/**
 * The webs accepted for a project, as context for writing about it: each one's name and a few of its passages, the writer's
 * pinned ones first and then the ones nearest the project in meaning. Framing only; nothing here is a fact about the project.
 */
export function webContext(projectId: number, perWeb = 4): { name: string; passages: string[] }[] {
  const webs = db.prepare("SELECT w.* FROM webs w JOIN project_webs pw ON pw.web_id = w.id WHERE pw.project_id = ? AND w.status = 'active' ORDER BY w.name COLLATE NOCASE").all(projectId) as unknown as WebRow[];
  if (webs.length === 0) return [];
  const all = db.prepare(`SELECT * FROM web_passages WHERE web_id IN (${webs.map(() => '?').join(',')})`).all(...webs.map((w) => w.id)) as unknown as PassageRow[];
  let scores = new Map<number, number>();
  if (indexAvailable()) {
    try {
      withIndex((a) => { const c = centroid(a, itemsOf(projectId)); if (c) scores = passageScores(a, c, all); });
    } catch { /* no vectors: pinned and earliest passages will do */ }
  }
  return webs.map((w) => ({
    name: w.name,
    passages: all.filter((p) => p.web_id === w.id)
      .sort((x, y) => y.pinned - x.pinned || (scores.get(y.id) ?? 0) - (scores.get(x.id) ?? 0) || x.id - y.id)
      .slice(0, perWeb).map((p) => p.text.slice(0, 500)),
  }));
}
