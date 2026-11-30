import type { DocEntry, DocQuote } from '../shared/portfolio-doc.ts';
import type { EntryFlag, Item } from '../shared/types.ts';
import { isCondensed } from './folders.ts';

/**
 * The truth check behind "facts locked, prose free, quotes verified". Nothing here rewrites what Claude wrote —
 * a bad quote is dropped (it would otherwise misquote the writer's own work) and everything else is only
 * flagged, so the person sees exactly what has no record behind it and decides.
 */

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * Keeps quotes that are a verbatim (whitespace-normalised) substring of the item they cite, and belong to this
 * project. Anything else is silently wrong in a way that matters — a misquote of the writer's own words — so it
 * is dropped rather than flagged, and the drop itself is reported.
 */
export function verifyQuotes(quotes: DocQuote[], items: Item[]): { quotes: DocQuote[]; flags: EntryFlag[] } {
  const byId = new Map(items.map((i) => [i.id, i]));
  const kept: DocQuote[] = [];
  const flags: EntryFlag[] = [];
  for (const q of quotes) {
    const text = q.text.trim();
    const item = byId.get(q.source_item_id);
    const ok = text.length > 0 && item != null && norm(item.body).includes(norm(text));
    if (ok && item && isCondensed(item)) {
      // Text an assistant wrote about the work is a source of facts, never of the writer's words.
      flags.push({ kind: 'quote_removed', text: text.slice(0, 140), detail: 'that item was written by an assistant about the work, not by you' });
    } else if (ok) kept.push({ ...q, text });
    else flags.push({ kind: 'quote_removed', text: text.slice(0, 140), detail: item ? "not found in that item's text" : 'cites an item outside this project' });
  }
  return { quotes: kept, flags };
}

// Promotional words that are flagged in any entry, whether or not a voice skill is configured.
const BANNED_PHRASES = [
  'award-winning', 'acclaimed', 'visionary', 'cutting-edge', 'cutting edge', 'groundbreaking', 'ground-breaking',
  'prestigious', 'world-renowned', 'world renowned', 'renowned', 'passionate about', 'thrilled', 'excited to',
  'uniquely positioned', 'profound', 'insightful', 'thought-provoking', 'seamlessly', 'innovative', 'tapestry',
];
const OUTCOME_WORDS = ['accepted', 'rejected', 'waitlisted', 'shortlisted for consideration', 'application', 'applicant', 'grant committee', 'dear board', 'dear admissions'];
const CONTACT = /[\w.+-]+@[\w-]+\.[\w.-]+|(?:\+?\d[\s.-]?){9,}\d/;

/** Register slips a mechanical scan can actually catch. Everything else is a judgement call left to the person. */
export function flagVoice(blurb: string): EntryFlag[] {
  const flags: EntryFlag[] = [];
  const low = blurb.toLowerCase();
  for (const phrase of BANNED_PHRASES) if (low.includes(phrase)) flags.push({ kind: 'voice', text: phrase, detail: 'reads as generic promotional language, not this writer' });
  for (const word of OUTCOME_WORDS) if (low.includes(word)) flags.push({ kind: 'voice', text: word, detail: 'application process or outcome language does not belong on a portfolio' });
  if (CONTACT.test(blurb)) flags.push({ kind: 'voice', text: 'contact details', detail: 'an email address or phone number appears in the text' });
  return flags;
}

/** Two or more capitalised words in a row ("The Lamplight Review"), keeping common sentence-initial words out. */
// Pronouns and wh-words that only get capitalised by starting a sentence, not by being part of a name — unlike
// "The", "A" or "In", which commonly start a real title or venue ("The New Yorker") and must NOT be skipped.
const SKIP_START = new Set(['This', 'That', 'These', 'Those', 'Their', 'They', 'It', 'Its', 'What', 'How', 'Why', 'Who', 'When', 'Where', 'And', 'But', 'Written', 'Since', 'While', 'As']);
const PROPER_NOUN = /\b([A-Z][a-z]+(?:['’][A-Z]?[a-z]+)?(?:\s+(?:of|the|and|for|de|la)\s+|\s+)[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*)/g;
const YEAR = /\b(19|20)\d{2}\b/g;

/**
 * Multi-word capitalised phrases and years in the blurb that don't appear anywhere in the project's own
 * records (summary, item text, milestone titles, venue names). Heuristic and imperfect on both sides — it can
 * miss an unsupported single-word claim, and it can flag a phrase that is supported but phrased differently —
 * so these are shown to the person to confirm, never removed on their own.
 */
export function flagUnsupportedFacts(blurb: string, pool: string): EntryFlag[] {
  const poolLow = pool.toLowerCase();
  const flags: EntryFlag[] = [];
  const seen = new Set<string>();
  for (const m of blurb.matchAll(PROPER_NOUN)) {
    const phrase = m[0].trim();
    if (seen.has(phrase) || SKIP_START.has(phrase.split(' ')[0])) continue;
    seen.add(phrase);
    if (!poolLow.includes(phrase.toLowerCase())) flags.push({ kind: 'name', text: phrase, detail: "doesn't appear in this project's summary, items or milestones" });
  }
  for (const m of blurb.matchAll(YEAR)) {
    const year = m[0];
    if (seen.has(year)) continue;
    seen.add(year);
    if (!poolLow.includes(year)) flags.push({ kind: 'achievement', text: year, detail: "this year doesn't appear in this project's records" });
  }
  return flags;
}

/** Everything in the project a generated blurb is allowed to draw facts from. */
export function factPool(entry: { blurb: string }, items: Item[], summary: string, milestoneText: string[], venueNames: string[]): string {
  return [summary, ...items.map((i) => i.body), ...milestoneText, ...venueNames].join('\n');
}

export function verifyEntry(
  candidate: { blurb: string; quotes: DocQuote[] },
  items: Item[],
  pool: string,
): { blurb: string; quotes: DocQuote[]; flags: EntryFlag[] } {
  const { quotes, flags: quoteFlags } = verifyQuotes(candidate.quotes, items);
  const flags = [...quoteFlags, ...flagVoice(candidate.blurb), ...flagUnsupportedFacts(candidate.blurb, pool)];
  return { blurb: candidate.blurb, quotes, flags };
}
