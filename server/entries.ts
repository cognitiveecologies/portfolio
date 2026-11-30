import { db } from './db.ts';
import { HttpError } from './http.ts';
import { askStructured, type Ask } from './claude.ts';
import { withVoice } from './voice.ts';
import { buildEntry } from './build-doc.ts';
import { flagUnsupportedFacts, flagVoice, verifyEntry, verifyQuotes } from './verify-entry.ts';
import { getProjectDetail, ownedProject } from './store.ts';
import { ownedLens } from './lenses.ts';
import { webContext } from './webs.ts';
import { isCondensed } from './folders.ts';
import { getEntryRow, listEntriesForProject as listRows, parseEntry, setEntryFrozen, updateEntryDoc, upsertEntry } from './entry-store.ts';
import type { DocEntry } from '../shared/portfolio-doc.ts';
import type { Item } from '../shared/types.ts';

/**
 * Turns one project into a written entry for one lens. The facts (images, milestones, dates, kind, status) are
 * never Claude's to write — they come straight from buildEntry(), mechanically, from records you entered.
 * Claude only proposes the blurb, which images lead, and up to three pull-quotes, all grounded in text you
 * already wrote; verifyEntry() then checks every quote character-for-character and flags anything else that
 * doesn't trace back to a record.
 */

export const getEntry = getEntryRow;
export const listEntriesForProject = listRows;
const parse = parseEntry;

const SCHEMA = {
  type: 'object',
  properties: {
    blurb: { type: 'string' },
    quotes: {
      type: 'array', maxItems: 3,
      items: {
        type: 'object',
        properties: { text: { type: 'string' }, source_item_id: { type: 'integer' }, attribution: { type: 'string' } },
        required: ['text', 'source_item_id', 'attribution'], additionalProperties: false,
      },
    },
    image_ids: { type: 'array', items: { type: 'integer' } },
    notes: { type: 'string' },
  },
  required: ['blurb', 'quotes', 'image_ids', 'notes'],
  additionalProperties: false,
};

const SYSTEM = `You write one entry in a creative/professional portfolio: the write-up of a single project, for a named angle (lens) and audience.

You are proposing text for the writer to review and edit — never a finished, unreviewable product.

Rules:
1. The blurb is prose ABOUT the project, written for the given lens's audience, in the voice described below. 40-180 words unless the material genuinely supports more.
2. Every fact in the blurb (a venue, a date, an award, a collaborator, a place, a credential, a number) MUST come from the <project> material you are given. Never invent, infer, or bring in a fact from outside it, even if you know it to be true of this writer from elsewhere. If the lens's audience_notes call for something the material doesn't have, leave it out rather than inventing it.
3. Never mention that this is an application, a submission, or any accepted/rejected/waitlisted outcome.
4. Never include contact details.
5. Quotes: choose 0-3 short passages (a sentence or two each) that are copied EXACTLY, character for character, from one item's text, and set source_item_id to that item's id. Do not paraphrase, fix, or improve a quote. An attribution is a short line naming what it's from (e.g. "From The Burren Story"), never a fabricated fact.
5c. Items marked voice="condensed" were written by an AI assistant to document the work (a README, notes on how it is built). They are good sources of facts about what the work is and does. Never quote them and never present their wording as the writer's.
5b. Some items are drawn from past applications and cover letters, and may contain a salutation or address a reader directly ("Dear...", "your organization", "your program"). You may use the facts and project description in such an item, but never quote or lift wording from a passage written to address a reader — that voice does not belong in a portfolio.
6. image_ids: from the <images> list, choose and order the ones that best lead the entry. An empty array means "use them all, in their existing order" — only return ids if you want to select or reorder.
7. If the project has almost nothing to write from (a title and nothing else), write a short, honest blurb from what's there rather than padding it, and say so in notes.
9. <webs> holds recurring ideas of the writer's that they have accepted for this project: a name and a few of their own passages each. Use them only to decide what to emphasise and how to frame the project for this lens. Never take a fact from them, never quote them, and never name them or say where they come from.
8. notes: one or two sentences for the writer — anything you left out, any fact you couldn't find support for, anything they might want to add.`;

const PROMPT_BUDGET = 90_000;
const priority = (i: Item) => (i.item_type === 'statement' || i.item_type === 'work' ? 0 : i.item_type === 'image' || i.item_type === 'moodboard' ? 0 : i.source === 'index' ? 2 : 1);
const writtenOf = (i: Item) => { try { return String((JSON.parse(i.source_meta) as { written_at?: string }).written_at ?? ''); } catch { return ''; } };

export function withinBudget(items: Item[], budget = PROMPT_BUDGET): Item[] {
  const ranked = [...items].sort((a, b) => priority(a) - priority(b) || writtenOf(b).localeCompare(writtenOf(a)));
  const keep = new Set<number>();
  let used = 0;
  for (const i of ranked) {
    const size = Math.min(i.body.length, 6000);
    if (used + size > budget && keep.size > 0 && priority(i) > 0) continue;
    keep.add(i.id); used += size;
  }
  return items.filter((i) => keep.has(i.id));
}

