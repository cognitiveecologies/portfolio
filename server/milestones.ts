import { createHash } from 'node:crypto';
import { db } from './db.ts';
import { HttpError } from './http.ts';
import { askStructured, type Ask } from './claude.ts';
import { normalise } from './matcher.ts';
import { UNASSIGNED } from './appception.ts';
import { listProjects, ownedProject, writeMilestone, writeVenue } from './store.ts';
import { MILESTONE_TYPES, type InboxItem, type MilestoneProposal, type MilestoneType, type User } from '../shared/types.ts';

/**
 * Proposes milestones (a residency, a talk, a publication) and the venues behind them, from two records the writer already has:
 * the applications in Appception that were accepted, and their CV. Both only ever propose. A milestone is a claim a portfolio
 * will state as fact, so nothing becomes one until the person has looked at it, filled in what only they know (when it happened),
 * and accepted it. Applications that were rejected, waitlisted or left open are never read here at all.
 */

const clip = (s: string, n = 140) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const flat = (s: string) => s.replace(/\s+/g, ' ').trim();
const low = (s: string) => flat(s).toLowerCase();
const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 8);

interface MilestoneLike { type: string; title: string; date: string; venue: string }

/** A milestone this project already has for the same venue, so the same thing isn't offered twice. */
function alreadyThere(projectId: number | null, p: { venue: string; type: string; title: string; date: string }): boolean {
  const rows = (projectId == null
    ? db.prepare('SELECT m.type, m.title, m.date, COALESCE(v.name, \'\') AS venue FROM milestones m LEFT JOIN venues v ON v.id = m.venue_id').all()
    : db.prepare('SELECT m.type, m.title, m.date, COALESCE(v.name, \'\') AS venue FROM milestones m LEFT JOIN venues v ON v.id = m.venue_id WHERE m.project_id = ?').all(projectId)) as unknown as MilestoneLike[];
  const venue = normalise(p.venue), title = normalise(p.title);
  return rows.some((m) => {
    const mv = normalise(m.venue), mt = normalise(m.title);
    if (venue && mv && (venue === mv || mv.includes(venue) || venue.includes(mv))) return !title || !mt || title === mt || m.type === p.type;
    return !venue && title && mt === title && (!p.date || !m.date || m.date === p.date);
  });
}

// ---------- from accepted applications ----------

interface Row { project_id: number; title: string; type: string; source_meta: string }

/**
 * An Appception application the writer marked accepted, for a project it feeds. A conference abstract becomes a talk and
 * anything else an award, both only as a first guess for the person to correct. The year is the year it was written, not
 * the year it happened, so the date is left blank for them to fill in.
 */
export function outcomeProposals(user: User): InboxItem[] {
  if (!user.is_default) return [];
  const rows = db.prepare(
    `SELECT i.project_id, p.title, i.item_type AS type, i.source_meta FROM items i JOIN projects p ON p.id = i.project_id
      WHERE p.user_id = ? AND i.source = 'appception' AND i.source_meta <> ''`,
  ).all(user.id) as unknown as Row[];

  // Writing Appception has no project for is the writer's general writing, not a work, so what it earned isn't tied to a project here.
  const general = new Set((db.prepare("SELECT f.project_id FROM feeds f WHERE f.source = 'appception' AND f.container = ?").all(UNASSIGNED) as { project_id: number }[]).map((r) => r.project_id));
  const groups = new Map<string, { project_id: number; project: string; application: string; docs: string[]; years: string[] }>();
  for (const r of rows) {
    let m: { application?: string; type?: string; outcome?: string; written_at?: string } = {};
    try { m = JSON.parse(r.source_meta); } catch { continue; }
    if (m.outcome?.trim().toLowerCase() !== 'accepted') continue; // rejected, waitlisted and unknown are never looked at
    const application = flat(m.application ?? '');
    if (!application) continue;
    const pid = general.has(r.project_id) ? 0 : r.project_id;
    const key = `${pid}|${normalise(application)}`;
    const g = groups.get(key) ?? { project_id: pid, project: pid ? r.title : 'Not tied to a project yet', application, docs: [], years: [] };
    g.docs.push(m.type ?? ''); if (m.written_at) g.years.push(String(m.written_at).slice(0, 4));
    groups.set(key, g);
  }

  const out: InboxItem[] = [];
  for (const g of groups.values()) {
    const type: MilestoneType = g.docs.some((d) => /abstract|conference/i.test(d)) ? 'talk' : 'awarded';
    if (alreadyThere(g.project_id || null, { venue: g.application, type, title: '', date: '' })) continue;
    const year = [...new Set(g.years)].sort()[0];
    out.push({
      key: `milestone:${g.project_id}:${normalise(g.application)}`, kind: 'milestone', project_id: g.project_id || null, title: g.project,
      detail: `Appception records an accepted application to ${g.application}${year ? ` (written ${year})` : ''}. Say what it was and when it happened, and it becomes a milestone.`,
      milestone: { type, venue: g.application, title: '', date: '', note: '', source: 'appception', evidence: '', needs_project: g.project_id === 0, existing_venue: venueId(user.id, g.application) != null },
    });
  }
  return out;
}

