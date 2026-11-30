import { db } from './db.ts';
import { askStructured, type Ask } from './claude.ts';
import { withVoice } from './voice.ts';
import { flagUnsupportedFacts, flagVoice } from './verify-entry.ts';
import { lensByName } from './lenses.ts';
import { getPortfolio } from './portfolios.ts';
import { docWebs, webContext } from './webs.ts';
import { HttpError } from './http.ts';
import type { EntryFlag, Item } from '../shared/types.ts';

/**
 * Drafts a portfolio's introduction from what is already on it: the selected projects, and the ideas that run through
 * more than one of them. It is a draft for the writer to edit; it is never saved on its own.
 */

const SCHEMA = {
  type: 'object',
  properties: { intro: { type: 'string' }, notes: { type: 'string' } },
  required: ['intro', 'notes'],
  additionalProperties: false,
};

const SYSTEM = `You draft the short introduction at the top of a portfolio, for the writer to edit.

Rules:
1. 60 to 140 words, in the writer's own voice as described below, first person, plain paragraphs.
2. Every fact (a title, a place, a date, a form, a collaborator, an award) must come from the <projects> you are given, including the <writing> excerpts inside them, which are the writer's own words about the project. Never add one from outside, even if you know it to be true of this writer.
3. <ideas> are recurring ideas of the writer's that they have accepted for these projects, each with the number of selected projects it runs through and a few of their own passages. Prefer the ones that run through more than one project. Let them decide what the introduction is about: say what the work keeps returning to, in the writer's way of saying it. Use their wording where it fits, but don't quote at length, and never name the ideas as if they were headings or mention where they come from.
4. Name no more than three of the projects, and only by their titles.
5. Write for the reader described in <lens>. Lead with what that reader wants to see.
6. Never mention applications, submissions, outcomes, or contact details, and never use generic promotional language.
7. notes: one or two plain sentences for the writer: what you couldn't ground, or left out.`;

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

export async function draftIntro(portfolioId: number, userId: number, ask: Ask = askStructured): Promise<{ intro: string; notes: string; flags: EntryFlag[] }> {
  const p = getPortfolio(portfolioId, userId);
  if (p.project_ids.length === 0) throw new HttpError(400, 'Add a project first.');
  const lens = p.lens ? lensByName(userId, p.lens) : undefined;
  const entries = p.doc.sections.flatMap((s) => s.entries);

  // A project with no summary yet is still grounded in a few of the writer's own statements about it.
  const excerpts = (projectId: number) =>
    (db.prepare("SELECT body FROM items WHERE project_id = ? AND item_type IN ('statement','work') AND body <> '' ORDER BY id DESC LIMIT 3").all(projectId) as unknown as { body: string }[])
      .map((i) => `<writing>${i.body.slice(0, 700)}</writing>`).join('\n');
  const projects = entries.map((e) => `<project title="${e.title}" kind="${e.kind}" dates="${e.dates}">${e.subtitle ? `${e.subtitle}\n` : ''}${e.blurb || '(no summary yet)'}\n${excerpts(e.project_id)}</project>`);
  // Every idea accepted for a selected project, with the writer's pinned passages first.
  const count = new Map<string, { name: string; n: number; passages: string[] }>();
  for (const pid of p.project_ids) {
    for (const w of webContext(pid, 3)) {
      const c = count.get(w.name) ?? { name: w.name, n: 0, passages: w.passages };
      c.n++; count.set(w.name, c);
    }
  }
  const shared = [...count.values()].sort((a, b) => b.n - a.n);
  const pinned = new Set(docWebs(userId, p.project_ids).map((w) => w.name));
  const ideas = shared.map((c) => `<idea name="${c.name}" runs="${c.n}"${pinned.has(c.name) ? ' shown="yes"' : ''}>\n${c.passages.map((t) => `<passage>${t}</passage>`).join('\n')}\n</idea>`);

  const prompt = [
    `<lens name="${p.lens || 'General'}">${lens?.audience_notes || '(no specific notes for this lens)'}</lens>`,
    `<projects>\n${projects.join('\n')}\n</projects>`,
    ideas.length ? `<ideas>\n${ideas.join('\n')}\n</ideas>` : '<ideas>(none accepted yet)</ideas>',
    p.intro.trim() ? `<current_intro>${p.intro}</current_intro>\nWrite a fresh version.` : '',
  ].filter(Boolean).join('\n\n');

  const out = await ask(withVoice(SYSTEM), SCHEMA, prompt, (o) => {
    if (typeof o.intro !== 'string' || !o.intro.trim()) throw new Error('Claude did not return an introduction.');
  });
  const intro = String(out.intro).trim();

  // Facts may only come from the projects: their summaries and writing, not from the ideas.
  const bodies = db.prepare(`SELECT body FROM items WHERE project_id IN (${p.project_ids.map(() => '?').join(',')})`).all(...p.project_ids) as unknown as Pick<Item, 'body'>[];
  const pool = [...entries.map((e) => [e.title, e.subtitle, e.kind, e.dates, e.blurb, ...e.milestones.map((m) => `${m.title} ${m.date} ${m.venue?.name ?? ''}`)].join(' ')), ...bodies.map((b) => b.body)].join('\n');
  return { intro, notes: norm(String(out.notes ?? '')), flags: [...flagVoice(intro), ...flagUnsupportedFacts(intro, pool)] };
}
