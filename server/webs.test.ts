import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// A stand-in notes index with small vectors: three axes the projects and webs point along, and one "hub" web near everything.
const root = mkdtempSync(join(tmpdir(), 'portfolio-webs-'));
const indexPath = join(root, 'index.db');
process.env.PORTFOLIO_DATA = join(root, 'data');
process.env.APPCEPTION_DB = join(root, 'no-appception.db');
process.env.NOTES_INDEX_DB = indexPath;
process.env.PROJECTS_DIR = join(root, 'no-projects'); // never the real folders
// The settings file beside the index, with the phrases the writer has marked private.
const BASE_CONFIG = JSON.stringify({ privateTerms: ['secret door', 'hidden key'] });
writeFileSync(join(root, 'config.json'), BASE_CONFIG);

const ax = new DatabaseSync(indexPath);
ax.exec(`
  CREATE TABLE items (id INTEGER PRIMARY KEY, app TEXT, kind TEXT, ref TEXT, voice TEXT, title TEXT, text TEXT, place TEXT, date TEXT, hash TEXT);
  CREATE TABLE containers (id INTEGER PRIMARY KEY, app TEXT, kind TEXT, ref TEXT, name TEXT);
  CREATE TABLE item_container (item_id INTEGER, container_id INTEGER);
  CREATE TABLE vectors (item_id INTEGER PRIMARY KEY, hash TEXT, vec BLOB);
`);
const norm = (v: number[]) => { const n = Math.hypot(...v); return v.map((x) => x / n); };
const AXIS = { river: [1, 0, 0, 0.15], stone: [0, 1, 0, 0.15], sky: [0, 0, 1, 0.15], hub: [1, 1, 1, 1] };
let n = 0;
const addItem = (app: string, kind: string, ref: string, text: string, vec: number[], voice = 'mine', container?: number, date = '2026-10-0' + (1 + (n % 8))) => {
  const id = ++n;
  ax.prepare('INSERT INTO items VALUES (?,?,?,?,?,?,?,?,?,?)').run(id, app, kind, ref, voice, '', text, '', date, 'h' + id);
  ax.prepare('INSERT INTO vectors VALUES (?,?,?)').run(id, 'h' + id, Buffer.from(new Float32Array(norm(vec)).buffer));
  if (container) ax.prepare('INSERT INTO item_container VALUES (?,?)').run(id, container);
};
const web = (id: number, name: string) => ax.prepare("INSERT INTO containers VALUES (?, 'threads', 'web', ?, ?)").run(id, `web:${id}`, name);
web(1, 'Rivers and returning'); web(2, 'What stone remembers'); web(3, 'Open sky'); web(4, 'Everything is connected'); web(5, 'Secret door and hidden key');
for (const [w, key] of [[1, 'river'], [2, 'stone'], [3, 'sky'], [4, 'hub']] as const) {
  addItem('threads', 'thread', `${w}1`, `A thought about ${key}, first.`, AXIS[key], 'mine', w);
  addItem('threads', 'thread', `${w}2`, `A thought about ${key}, second.`, AXIS[key], 'mine', w);
  addItem('threads', 'thread', `${w}3`, `A thought about ${key}, third.`, AXIS[key], 'mine', w);
}
addItem('threads', 'thread', '51', 'The secret door meets the hidden key.', AXIS.river, 'mine', 5);
addItem('threads', 'thread', '52', 'A condensed note.', AXIS.river, 'condensed', 1);
addItem('threads', 'thread', '53', 'A thought about something else.', AXIS.river, 'mine', 5);
addItem('threads', 'thread', '19', 'A thought about river, with the hidden key in it.', AXIS.river, 'mine', 1);
for (const [doc, key] of [[101, 'river'], [102, 'stone'], [103, 'sky']] as const) addItem('appception', 'project description', String(doc), `Writing about ${key}.`, AXIS[key]);

const { db } = await import('./db.ts');
const webs = await import('./webs.ts');
const { writeProject } = await import('./store.ts');
const { inbox, accept } = await import('./inbox.ts');
const { buildDoc } = await import('./build-doc.ts');
const { draftIntro } = await import('./intro.ts');
const { generateEntry } = await import('./entries.ts');
const { createPortfolio } = await import('./portfolios.ts');
const { THEMES } = await import('../themes/index.ts');
const { renderMarkdown } = await import('./markdown.ts');

