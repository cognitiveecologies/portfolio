import { db } from './db.ts';
import { HttpError } from './http.ts';
import { UNASSIGNED, appceptionAvailable, appceptionStatus } from './appception.ts';
import { draftBlanks, hasMaterial } from './blanks.ts';
import { findClaudeBin, type Ask } from './claude.ts';
import { appLabel, addIndexFeed, pullIndexProject, suggestFeeds } from './notes-index.ts';
import { acceptTech, isCondensed, techProposals } from './folders.ts';
import { syncStatus } from './sync.ts';
import { linkWeb, pendingSuggestions } from './webs.ts';
import { acceptMilestone, cvFiles, cvKey, cvProposals, outcomeProposals, readCv, type CvRead, type MilestoneFields } from './milestones.ts';
import { getProject, listProjects, ownedProject } from './store.ts';
import type { BlanksDraft, Inbox, InboxItem, User } from '../shared/types.ts';

/**
 * "What's new": everything the library could do next, as proposals to accept or dismiss. Nothing here changes a
 * project until the person says so. Proposals are worked out fresh from the library each time, so one that has
 * been dealt with elsewhere simply stops appearing; only dismissals and waiting drafts are stored.
 */

interface StateRow { key: string; status: 'dismissed' | 'drafted'; payload: string }

const states = (userId: number) =>
  new Map((db.prepare('SELECT key, status, payload FROM inbox_state WHERE user_id = ?').all(userId) as unknown as StateRow[]).map((r) => [r.key, r]));

const setState = (userId: number, key: string, status: StateRow['status'], payload = '') =>
  db.prepare(
    `INSERT INTO inbox_state (user_id, key, status, payload) VALUES (?,?,?,?)
     ON CONFLICT (user_id, key) DO UPDATE SET status = excluded.status, payload = excluded.payload, updated_at = datetime('now')`,
  ).run(userId, key, status, payload);

const clearState = (userId: number, key: string) =>
  db.prepare('DELETE FROM inbox_state WHERE user_id = ? AND key = ?').run(userId, key);

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

// ---------- the proposals ----------

/** Appception projects that feed nothing here yet. */
function newProjects(user: User): InboxItem[] {
  if (!user.is_default || !appceptionAvailable()) return [];
  const status = appceptionStatus(user.id);
  const fedBy = new Map(status.projects.map((p) => [p.name, p.links]));
  return status.projects.filter((p) => p.links.length === 0).map((p) => {
    const candidates = p.suggestions.map((s) => ({ project_id: s.project_id, title: s.title, why: 'a similar name' }));
    for (const l of p.predecessor ? fedBy.get(p.predecessor) ?? [] : []) {
      if (!candidates.some((c) => c.project_id === l.project_id)) {
        candidates.push({ project_id: l.project_id, title: l.title, why: `holds “${p.predecessor}”, which this grew out of` });
      }
    }
    const size = `${plural(p.doc_count, 'document')}, ${plural(p.word_count, 'word')}`;
    return {
      key: `new_project:${p.name}`,
      kind: 'new_project' as const,
      project_id: null,
      title: p.name === UNASSIGNED ? 'Writing with no project in Appception' : p.name,
      detail: p.predecessor ? `${size}. Follows “${p.predecessor}”.` : `${size}.`,
      appception: { name: p.name, doc_count: p.doc_count, word_count: p.word_count, predecessor: p.predecessor, candidates },
    };
  });
}

/** Projects that only collect writing Appception has no project for. They aren't a work, so they get no summary or date. */
const catchAlls = (userId: number) => new Set(
  (db.prepare("SELECT f.project_id FROM feeds f JOIN projects p ON p.id = f.project_id WHERE p.user_id = ? AND f.source = 'appception' AND f.container = ?")
    .all(userId, UNASSIGNED) as { project_id: number }[]).map((r) => r.project_id));

/** A collection in another app (a board, a notebook...) named like a project that it doesn't feed yet. */
function feedProposals(user: User): InboxItem[] {
  if (!user.is_default) return [];
  let found: ReturnType<typeof suggestFeeds> = [];
  try { found = suggestFeeds(user.id, catchAlls(user.id)); } catch { return []; } // no notes index, or unreadable: no proposals
  return found.map((f) => ({
    key: `feed:${f.project_id}:${f.container.app}:${f.container.ref}`,
    kind: 'feed' as const,
    project_id: f.project_id,
    title: f.project,
    detail: `${appLabel(f.container.app)} has a ${f.container.kind} called “${f.container.name}” with ${plural(f.container.count, 'passage')} of your own writing.`,
    feed: { app: f.container.app, label: appLabel(f.container.app), ref: f.container.ref, name: f.container.name, count: f.container.count },
  }));
}

