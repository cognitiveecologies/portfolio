import { db } from './db.ts';
import { HttpError } from './http.ts';
import { buildDoc } from './build-doc.ts';
import { DEFAULT_THEME, THEMES } from '../themes/index.ts';
import type { DocEntry, PortfolioDoc } from '../shared/portfolio-doc.ts';
import type { Portfolio, User } from '../shared/types.ts';

interface Row extends Omit<Portfolio, 'project_ids'> { project_ids: string; doc_json: string }

const parse = (r: Row): Portfolio & { doc: PortfolioDoc } => ({
  id: r.id, user_id: r.user_id, title: r.title, lens: r.lens, intro: r.intro, theme: r.theme,
  project_ids: JSON.parse(r.project_ids) as number[], created_at: r.created_at, updated_at: r.updated_at,
  doc: JSON.parse(r.doc_json) as PortfolioDoc,
});

export function listPortfolios(userId: number) {
  return (db.prepare('SELECT * FROM portfolios WHERE user_id = ? ORDER BY updated_at DESC, id DESC').all(userId) as unknown as Row[])
    .map(parse)
    .map(({ doc, ...p }) => ({ ...p, entry_count: doc.sections.reduce((n, s) => n + s.entries.length, 0) }));
}

export function getPortfolio(id: number, userId: number) {
  const row = db.prepare('SELECT * FROM portfolios WHERE id = ? AND user_id = ?').get(id, userId) as unknown as Row | undefined;
  if (!row) throw new HttpError(404, 'No such portfolio.');
  return parse(row);
}

interface Input { title?: unknown; lens?: unknown; intro?: unknown; theme?: unknown; project_ids?: unknown }

function clean(b: Input, userId: number, fallback?: Portfolio) {
  const title = String(b.title ?? fallback?.title ?? '').trim();
  if (!title) throw new HttpError(400, 'A portfolio needs a title.');
  const theme = String(b.theme ?? fallback?.theme ?? DEFAULT_THEME);
  // Projects deleted since the portfolio was made just drop out, rather than making it impossible to refresh.
  const stillThere = (id: number) => db.prepare('SELECT 1 FROM projects WHERE id = ? AND user_id = ?').get(id, userId) != null;
  const ids = Array.isArray(b.project_ids) ? b.project_ids.map(Number) : (fallback?.project_ids ?? []).filter(stillThere);
  if (ids.some((n) => !Number.isInteger(n) || n <= 0) || new Set(ids).size !== ids.length) {
    throw new HttpError(400, 'Projects must be listed once each.');
  }
  return {
    title,
    lens: String(b.lens ?? fallback?.lens ?? '').trim(),
    intro: String(b.intro ?? fallback?.intro ?? '').trim(),
    theme: THEMES.has(theme) ? theme : DEFAULT_THEME,
    projectIds: ids,
  };
}

export function createPortfolio(user: User, b: Input) {
  const c = clean(b, user.id);
  const doc = buildDoc(user.id, user.name, c); // throws if a project isn't in this library
  const r = db
    .prepare('INSERT INTO portfolios (user_id,title,lens,intro,theme,project_ids,doc_json) VALUES (?,?,?,?,?,?,?)')
    .run(user.id, c.title, c.lens, c.intro, c.theme, JSON.stringify(c.projectIds), JSON.stringify(doc));
  return getPortfolio(Number(r.lastInsertRowid), user.id);
}

/**
 * Saves the given fields. What gets rebuilt from the library depends on what changed, so nothing already
 * written is lost by accident:
 *  - an empty body is "refresh from the library" and rebuilds every entry;
 *  - a new project list keeps the entries it already has and builds only the new ones;
 *  - a theme, title, angle or introduction change touches no entry at all.
 */
export function updatePortfolio(id: number, user: User, b: Input) {
  const existing = getPortfolio(id, user.id);
  const c = clean(b, user.id, existing);
  const refresh = Object.keys(b).length === 0;
  const keep = new Map<number, DocEntry>();
  if (!refresh) for (const e of existing.doc.sections.flatMap((s) => s.entries)) keep.set(e.project_id, e);
  const doc = buildDoc(user.id, user.name, c, keep);
  doc.generated_at = refresh || Array.isArray(b.project_ids) ? doc.generated_at : existing.doc.generated_at;
  db.prepare(
    "UPDATE portfolios SET title=?,lens=?,intro=?,theme=?,project_ids=?,doc_json=?,updated_at=datetime('now') WHERE id=?",
  ).run(c.title, c.lens, c.intro, c.theme, JSON.stringify(c.projectIds), JSON.stringify(doc), id);
  return getPortfolio(id, user.id);
}

export function deletePortfolio(id: number, userId: number) {
  getPortfolio(id, userId);
  db.prepare('DELETE FROM portfolios WHERE id = ?').run(id);
}
