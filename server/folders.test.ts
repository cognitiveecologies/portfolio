import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'portfolio-folders-'));
const projects = join(root, 'apps');
process.env.PORTFOLIO_DATA = join(root, 'data');
process.env.APPCEPTION_DB = join(root, 'no-appception.db');
process.env.NOTES_INDEX_DB = join(root, 'no-index.db');
process.env.PROJECTS_DIR = projects;

const put = (rel: string, text: string) => { mkdirSync(join(projects, rel, '..'), { recursive: true }); writeFileSync(join(projects, rel), text); };
put('Design-Decisions-Catalog.md', `# Catalog

## Part 3

#### Flashdeck: study cards (3 Mar – 22 Apr)
- **Premise:** "reading the notes again is not the same as remembering them." Claude's own summary line follows.
- Spacing: "Space the reviews out the way the research on forgetting says to."
- A joined quote: "Which cards do I keep missing? … what does a second pass change?"
- Too short: "keeps it calm"
- Claude wrote this bit: no quotes at all.

#### Lantern School (School): a personal school (6 Jan – 30 Mar)
- "Every lesson should open with a question, every single time."

#### Budget Jar: a household ledger (2–9 May). Layout choices only
- "The totals should be easy to read from across the room."

### C. Life systems
#### Longview: a long-horizon timeline (4 Jun – 19 Jul)
- "The timeline should read left to right like a shelf."
`);
put('flashdeck/CLAUDE.md', '# Flashdeck\n\nA retrieval-practice app. Decks sit in domains and answers are short. It runs locally with no API billing.\n');
put('school/README.md', '# Lantern School\n\nA school taught by AI tutors.\n');
put('school/CLAUDE.md', '# Lantern School\n\nThe secret door should not appear here, but it does.\n');   // holds a private phrase
put('budget jar/CLAUDE.md', '# Budget Jar\n\nA household ledger.\n');
put('timeline-longview/CLAUDE.md', '# Longview\n\nA life timeline.\n');
put("errands later/README.md", '# Errand Board\n\nA to-do app with parallel lists.\n');
put('portfolio-sites/README.md', '# sites\n\nOutput.\n');
put('empty folder/notes.txt', 'nothing');
put('portfolio-folders.json', JSON.stringify({ personal: ['budget jar', 'timeline-longview'], aliases: { 'timeline-longview': 'Longview' } }));
writeFileSync(join(root, 'config.json'), JSON.stringify({ privateTerms: ['secret door'] }));
put('.hidden/README.md', '# hidden');

const f = await import('./folders.ts');
const { db } = await import('./db.ts');
const { writeProject, getProjectDetail } = await import('./store.ts');
const { inbox, accept } = await import('./inbox.ts');
const { verifyQuotes } = await import('./verify-entry.ts');
const { hasMaterial, draftBlanks } = await import('./blanks.ts');
const { generateEntry } = await import('./entries.ts');
const { syncNow } = await import('./sync.ts');

const user = db.prepare('SELECT * FROM users LIMIT 1').get() as any;
const items = (pid: number) => db.prepare('SELECT * FROM items WHERE project_id = ? ORDER BY id').all(pid) as any[];

after(() => rmSync(root, { recursive: true, force: true }));

test('the catalog is split by app, and only whole quoted messages of five words or more count as the writer\'s words', () => {
  const apps = f.parseCatalog(readCatalog());
  assert.deepEqual(apps.map((a) => a.names), [['Flashdeck'], ['Lantern School', 'School'], ['Budget Jar'], ['Longview']]);
  assert.deepEqual(f.quotedSpans(apps[0].text), ['reading the notes again is not the same as remembering them.', 'Space the reviews out the way the research on forgetting says to.']);
});
function readCatalog() { return readFileSync(join(projects, 'Design-Decisions-Catalog.md'), 'utf8'); }

test('folders are matched to the catalog by name, README heading or alias; personal ones are marked; empty ones and the output folder are skipped', () => {
  const apps = f.scanFolders();
  assert.deepEqual(apps.map((a) => [a.name, a.folder, a.personal, !!a.catalog]), [
    ['Budget Jar', 'budget jar', true, true],
    ['Errand Board', 'errands later', false, false],
    ['Flashdeck', 'flashdeck', false, true],
    ['Lantern School', 'school', false, true],
    ['Longview', 'timeline-longview', true, true],
  ]);
});