// ---------- from the CV ----------

const SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          evidence: { type: 'string' }, type: { type: 'string' }, venue: { type: 'string' },
          title: { type: 'string' }, date: { type: 'string' }, project_title: { type: 'string' },
        },
        required: ['evidence', 'type', 'venue', 'title', 'date', 'project_title'], additionalProperties: false,
      },
    },
    notes: { type: 'string' },
  },
  required: ['items', 'notes'],
  additionalProperties: false,
};

const SYSTEM = `You read a writer's CV and list the entries that would be milestones on a portfolio of their creative or scholarly work: something published, screened, exhibited, performed, shortlisted, awarded, commissioned, funded, written about, or given as a talk. A residency, fellowship, scholarship or prize is an award. A conference paper or reading is a talk.

You only copy. Rules:
1. evidence: the CV's own line for the entry, copied EXACTLY, character for character, on one line.
2. venue: who published, showed, hosted or funded it, copied exactly from the evidence. Empty string if the line names none.
3. title: the title of the piece, talk or prize, copied exactly from the evidence. Empty string if none.
4. date: the year, copied exactly from the evidence. Empty string if the line has none.
5. type: one of ${MILESTONE_TYPES.join(', ')}.
6. project_title: if the entry is clearly about one of the writer's <project> titles below, copy that title exactly; otherwise an empty string.
7. Skip education, jobs, teaching, skills, languages, references and anything you are unsure is a milestone. Skip entries with no venue and no title.
8. notes: one or two plain sentences about anything you were unsure of.`;

export interface CvCandidate { evidence: string; type: MilestoneType; venue: string; title: string; date: string; project_id: number | null }

/** Keeps only what can be traced to the CV's own words: a line copied exactly, with its venue, title and year found inside it. */
export function verifyCandidates(cv: string, raw: unknown, projects: { id: number; title: string }[]): { kept: CvCandidate[]; dropped: number } {
  const text = low(cv);
  const kept: CvCandidate[] = [];
  let dropped = 0;
  const seen = new Set<string>();
  for (const r of Array.isArray(raw) ? raw as Record<string, unknown>[] : []) {
    const evidence = flat(String(r.evidence ?? ''));
    const type = String(r.type ?? '') as MilestoneType;
    if (!evidence || !text.includes(low(evidence)) || !MILESTONE_TYPES.includes(type) || seen.has(low(evidence) + type)) { dropped++; continue; }
    const within = (v: unknown) => { const s = flat(String(v ?? '')); return s && low(evidence).includes(low(s)) ? s : ''; };
    const venue = within(r.venue), title = within(r.title);
    const year = within(r.date);
    if (!venue && !title) { dropped++; continue; }
    const wanted = low(String(r.project_title ?? ''));
    const project = wanted ? projects.find((p) => low(p.title) === wanted) : undefined;
    seen.add(low(evidence) + type);
    kept.push({ evidence, type, venue, title, date: /^(19|20)\d{2}$/.test(year) ? year : '', project_id: project?.id ?? null });
  }
  return { kept, dropped };
}