/** Ideas of the writer's (webs in the notes index) that sit closer than usual to a project's own writing. */
function webProposals(user: User): InboxItem[] {
  if (!user.is_default) return [];
  return pendingSuggestions(user.id).map((s) => ({
    key: `web:${s.project_id}:${s.web_id}`,
    kind: 'web' as const,
    project_id: s.project_id,
    title: s.project,
    detail: `“${s.web}” (${plural(s.passages, 'passage')} of yours) sits close in meaning to this project's writing.`,
    web: { id: s.web_id, name: s.web, passages: s.passages },
  }));
}

interface DatedRow { project_id: number; title: string; source_meta: string }

/** The earliest year any of a project's imported writing carries, for projects with no start date. */
function earliestYears(userId: number): Map<number, { year: string; title: string; count: number }> {
  const rows = db.prepare(
    `SELECT i.project_id, i.title, i.source_meta FROM items i JOIN projects p ON p.id = i.project_id
      WHERE p.user_id = ? AND p.started_at = '' AND i.source_meta <> ''`,
  ).all(userId) as unknown as DatedRow[];
  const out = new Map<number, { year: string; title: string; count: number }>();
  for (const r of rows) {
    let written = '';
    try { written = String((JSON.parse(r.source_meta) as { written_at?: string }).written_at ?? ''); } catch { continue; }
    const year = /^(19|20)\d{2}/.exec(written.trim())?.[0];
    if (!year) continue;
    const cur = out.get(r.project_id);
    if (!cur) out.set(r.project_id, { year, title: r.title, count: 1 });
    else { cur.count++; if (year < cur.year) { cur.year = year; cur.title = r.title; } }
  }
  return out;
}

function dateProposals(userId: number): InboxItem[] {
  const titles = new Map(listProjects(userId).map((p) => [p.id, p.title]));
  const skip = catchAlls(userId);
  return [...earliestYears(userId).entries()].filter(([id]) => !skip.has(id)).map(([project_id, d]) => ({
    key: `dates:${project_id}:${d.year}`,
    kind: 'dates' as const,
    project_id,
    title: titles.get(project_id) ?? '',
    detail: `No start date yet. The earliest dated writing about it is from ${d.year} (“${d.title}”), out of ${plural(d.count, 'dated piece')}.`,
    started_at: d.year,
  }));
}

/** Projects with no summary that have enough of the writer's own text to assemble one from. */
function blankProposals(userId: number, saved: Map<string, StateRow>): InboxItem[] {
  const out: InboxItem[] = [];
  const skip = catchAlls(userId);
  for (const p of listProjects(userId)) {
    if (p.summary.trim() || skip.has(p.id)) continue;
    const bodies = (db.prepare('SELECT body, source_meta FROM items WHERE project_id = ?').all(p.id) as { body: string; source_meta: string }[]);
    if (!hasMaterial(bodies)) continue;
    const key = `blanks:${p.id}`;
    let draft: BlanksDraft | undefined;
    const row = saved.get(key);
    if (row?.status === 'drafted') { try { draft = JSON.parse(row.payload) as BlanksDraft; } catch { /* stale draft: offer to draft again */ } }
    out.push({
      key, kind: 'blanks', project_id: p.id, title: p.title,
      detail: draft
        ? 'A summary put together from sentences you have already written. Edit it, then accept or dismiss.'
        : `No summary yet. One can be put together from your own sentences across ${plural(bodies.filter((b) => b.body.trim() && !isCondensed(b)).length, 'piece')} of writing.`,
      draft,
      empty: { summary: true, subtitle: !p.subtitle.trim(), kind: !p.kind.trim() },
    });
  }
  return out;
}

/** Entries still in draft whose project has gained material since they were written. Frozen entries are finished. */
function staleEntries(userId: number): InboxItem[] {
  const rows = db.prepare(
    `SELECT e.project_id, e.lens_id, p.title, l.name AS lens_name,
            (SELECT COUNT(*) FROM items i WHERE i.project_id = e.project_id AND i.created_at > e.updated_at) AS fresh
       FROM entries e JOIN projects p ON p.id = e.project_id JOIN lenses l ON l.id = e.lens_id
      WHERE p.user_id = ? AND e.status = 'draft'`,
  ).all(userId) as unknown as { project_id: number; lens_id: number; title: string; lens_name: string; fresh: number }[];
  return rows.filter((r) => r.fresh > 0).map((r) => ({
    key: `stale:${r.project_id}:${r.lens_id}:${r.fresh}`,
    kind: 'stale_entry' as const,
    project_id: r.project_id,
    title: r.title,
    detail: `${plural(r.fresh, 'new item')} since the ${r.lens_name} entry was written.`,
    lens: { id: r.lens_id, name: r.lens_name },
  }));
}