function buildUserPrompt(project: ReturnType<typeof getProjectDetail>, lens: { name: string; audience_notes: string }, instruction: string, previous?: DocEntry) {
  // A project fed from several apps can hold hundreds of notes. Your own statements and the work itself go first, then
  // newest first, up to a budget, so the prompt stays a size Claude can read well. Quotes are still checked against everything.
  const items = withinBudget(project.items.filter((i) => i.body.trim() || i.file_id));
  const images = items.filter((i) => (i.item_type === 'image' || i.item_type === 'moodboard') && i.file_id);
  const lines = [
    `<lens name="${lens.name}">${lens.audience_notes || '(no specific notes for this lens)'}</lens>`,
    `<project title="${project.title}" kind="${project.kind}" status="${project.status}">`,
    project.summary ? `<summary>${project.summary}</summary>` : '<summary>(none written yet)</summary>',
    ...items.map((i) => `<item id="${i.id}" type="${i.item_type}"${isCondensed(i) ? ' voice="condensed"' : ''} title="${i.title}">\n${i.body.slice(0, 6000)}\n</item>`),
    ...project.milestones.map((m) => `<milestone type="${m.type}" title="${m.title}" date="${m.date}"${m.note ? ` note="${m.note}"` : ''} />`),
    `</project>`,
    `<images>${images.map((i) => i.id).join(', ') || '(none)'}</images>`,
  ];
  const webs = webContext(project.id);
  if (webs.length) {
    lines.push(`<webs>\n${webs.map((w) => `<web name="${w.name}">\n${w.passages.map((p) => `<passage>${p}</passage>`).join('\n')}\n</web>`).join('\n')}\n</webs>`);
  }
  if (previous) lines.push(`<previous_blurb>${previous.blurb}</previous_blurb>`);
  if (instruction.trim()) lines.push(`<instruction>${instruction.trim()}</instruction>`);
  else if (previous) lines.push(`<instruction>Write a fresh version; the writer gave no specific instruction this time.</instruction>`);
  return lines.join('\n\n');
}

/** All the project's own text, for checking a blurb's facts against — never anything from outside the project. */
function poolFor(project: ReturnType<typeof getProjectDetail>): string {
  const milestoneText = project.milestones.map((m) => [m.title, m.date, m.note].filter(Boolean).join(' '));
  const venueNames = (db.prepare(
    'SELECT DISTINCT v.name FROM milestones m JOIN venues v ON v.id = m.venue_id WHERE m.project_id = ?',
  ).all(project.id) as { name: string }[]).map((r) => r.name);
  return [project.summary, ...project.items.map((i) => i.body), ...milestoneText, ...venueNames].join('\n');
}

export async function generateEntry(projectId: number, lensId: number, userId: number, instruction: string, ask: Ask = askStructured): Promise<ReturnType<typeof parse>> {
  const project = getProjectDetail(projectId, userId);
  const lens = ownedLens(lensId, userId);
  const existing = getEntry(projectId, lensId);
  if (existing?.status === 'frozen') throw new HttpError(400, 'This entry is frozen. Unlock it before regenerating.');

  const previousDoc = existing ? parse(existing).doc : undefined;
  const out = await ask(
    withVoice(SYSTEM),
    SCHEMA,
    buildUserPrompt(project, lens, instruction, previousDoc),
    (o) => {
      if (typeof o.blurb !== 'string' || !Array.isArray(o.quotes) || !Array.isArray(o.image_ids)) {
        throw new Error('Claude did not return the expected structure.');
      }
    },
  );

  const mechanical = buildEntry(projectId, userId);
  const { blurb, quotes, flags } = verifyEntry(
    { blurb: String(out.blurb ?? ''), quotes: (out.quotes ?? []).map((q: any) => ({ text: String(q.text ?? ''), source_item_id: Number(q.source_item_id), attribution: String(q.attribution ?? '') })) },
    project.items as unknown as Item[],
    poolFor(project),
  );
  const requestedOrder = Array.isArray(out.image_ids) ? out.image_ids.map(Number) : [];
  const images = requestedOrder.length
    ? requestedOrder.map((id: number) => mechanical.images.find((im) => im.file_id === (project.items.find((i) => i.id === id)?.file_id))).filter((x: typeof mechanical.images[number] | undefined): x is typeof mechanical.images[number] => !!x)
    : mechanical.images;

  const doc: DocEntry = { ...mechanical, blurb, quotes, images };
  const notes = String(out.notes ?? '').trim();

  return upsertEntry(projectId, lensId, doc, flags, instruction, notes);
}

export function saveEntryEdit(projectId: number, lensId: number, userId: number, b: { blurb?: unknown; quotes?: unknown }) {
  ownedProject(projectId, userId);
  const existing = getEntry(projectId, lensId);
  if (!existing) throw new HttpError(404, 'No entry to edit yet — generate one first.');
  const current = parse(existing);
  if (current.status === 'frozen') throw new HttpError(400, 'This entry is frozen. Unlock it before editing.');

  const project = getProjectDetail(projectId, userId);
  const blurb = typeof b.blurb === 'string' ? b.blurb : current.doc.blurb;
  const rawQuotes = (Array.isArray(b.quotes) ? b.quotes : current.doc.quotes) as { text?: unknown; source_item_id?: unknown; attribution?: unknown }[];
  const normalisedQuotes = rawQuotes.map((q) => ({ text: String(q.text ?? ''), source_item_id: Number(q.source_item_id), attribution: String(q.attribution ?? '') }));
  const { quotes, flags: quoteFlags } = verifyQuotes(normalisedQuotes, project.items as unknown as Item[]);
  const flags = [...quoteFlags, ...flagVoice(blurb), ...flagUnsupportedFacts(blurb, poolFor(project))];
  const doc: DocEntry = { ...current.doc, blurb, quotes };
  return updateEntryDoc(projectId, lensId, doc, flags);
}


export function setFrozen(projectId: number, lensId: number, userId: number, frozen: boolean) {
  ownedProject(projectId, userId);
  const existing = getEntry(projectId, lensId);
  if (!existing) throw new HttpError(404, 'No entry yet.');
  return setEntryFrozen(projectId, lensId, frozen);
}