const user = db.prepare('SELECT * FROM users LIMIT 1').get() as any;
const mk = (title: string, ref: number) => {
  const p = writeProject(null, user.id, { title, status: 'developing', summary: `${title} is a project.` });
  db.prepare("INSERT INTO items (project_id,item_type,title,body,source,source_ref) VALUES (?,?,?,?,?,?)").run(p.id, 'statement', 'A statement', `Writing about ${title}.`, 'appception', String(ref));
  return p;
};
const rivers = mk('River book', 101), stones = mk('Stone book', 102), skies = mk('Sky book', 103);
const byName = (name: string) => webs.listWebs(user.id).find((w) => w.name === name)!;

after(() => { ax.close(); rmSync(root, { recursive: true, force: true }); });

test('webs are copied word for word; a web named for a private phrase starts excluded, and private or condensed passages stay out', () => {
  assert.deepEqual(webs.syncWebs(user.id), { webs: 5, passages: 13 });
  const all = webs.listWebs(user.id);
  assert.equal(byName('Secret door and hidden key').status, 'excluded');
  assert.equal(byName('Rivers and returning').status, 'active');
  const r = byName('Rivers and returning').passages.map((p) => p.text);
  assert.ok(r.includes('A thought about river, first.'));
  assert.ok(!r.includes('A condensed note.'), 'condensed text is not hers');
  assert.ok(!r.some((t) => /hidden key/.test(t)), 'a passage with a private phrase never comes across');
  assert.equal(all.length, 5);
});

test('a resync keeps what you pinned and excluded, and drops what has gone from the source', () => {
  const w = byName('Rivers and returning');
  webs.setPinned(w.passages[0].id, user.id, true);
  webs.setWebStatus(byName('Open sky').id, user.id, 'excluded');
  ax.prepare("DELETE FROM items WHERE ref = '12'").run();
  ax.prepare("DELETE FROM containers WHERE id = 2").run();
  webs.syncWebs(user.id);
  assert.equal(byName('Rivers and returning').passages.filter((p) => p.pinned).length, 1);
  assert.equal(byName('Rivers and returning').passages.length, 2);
  assert.equal(byName('Open sky').status, 'excluded');
  assert.ok(!webs.listWebs(user.id).some((x) => x.name === 'What stone remembers'));
  // put them back for the rest
  ax.prepare("INSERT INTO containers VALUES (2, 'threads', 'web', 'web:2', 'What stone remembers')").run();
  addItem('threads', 'thread', '12', 'A thought about river, second.', AXIS.river, 'mine', 1);
  for (const k of ['21', '22', '23']) addItem('threads', 'thread', 'again' + k, `A thought about stone, ${k}.`, AXIS.stone, 'mine', 2);
  webs.setWebStatus(byName('Open sky').id, user.id, 'active');
  webs.syncWebs(user.id);
});

test('a web is suggested where it sits closer than usual, and a web near everything is not', () => {
  assert.ok(webs.refreshSuggestions(user.id) > 0);
  const top = (pid: number) => webs.pendingSuggestions(user.id).filter((s) => s.project_id === pid).map((s) => s.web);
  assert.equal(top(rivers.id)[0], 'Rivers and returning');
  assert.equal(top(stones.id)[0], 'What stone remembers');
  assert.equal(top(skies.id)[0], 'Open sky');
  assert.ok(!webs.pendingSuggestions(user.id).some((s) => s.web === 'Everything is connected'), 'the hub web never heads a list');
  assert.ok(!webs.pendingSuggestions(user.id).some((s) => s.web === 'Secret door and hidden key'), 'an excluded web is never suggested');
});

test('accepting a suggestion links the web, and it stops being offered', () => {
  const [s] = inbox(user).items.filter((i) => i.kind === 'web' && i.project_id === rivers.id);
  assert.equal(s.web!.name, 'Rivers and returning');
  accept(user.id, s.key);
  assert.deepEqual(byName('Rivers and returning').projects.map((p) => p.title), ['River book']);
  assert.equal(inbox(user).items.filter((i) => i.key === s.key).length, 0);
});