interface CvFile { id: number; original_name: string; extracted_text: string }

/** The CV files uploaded under "CV & files", with enough text to read. */
export const cvFiles = (userId: number) =>
  (db.prepare("SELECT id, original_name, extracted_text FROM files WHERE user_id = ? AND scope = 'portfolio' AND LOWER(label) = 'cv' ORDER BY id DESC").all(userId) as unknown as CvFile[])
    .filter((f) => f.extracted_text.trim().length > 200);

export const cvKey = (f: CvFile) => `cv:${f.id}:${hash(f.extracted_text)}`;

export interface CvRead { candidates: CvCandidate[]; dropped: number; notes: string }

export async function readCv(userId: number, key: string, ask: Ask = askStructured): Promise<CvRead> {
  const f = cvFiles(userId).find((x) => cvKey(x) === key);
  if (!f) throw new HttpError(404, 'That CV has changed or is gone.');
  const projects = listProjects(userId).map((p) => ({ id: p.id, title: p.title }));
  const out = await ask(SYSTEM, SCHEMA, `<cv>\n${f.extracted_text.slice(0, 60_000)}\n</cv>\n\n${projects.map((p) => `<project>${p.title}</project>`).join('\n')}`, (o) => {
    if (!Array.isArray(o.items)) throw new Error('Claude did not return the expected structure.');
  });
  const { kept, dropped } = verifyCandidates(f.extracted_text, out.items, projects);
  return { candidates: kept, dropped, notes: flat(String(out.notes ?? '')) };
}

/** What is still worth proposing from a read CV: not dismissed (the caller filters those), and not already a milestone. */
export function cvProposals(userId: number, f: CvFile, read: CvRead, titles: Map<number, string>): InboxItem[] {
  return read.candidates.map((c, n) => ({ c, n })).filter(({ c }) => !alreadyThere(c.project_id, c)).map(({ c, n }) => ({
    key: `cvm:${f.id}:${hash(f.extracted_text)}:${n}`, kind: 'milestone' as const, project_id: c.project_id,
    title: c.project_id != null ? titles.get(c.project_id) ?? '' : 'Not tied to a project yet',
    detail: `From your CV: “${clip(c.evidence)}”`,
    milestone: { type: c.type, venue: c.venue, title: c.title, date: c.date, note: '', source: 'cv' as const, evidence: c.evidence, needs_project: c.project_id == null, existing_venue: venueId(userId, c.venue) != null },
  }));
}

// ---------- accepting ----------

function venueId(userId: number, name: string): number | null {
  const n = normalise(name);
  if (!n) return null;
  const rows = db.prepare('SELECT id, name FROM venues WHERE user_id = ?').all(userId) as unknown as { id: number; name: string }[];
  return rows.find((v) => normalise(v.name) === n)?.id ?? null;
}

export interface MilestoneFields { type?: unknown; venue?: unknown; title?: unknown; date?: unknown; note?: unknown; project_id?: unknown }

/** Makes the milestone, and its venue if the writer doesn't have one by that name. What the person typed is what is saved. */
export function acceptMilestone(userId: number, projectId: number, f: MilestoneFields) {
  if (!Number.isInteger(projectId) || projectId <= 0) throw new HttpError(400, 'Pick which project it belongs to.');
  const project = ownedProject(projectId, userId);
  const type = String(f.type ?? '') as MilestoneType;
  if (!MILESTONE_TYPES.includes(type)) throw new HttpError(400, 'Pick what kind of milestone it is.');
  const venue = flat(String(f.venue ?? '')), title = flat(String(f.title ?? ''));
  if (!venue && !title) throw new HttpError(400, 'A milestone needs a venue or a title.');
  const venue_id = venue ? venueId(userId, venue) ?? writeVenue(null, userId, { name: venue }).id : null;
  return writeMilestone(null, project.id, { type, title, date: flat(String(f.date ?? '')), note: flat(String(f.note ?? '')), venue_id });
}
