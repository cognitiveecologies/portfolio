import { db } from './db.ts';
import { HttpError } from './http.ts';
import type { Lens } from '../shared/types.ts';

/**
 * A lens is a reusable angle a portfolio can be written for — creative writing, academic, art-science, and
 * whatever else the person adds. Every profile gets a starter set once; deleting one doesn't bring it back.
 */

const STARTERS: { name: string; description: string; audience_notes: string }[] = [
  {
    name: 'Creative writing',
    description: 'For editors, residencies, agents and readers of the work itself.',
    audience_notes: 'Lead with the work and a pull-quote, not credentials. Publication and recognition matter more than institutions. Keep academic framing out.',
  },
  {
    name: 'Academic',
    description: 'For hiring committees, admissions and fellowship panels.',
    audience_notes: 'Lead with research questions, method and institutional affiliations. Publications and talks are citations, not highlights. Restrained tone; the CV does more work here than the prose.',
  },
  {
    name: 'Art & science',
    description: 'For interdisciplinary residencies, science-adjacent grants and collaborators.',
    audience_notes: "Name the specific collaboration or discipline crossed, not 'interdisciplinary' as a buzzword. Balance the creative and research sides evenly; neither is the accessory.",
  },
  {
    name: 'General',
    description: 'A broad, all-purpose portfolio for anyone landing on it cold.',
    audience_notes: 'Assume no prior context. Explain what kind of work this is before diving into any one piece. Favor the most widely legible projects.',
  },
];

const TECH: { name: string; description: string; audience_notes: string } = {
  name: 'Tech',
  description: 'For engineering hiring managers, collaborators and technical readers.',
  audience_notes: 'Lead with what was built, the stack and the hard technical problem solved — not the idea or the inspiration. Link to live demos, repos or write-ups where they exist. Keep literary or academic framing out.',
};

export function seedLenses(userId: number) {
  const already = (db.prepare('SELECT lenses_seeded FROM users WHERE id = ?').get(userId) as { lenses_seeded: number } | undefined)?.lenses_seeded;
  const insert = db.prepare('INSERT OR IGNORE INTO lenses (user_id,name,description,audience_notes,position) VALUES (?,?,?,?,?)');
  if (!already) {
    STARTERS.forEach((s, i) => insert.run(userId, s.name, s.description, s.audience_notes, i));
    db.prepare('UPDATE users SET lenses_seeded = 1 WHERE id = ?').run(userId);
  }
  // Added after lenses_seeded already existed for some profiles; back-filled once, same as the original starters.
  const techDone = (db.prepare('SELECT tech_lens_seeded FROM users WHERE id = ?').get(userId) as { tech_lens_seeded: number } | undefined)?.tech_lens_seeded;
  if (!techDone) {
    const pos = (db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS n FROM lenses WHERE user_id = ?').get(userId) as { n: number }).n;
    insert.run(userId, TECH.name, TECH.description, TECH.audience_notes, pos);
    db.prepare('UPDATE users SET tech_lens_seeded = 1 WHERE id = ?').run(userId);
  }
}

export const listLenses = (userId: number) => {
  seedLenses(userId);
  return db.prepare('SELECT * FROM lenses WHERE user_id = ? ORDER BY position, id').all(userId) as unknown as Lens[];
};

export const getLens = (id: number) => db.prepare('SELECT * FROM lenses WHERE id = ?').get(id) as unknown as Lens | undefined;

export function ownedLens(id: number, userId: number): Lens {
  const lens = getLens(id);
  if (!lens || lens.user_id !== userId) throw new HttpError(404, 'No such lens.');
  return lens;
}

export function writeLens(id: number | null, userId: number, b: any): Lens {
  const name = String(b.name ?? '').trim();
  if (!name) throw new HttpError(400, 'A lens needs a name.');
  const vals = [name, String(b.description ?? '').trim(), String(b.audience_notes ?? '').trim()];
  try {
    if (id == null) {
      const pos = (db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS n FROM lenses WHERE user_id = ?').get(userId) as { n: number }).n;
      const r = db.prepare('INSERT INTO lenses (name,description,audience_notes,user_id,position) VALUES (?,?,?,?,?)').run(...(vals as any), userId, pos);
      return getLens(Number(r.lastInsertRowid))!;
    }
    ownedLens(id, userId);
    db.prepare('UPDATE lenses SET name=?,description=?,audience_notes=? WHERE id=?').run(...(vals as any), id);
    return getLens(id)!;
  } catch (e) {
    if (e instanceof Error && /UNIQUE/.test(e.message)) throw new HttpError(400, `You already have a lens called "${name}".`);
    throw e;
  }
}

export function deleteLens(id: number, userId: number) {
  ownedLens(id, userId);
  db.prepare('DELETE FROM lenses WHERE id = ?').run(id); // entries cascade; portfolios keep their own lens text
}

/** Matches a portfolio's free-text lens (e.g. "Creative writing") to a saved lens with the same name. */
export const lensByName = (userId: number, name: string): Lens | undefined => {
  const n = name.trim();
  if (!n) return undefined;
  return db.prepare('SELECT * FROM lenses WHERE user_id = ? AND name = ? COLLATE NOCASE').get(userId, n) as unknown as Lens | undefined;
};