test('a web reaches a portfolio only with a pinned passage, and shows only pinned words', () => {
  webs.linkWeb(stones.id, byName('What stone remembers').id, user.id);
  assert.deepEqual(webs.docWebs(user.id, [rivers.id, stones.id]).map((w) => w.name), ['Rivers and returning']); // stone has none pinned
  const doc = buildDoc(user.id, 'Owner', { title: 'T', lens: '', intro: '', projectIds: [rivers.id, stones.id] });
  assert.deepEqual(doc.webs![0].quotes.map((q) => q.text), ['A thought about river, first.']);
  assert.deepEqual(doc.webs![0].projects.map((p) => p.title), ['River book']);
  assert.equal(buildDoc(user.id, 'Owner', { title: 'T', lens: '', intro: '', projectIds: [skies.id] }).webs, undefined);
});

test('every theme and the markdown show recurring ideas, escaped, and none when there are none', () => {
  const HOSTILE = `<script>alert(1)</script> & "x"`;
  const base = { ...buildDoc(user.id, 'Owner', { title: 'T', lens: '', intro: '', projectIds: [rivers.id] }), webs: undefined };
  const doc = { ...base, webs: [{ web_id: 1, name: HOSTILE, projects: [{ project_id: 1, title: HOSTILE }], quotes: [{ passage_id: 1, text: HOSTILE }, { passage_id: 2, text: 'Second pinned line.' }] }] };
  const ctx = { fileUrl: () => null };
  for (const [slug, theme] of THEMES) {
    const html = theme.render(doc, ctx);
    assert.ok(html.includes('Recurring ideas') && html.includes('Second pinned line.'), slug);
    assert.ok(!html.includes('<script>alert'), `${slug} escapes`);
    assert.ok(!theme.render(base, ctx).includes('Recurring ideas'), `${slug} shows nothing without webs`);
  }
  const md = renderMarkdown(doc, ctx);
  assert.ok(md.includes('## Recurring ideas') && md.includes('> Second pinned line.'));
});

test('entries are framed around accepted webs: pinned words first, and the prompt says not to quote or name them', async () => {
  const lens = Number(db.prepare("INSERT INTO lenses (user_id, name) VALUES (?, 'Creative writing')").run(user.id).lastInsertRowid);
  let prompt = '', system = '';
  const ask = async (sys: string, _s: object, p: string) => { system = sys; prompt = p; return { blurb: 'River book is a project.', quotes: [], image_ids: [], notes: '' }; };
  await generateEntry(rivers.id, lens, user.id, '', ask as any);
  assert.match(prompt, /<web name="Rivers and returning">/);
  assert.ok(prompt.indexOf('A thought about river, first.') < prompt.indexOf('<passage>A thought about river, second.'), 'pinned first');
  assert.match(system, /never quote them, and never name them/);
  await generateEntry(skies.id, lens, user.id, '', ask as any);
  assert.ok(!prompt.includes('<webs>'), 'no webs accepted, no block');
});

test('an introduction is drafted from the projects and the ideas running through them, with its facts checked against the projects', async () => {
  webs.linkWeb(stones.id, byName('Rivers and returning').id, user.id);
  const p = createPortfolio(user, { title: 'Work', lens: 'Creative writing', intro: '', project_ids: [rivers.id, stones.id] });
  let prompt = '';
  const out = await draftIntro(p.id, user.id, (async (_s: string, _sc: object, q: string) => {
    prompt = q;
    return { intro: 'My work keeps returning to rivers. River book began in 1987 at the Lamplight Review.', notes: 'Nothing else was grounded.' };
  }) as any);
  assert.match(prompt, /<idea name="Rivers and returning" runs="2" shown="yes">/);
  assert.match(prompt, /<project title="River book"/);
  assert.ok(out.flags.some((f) => f.text === '1987') && out.flags.some((f) => /Lamplight Review/.test(f.text)), 'invented facts are flagged, not hidden');
  assert.equal((db.prepare('SELECT intro FROM portfolios WHERE id = ?').get(p.id) as { intro: string }).intro, '', 'a draft is never saved on its own');
});