test('personal apps are not proposed, but can be started by hand; the others are proposed once', () => {
  const tech = inbox(user).items.filter((i) => i.kind === 'tech');
  assert.deepEqual(tech.map((t) => t.title), ['Errand Board', 'Flashdeck', 'Lantern School']);
  assert.ok(f.unfedFolders().some((x) => x.folder === 'budget jar' && x.personal));
  assert.match(tech[1].detail, /its CLAUDE\.md, its section of the Design Decisions Catalog, with 2 of your own quoted messages/);
  assert.match(tech[2].detail, /Left out because it holds a phrase you've marked private: CLAUDE\.md/);
});

test('starting a project brings in the README and CLAUDE.md as condensed, the catalog\'s quotes as yours, and leaves the writer\'s own facts blank', () => {
  accept(user.id, 'tech:flashdeck');
  const p = (db.prepare("SELECT * FROM projects WHERE title = 'Flashdeck'").get() as any);
  assert.deepEqual([p.summary, p.subtitle, p.kind, p.status, p.started_at], ['', '', 'software', 'developing', '']);
  const got = items(p.id);
  assert.deepEqual(got.map((i) => [i.source_ref, i.item_type, JSON.parse(i.source_meta).voice]), [
    ['flashdeck|claude', 'document', 'condensed'],
    ['flashdeck|catalog', 'document', 'condensed'],
    ['flashdeck|quotes', 'note', 'quoted'],
  ]);
  assert.equal(got[2].body, 'reading the notes again is not the same as remembering them.\n\nSpace the reviews out the way the research on forgetting says to.');
  assert.match(JSON.parse(got[0].source_meta).written_at, /^20\d\d$/);
  assert.ok(!inbox(user).items.some((i) => i.key === 'tech:flashdeck'));
});

test('a file holding a private phrase is left out whole', () => {
  accept(user.id, 'tech:school');
  const p = db.prepare("SELECT id FROM projects WHERE title = 'Lantern School'").get() as { id: number };
  assert.deepEqual(items(p.id).map((i) => i.source_ref).sort(), ['school|catalog', 'school|quotes', 'school|readme']);
});

test('a folder can feed a project you already have, and a later pull respects edits, updates untouched text and ignores deletions', () => {
  const mine = writeProject(null, user.id, { title: 'Errand Board app', status: 'developing' });
  const card = inbox(user).items.find((i) => i.key === "tech:errands later")!;
  assert.deepEqual(card.tech!.candidates.map((c) => c.title), ['Errand Board app']);
  accept(user.id, card.key, { project_id: mine.id });
  assert.equal(items(mine.id).length, 1);

  const [it] = items(mine.id);
  put("errands later/README.md", '# Errand Board\n\nA to-do app with parallel lists and seasons.\n');
  assert.equal(f.pullFolderProject(mine.id).updated, 1);
  db.prepare('UPDATE items SET body = ? WHERE id = ?').run('My own rewrite.', it.id);
  put("errands later/README.md", '# Errand Board\n\nChanged again.\n');
  assert.deepEqual(f.pullFolderProject(mine.id).conflicts, ['README']);
  assert.equal(items(mine.id)[0].body, 'My own rewrite.');

  db.prepare('DELETE FROM items WHERE id = ?').run(it.id);
  db.prepare('INSERT INTO appception_skipped (project_id, source_ref) VALUES (?,?)').run(mine.id, it.source_ref);
  assert.equal(f.pullFolderProject(mine.id).skipped, 1);
  assert.equal(items(mine.id).length, 0);
});

test('what an assistant wrote about the work can never be quoted as the writer\'s words, but their own quoted messages can', () => {
  const p = db.prepare("SELECT id FROM projects WHERE title = 'Flashdeck'").get() as { id: number };
  const all = items(p.id);
  const readme = all.find((i) => i.source_ref.endsWith('|claude'))!;
  const mineQuote = all.find((i) => i.source_ref.endsWith('|quotes'))!;
  const { quotes, flags } = verifyQuotes([
    { text: 'Decks sit in domains and answers are short.', source_item_id: readme.id, attribution: '' },
    { text: 'reading the notes again is not the same as remembering them.', source_item_id: mineQuote.id, attribution: '' },
  ], all);
  assert.deepEqual(quotes.map((q) => q.source_item_id), [mineQuote.id]);
  assert.match(flags[0].detail, /written by an assistant/);
});

test('a summary is never offered from, or assembled out of, assistant-written text', async () => {
  const lonely = writeProject(null, user.id, { title: 'Docs only', status: 'developing' });
  db.prepare("INSERT INTO items (project_id,item_type,title,body,source,source_ref,source_meta) VALUES (?,?,?,?,?,?,?)")
    .run(lonely.id, 'document', 'README', 'A long README. '.repeat(40), 'folder', 'x|readme', JSON.stringify({ voice: 'condensed' }));
  assert.equal(hasMaterial(items(lonely.id)), false);
  assert.ok(!inbox(user).items.some((i) => i.kind === 'blanks' && i.project_id === lonely.id));
  let prompt = '';
  await draftBlanks(lonely.id, user.id, (async (_s: string, _sc: object, p: string) => { prompt = p; return { summary: [], subtitle: '', kind: '', notes: '' }; }) as any);
  assert.ok(!prompt.includes('A long README'));
});

test('entries are told which items an assistant wrote, and that they are for facts only', async () => {
  const p = db.prepare("SELECT id FROM projects WHERE title = 'Flashdeck'").get() as { id: number };
  const lens = Number(db.prepare("INSERT INTO lenses (user_id, name) VALUES (?, 'Tech')").run(user.id).lastInsertRowid);
  let prompt = '', system = '';
  await generateEntry(p.id, lens, user.id, '', (async (s: string, _sc: object, q: string) => { system = s; prompt = q; return { blurb: 'Flashdeck is an app.', quotes: [], image_ids: [], notes: '' }; }) as any);
  assert.match(prompt, /<item id="\d+" type="document" voice="condensed" title="CLAUDE\.md/);
  assert.match(prompt, /<item id="\d+" type="note" title="In your words/);
  assert.match(system, /Never quote them/);
});

test('sync picks up a changed README on its own', () => {
  syncNow(true);
  const p = db.prepare("SELECT id FROM projects WHERE title = 'Flashdeck'").get() as { id: number };
  put('flashdeck/CLAUDE.md', '# Flashdeck\n\nA retrieval-practice app, now with a metacognitive dashboard.\n');
  const later = new Date(Date.now() + 5000); utimesSync(join(projects, 'flashdeck/CLAUDE.md'), later, later);
  const r = syncNow()!;
  assert.ok(r.changed.some((c) => c.project_id === p.id && c.source === 'folder' && c.updated === 1));
  assert.match(getProjectDetail(p.id, user.id).items.find((i) => i.source_ref.endsWith('|claude'))!.body, /metacognitive dashboard/);
});
