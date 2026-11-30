import { askStructured, type Ask } from './claude.ts';
import { flagVoice } from './verify-entry.ts';
import { getProjectDetail } from './store.ts';
import { isCondensed } from './folders.ts';
import type { BlanksDraft, Item } from '../shared/types.ts';

/**
 * Fills a project's empty summary, subtitle and kind from sentences the writer has already written about it.
 * Claude only chooses and orders; it writes nothing. Every sentence it offers is then looked for, word for word,
 * in the project's own items, and one that isn't there is left out. So the rule that Claude never writes the
 * summary still holds: what comes back is the writer's wording, selected.
 */

const SCHEMA = {
  type: 'object',
  properties: {
    summary: {
      type: 'array', maxItems: 6,
      items: {
        type: 'object',
        properties: { text: { type: 'string' }, source_item_id: { type: 'integer' } },
        required: ['text', 'source_item_id'], additionalProperties: false,
      },
    },
    subtitle: { type: 'string' },
    kind: { type: 'string' },
    notes: { type: 'string' },
  },
  required: ['summary', 'subtitle', 'kind', 'notes'],
  additionalProperties: false,
};

const SYSTEM = `You are choosing sentences, not writing them. A writer's project has no summary yet. You are given things they have already written about it. Pick sentences of theirs that, read in order, describe the project to a stranger.

Rules:
1. summary: 2 to 5 whole sentences, each copied EXACTLY, character for character, from one item, with source_item_id set to that item's id. Never join, trim, fix, paraphrase or improve a sentence. 50 to 130 words in all. Order them so they read as one description: what the project is, what it does or asks, what form it takes.
2. Items with from="index" are loose notes and spoken thoughts from the writer's other apps. Use a sentence from one only if no statement says the same thing, and never a fragment that depends on what came before it.
   Prefer items of type "statement" (the writer describing the project) and, where the same idea appears in several versions, the most recently written.
3. Never pick a sentence that addresses a reader ("Dear...", "your program", "I am applying"), names a residency, funder, programme or institution being applied to, says what the writer would do if selected, mentions money, an outcome or contact details, or only makes sense inside a letter.
4. Never pick a sentence about a different project. Material from general applications may describe other work.
5. subtitle: one phrase of 3 to 12 words, copied exactly from an item, that says what the project is ("a short story about the Burren"). Empty string if no phrase in the material does that.
6. kind: 1 to 4 words, copied exactly from an item, naming the form (novel, short story collection, installation, research project). Empty string if the material never names it.
7. If the material has too little to choose from, return fewer sentences, or none. Do not make up the difference.
8. notes: one or two plain sentences for the writer about what you could not find. Refer to an item by its title, never by its id number.`;

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
const BUDGET = 90_000;
const PER_ITEM = 6000;

/** Statements first, then newest first, until the prompt is as big as it should get. */
function chosenItems(items: Item[]): { item: Item; written_at: string }[] {
  // Only the writer's own wording: a summary is never assembled from what an assistant wrote about the work.
  const withText = items.filter((i) => i.body.trim() && !isCondensed(i)).map((item) => {
    let written_at = '';
    try { written_at = String((JSON.parse(item.source_meta) as { written_at?: string }).written_at ?? ''); } catch { /* entered by hand */ }
    return { item, written_at };
  });
  withText.sort((a, b) =>
    Number(b.item.item_type === 'statement' || b.item.item_type === 'work') - Number(a.item.item_type === 'statement' || a.item.item_type === 'work')
    || b.written_at.localeCompare(a.written_at));
  const out: typeof withText = [];
  let used = 0;
  for (const x of withText) {
    const size = Math.min(x.item.body.length, PER_ITEM);
    if (used + size > BUDGET && out.length) break;
    out.push(x); used += size;
  }
  return out;
}

export const hasMaterial = (items: Pick<Item, 'body' | 'source_meta'>[]) => items.some((i) => i.body.trim().length > 200 && !isCondensed(i));

export async function draftBlanks(projectId: number, userId: number, ask: Ask = askStructured): Promise<BlanksDraft> {
  const project = getProjectDetail(projectId, userId);
  const picked = chosenItems(project.items as unknown as Item[]);
  const prompt = [
    `<project title="${project.title}">`,
    ...picked.map(({ item, written_at }) =>
      `<item id="${item.id}" type="${item.item_type}" from="${item.source}" title="${item.title}"${written_at ? ` written="${written_at}"` : ''}>\n${item.body.slice(0, PER_ITEM)}\n</item>`),
    '</project>',
  ].join('\n\n');

  const out = await ask(SYSTEM, SCHEMA, prompt, (o) => {
    if (!Array.isArray(o.summary)) throw new Error('Claude did not return the expected structure.');
  });

  const all = project.items as unknown as Item[];
  const bodies = all.map((i) => ({ item: i, text: norm(i.body) }));
  const find = (text: string, citedId: number, fold = false) => {
    const needle = fold ? norm(text).toLowerCase() : norm(text);
    const has = (b: { text: string }) => (fold ? b.text.toLowerCase() : b.text).includes(needle);
    // The cited item first; failing that, anywhere in this project. A wrong citation is corrected, not trusted.
    return bodies.find((b) => b.item.id === citedId && has(b)) ?? bodies.find(has);
  };

  const parts: BlanksDraft['parts'] = [];
  let dropped = 0;
  for (const s of out.summary as { text?: unknown; source_item_id?: unknown }[]) {
    const text = norm(String(s.text ?? ''));
    const hit = text.length > 20 ? find(text, Number(s.source_item_id)) : undefined;
    if (hit && !parts.some((p) => p.text === text)) parts.push({ text, item_id: hit.item.id, item_title: hit.item.title });
    else dropped++;
  }
  // A phrase is kept only if the writer used it; capitalisation may differ ("Novel" at the start of a line).
  const phrase = (v: unknown, maxWords: number) => {
    const text = norm(String(v ?? '')).replace(/[.;,]+$/, '');
    const n = text ? text.split(' ').length : 0;
    return n > 0 && n <= maxWords && find(text, -1, true) ? text : '';
  };

  const summary = parts.map((p) => p.text).join(' ');
  return {
    summary, parts,
    subtitle: phrase(out.subtitle, 14),
    kind: phrase(out.kind, 5),
    notes: String(out.notes ?? '').trim(),
    dropped,
    flags: flagVoice(summary),
  };
}