/** A CV waiting to be read for milestones, or what was read from it. */
function cvItems(user: User, saved: Map<string, StateRow>): InboxItem[] {
  if (!user.is_default) return [];
  const titles = new Map(listProjects(user.id).map((p) => [p.id, p.title]));
  const out: InboxItem[] = [];
  for (const f of cvFiles(user.id)) {
    const row = saved.get(cvKey(f));
    if (row?.status === 'drafted') {
      try { out.push(...cvProposals(user.id, f, JSON.parse(row.payload) as CvRead, titles)); } catch { /* unreadable: offer to read again */ }
      continue;
    }
    out.push({ key: cvKey(f), kind: 'cv', project_id: null, title: f.original_name, cv: { file_id: f.id, name: f.original_name },
      detail: 'Not read yet. Claude copies out the lines that look like publications, talks, residencies and awards, each checked against the CV word for word, and you decide which become milestones.' });
  }
  return out;
}

export function inbox(user: User): Inbox {
  const saved = states(user.id);
  const all = [...newProjects(user), ...feedProposals(user), ...webProposals(user), ...techProposals(user), ...outcomeProposals(user), ...cvItems(user, saved), ...blankProposals(user.id, saved), ...dateProposals(user.id), ...staleEntries(user.id)];
  const items = all.filter((i) => saved.get(i.key)?.status !== 'dismissed');
  return { items, dismissed: all.length - items.length, sync: syncStatus(), claude: findClaudeBin() !== null };
}

// ---------- acting on them ----------

function projectOf(key: string, userId: number) {
  const id = Number(key.split(':')[1]);
  if (!Number.isInteger(id)) throw new HttpError(400, 'No such proposal.');
  return ownedProject(id, userId);
}

export function dismiss(userId: number, key: string) {
  if (!key) throw new HttpError(400, 'No such proposal.');
  setState(userId, key, 'dismissed');
}

/** Brings back everything dismissed. */
export function restoreDismissed(userId: number): number {
  return Number(db.prepare("DELETE FROM inbox_state WHERE user_id = ? AND status = 'dismissed'").run(userId).changes);
}

/** Reads a CV for milestones. The only inbox step besides drafting a summary that calls Claude, and only when asked. */
export async function readCvFor(userId: number, key: string, ask?: Ask) {
  if (!key.startsWith('cv:')) throw new HttpError(400, 'That is not a CV.');
  const read = await readCv(userId, key, ask);
  setState(userId, key, 'drafted', JSON.stringify(read));
  return read;
}

export async function draft(userId: number, key: string, ask?: Ask): Promise<BlanksDraft> {
  if (!key.startsWith('blanks:')) throw new HttpError(400, 'Only a missing summary can be drafted.');
  const project = projectOf(key, userId);
  const d = await draftBlanks(project.id, userId, ask);
  setState(userId, key, 'drafted', JSON.stringify(d));
  return d;
}

/**
 * Applies a proposal. A field is only ever filled while it is still empty, so accepting can't overwrite something
 * typed on the project page in the meantime.
 */
export function accept(userId: number, key: string, fields: { summary?: unknown; subtitle?: unknown; kind?: unknown } & MilestoneFields = {}) {
  if (key.startsWith('cvm:')) {
    // From a CV the project may not be known yet; the person picks it when they accept.
    const m = acceptMilestone(userId, Number(fields.project_id), fields);
    setState(userId, key, 'dismissed'); // handled: the same CV line isn't offered again if the milestone is later removed
    return getProject(m.project_id)!;
  }
  if (key.startsWith('tech:')) {
    // A folder, not a project: start a project from it, or feed the one the person picked.
    const into = Number(fields.project_id) || undefined;
    acceptTech(userId, key.slice(5), into);
    return;
  }
  if (key.startsWith('milestone:')) {
    // Tied to a project by the key, or, for the writer's general writing, by the one they pick.
    const fromKey = Number(key.split(':')[1]);
    return getProject(acceptMilestone(userId, fromKey > 0 ? fromKey : Number(fields.project_id), fields).project_id)!;
  }
  const project = projectOf(key, userId);
  if (key.startsWith('dates:')) {
    const year = key.split(':')[2] ?? '';
    if (!/^(19|20)\d{2}$/.test(year)) throw new HttpError(400, 'No such proposal.');
    db.prepare("UPDATE projects SET started_at = ? WHERE id = ? AND started_at = ''").run(year, project.id);
  } else if (key.startsWith('web:')) {
    linkWeb(project.id, Number(key.split(':')[2]), userId);
  } else if (key.startsWith('feed:')) {
    const [, , app, ...rest] = key.split(':');
    addIndexFeed(project.id, `${app}:${rest.join(':')}`);
    pullIndexProject(project.id);
  } else if (key.startsWith('blanks:')) {
    const fill = (column: 'summary' | 'subtitle' | 'kind', value: unknown) => {
      const text = typeof value === 'string' ? value.trim() : '';
      if (text) db.prepare(`UPDATE projects SET ${column} = ? WHERE id = ? AND TRIM(${column}) = ''`).run(text, project.id);
    };
    fill('summary', fields.summary); fill('subtitle', fields.subtitle); fill('kind', fields.kind);
    clearState(userId, key);
  } else {
    throw new HttpError(400, 'That proposal has nothing to accept.');
  }
  return getProject(project.id)!;
}
