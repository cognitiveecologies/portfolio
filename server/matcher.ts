/**
 * Suggests which Portfolio project an Appception project name belongs to. Appception names are free text,
 * so they arrive as compounds ("A & B") and with subtitles ("Title: what it is about").
 */

export function normalise(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’‘"“”`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** The names a project might go by: the whole thing, the part before a colon, and each side of "&" or "+". */
function aliases(name: string): { full: string; parts: string[] } {
  const full = normalise(name);
  const parts = new Set<string>();
  const heads = [name, name.split(':')[0]];
  for (const h of heads) {
    for (const piece of h.split(/\s+(?:&|\+|\/)\s+/)) {
      const n = normalise(piece);
      if (n && n !== full) parts.add(n);
    }
  }
  const head = normalise(name.split(':')[0]);
  if (head && head !== full) parts.add(head);
  return { full, parts: [...parts] };
}

const words = (s: string) => (s ? s.split(' ').length : 0);
const contains = (long: string, short: string) => ` ${long} `.includes(` ${short} `);

/** 1 = same name, 0.9 = same once a subtitle or half of a compound is set aside, 0.6 = one contains the other, 0 = no match. */
export function scoreMatch(portfolioTitle: string, appceptionName: string): number {
  const a = aliases(portfolioTitle);
  const b = aliases(appceptionName);
  if (!a.full || !b.full) return 0;
  if (a.full === b.full) return 1;

  const aAll = [a.full, ...a.parts];
  const bAll = [b.full, ...b.parts];
  if (aAll.some((x) => bAll.includes(x))) return 0.9;

  // Containment only counts for two or more words, so "salt" doesn't claim "Salt Marsh".
  for (const x of aAll) for (const y of bAll) {
    const [long, short] = x.length >= y.length ? [x, y] : [y, x];
    if (words(short) >= 2 && contains(long, short)) return 0.6;
  }
  return 0;
}

export const SUGGEST_THRESHOLD = 0.6;
