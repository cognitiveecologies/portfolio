import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// A stand-in Appception library with a lineage table, and a Portfolio library that still has an old-style link.
const root = mkdtempSync(join(tmpdir(), 'portfolio-inbox-'));
const fakePath = join(root, 'appception.db');
process.env.PORTFOLIO_DATA = join(root, 'data');
process.env.APPCEPTION_DB = fakePath;
process.env.NOTES_INDEX_DB = join(root, 'no-index.db'); // never the real index
process.env.PROJECTS_DIR = join(root, 'no-projects'); // never the real folders

const fake = new DatabaseSync(fakePath);
fake.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE documents (id INTEGER PRIMARY KEY, kind TEXT, application TEXT, project TEXT, title TEXT,
    type TEXT, audience TEXT, written_at TEXT, outcome TEXT, source_prompt TEXT, body TEXT);
  CREATE TABLE project_links (project TEXT PRIMARY KEY, predecessor TEXT NOT NULL);
  INSERT INTO project_links VALUES ('Tide Tables', 'Salt Marsh');
`);
const put = fake.prepare(
  'INSERT INTO documents (kind,application,project,title,type,audience,written_at,outcome,source_prompt,body) VALUES (?,?,?,?,?,?,?,?,?,?)',
);
const DESCRIPTION = 'Salt Marsh is a series of prints made from what the tide leaves behind. It asks what a record looks like without a writer. '
  + 'Each print follows one object through a season. The series moves between field notes and close looking. It is made for a general viewer.';
const LETTER = 'Dear board, I am applying to your program because it would give me time. Salt Marsh would benefit from your support and your library. Thank you for your consideration of this request.';
put.run('writing', 'Fernhill', 'Salt Marsh', 'Fernhill', 'project description', 'residency', '2024', 'rejected', '', DESCRIPTION);
put.run('writing', 'Fernhill', 'Salt Marsh', 'Fernhill', 'cover letter', 'residency', '2023-05-01', 'rejected', '', LETTER);
put.run('writing', 'Harbour Fund', 'Tide Tables', 'Harbour Fund', 'artist statement', 'fund', '2026', 'unknown', '', 'Tide Tables charts the timing of the water.');

const { db } = await import('./db.ts');
const { addLink, pullProject, itemTypeFor, appceptionStatus } = await import('./appception.ts');
const { syncNow, syncStatus } = await import('./sync.ts');
const { inbox, accept, dismiss, draft, restoreDismissed } = await import('./inbox.ts');
const { draftBlanks } = await import('./blanks.ts');
const { writeProject, getProject, requireUser } = await import('./store.ts');

const user = requireUser((db.prepare('SELECT id FROM users LIMIT 1').get() as { id: number }).id);
const items = (pid: number) => db.prepare('SELECT * FROM items WHERE project_id = ? ORDER BY id').all(pid) as any[];
const wild = writeProject(null, user.id, { title: 'Salt Marsh', status: 'developing' });
const kinds = (k: string) => inbox(user).items.filter((i) => i.kind === k);

after(() => { fake.close(); rmSync(root, { recursive: true, force: true }); });

test('types: your own account of a project is a statement, anything written to a reader stays a document', () => {
  for (const t of ['project description', 'artist statement', 'abstract for conference', 'PhD Proposal', 'bio', 'cold pitch for project']) assert.equal(itemTypeFor(t), 'statement', t);
  for (const t of ['cover letter', 'short answer', 'Personal Statement', 'statement of purpose', 'financial aid statement', '']) assert.equal(itemTypeFor(t), 'document', t);
});

test('an item imported before statements existed is sorted once; a type set by hand afterwards is kept', () => {
  addLink(wild.id, 'Salt Marsh');
  pullProject(wild.id);
  const [desc, letter] = items(wild.id);
  assert.deepEqual([desc.item_type, letter.item_type], ['statement', 'document']);

  // Put it back to how an old import looked: a document with no recorded mapping.
  const legacy = JSON.parse(desc.source_meta); delete legacy.mapped_type;
  db.prepare("UPDATE items SET item_type = 'document', source_meta = ? WHERE id = ?").run(JSON.stringify(legacy), desc.id);
  pullProject(wild.id);
  assert.equal(items(wild.id)[0].item_type, 'statement');

  db.prepare("UPDATE items SET item_type = 'document' WHERE id = ?").run(desc.id); // the person's own choice now
  pullProject(wild.id);
  assert.equal(items(wild.id)[0].item_type, 'document');
  db.prepare("UPDATE items SET item_type = 'statement' WHERE id = ?").run(desc.id);
});

test('an Appception project that feeds nothing is proposed, with its lineage and where it could go', () => {
  assert.equal(appceptionStatus(user.id).projects.find((p) => p.name === 'Tide Tables')!.predecessor, 'Salt Marsh');
  const [p] = kinds('new_project');
  assert.equal(p.title, 'Tide Tables');
  assert.match(p.detail, /Follows “Salt Marsh”/);
  assert.deepEqual(p.appception!.candidates.map((c) => c.project_id), [wild.id]);
});

test('a dismissed proposal stays away until dismissals are restored', () => {
  dismiss(user.id, 'new_project:Tide Tables');
  assert.equal(kinds('new_project').length, 0);
  assert.equal(inbox(user).dismissed, 1);
  assert.equal(restoreDismissed(user.id), 1);
  assert.equal(kinds('new_project').length, 1);
});

test('a start date is proposed from the earliest dated writing, and accepting never overwrites one typed since', () => {
  const [d] = kinds('dates');
  assert.equal(d.started_at, '2023');
  accept(user.id, d.key);
  assert.equal(getProject(wild.id)!.started_at, '2023');
  assert.equal(kinds('dates').length, 0);

  const other = writeProject(null, user.id, { title: 'Dated by hand', status: 'developing', started_at: '2019' });
  accept(user.id, `dates:${other.id}:2024`);
  assert.equal(getProject(other.id)!.started_at, '2019');
});

test('a summary is assembled only from sentences found word for word; invented ones are left out', async () => {
  const [desc, letter] = items(wild.id);
  let seen = '';
  const ask = async (_sys: string, _schema: object, prompt: string) => {
    seen = prompt;
    return {
      summary: [
        { text: 'Salt Marsh is a series of prints made from what the tide leaves behind.', source_item_id: desc.id },
        { text: 'It asks what a record looks like  without a writer.', source_item_id: letter.id }, // wrong item, odd spacing
        { text: 'It has been widely praised by critics everywhere.', source_item_id: desc.id }, // not hers
      ],
      subtitle: 'A series of prints made from what the tide leaves behind', kind: 'opera', notes: 'No form beyond essays is named.',
    };
  };
  const d = await draftBlanks(wild.id, user.id, ask as any);
  assert.equal(d.summary, 'Salt Marsh is a series of prints made from what the tide leaves behind. It asks what a record looks like without a writer.');
  assert.deepEqual(d.parts.map((p) => p.item_id), [desc.id, desc.id]);
  assert.equal(d.dropped, 1);
  assert.equal(d.subtitle, 'A series of prints made from what the tide leaves behind');
  assert.equal(d.kind, '');
  assert.ok(seen.indexOf('type="statement"') < seen.indexOf('type="document"'), 'statements are shown first');
});

test('a draft waits in the inbox, and accepting fills only what is still empty', async () => {
  const key = `blanks:${wild.id}`;
  assert.equal(kinds('blanks')[0].draft, undefined);
  const [desc] = items(wild.id);
  await draft(user.id, key, (async () => ({ summary: [{ text: 'Each print follows one object through a season.', source_item_id: desc.id }], subtitle: '', kind: 'series of prints', notes: '' })) as any);
  const waiting = kinds('blanks')[0];
  assert.equal(waiting.draft!.summary, 'Each print follows one object through a season.');
  assert.equal(waiting.draft!.kind, 'series of prints');

  db.prepare("UPDATE projects SET kind = 'essays' WHERE id = ?").run(wild.id); // typed on the project page meanwhile
  accept(user.id, key, { summary: waiting.draft!.summary, subtitle: '', kind: waiting.draft!.kind });
  const p = getProject(wild.id)!;
  assert.equal(p.summary, 'Each print follows one object through a season.');
  assert.equal(p.kind, 'essays');
  assert.equal(kinds('blanks').length, 0);
});

test('sync runs when the source has changed, reports what arrived, and is quiet otherwise', () => {
  const first = syncNow();
  assert.ok(first, 'first look always syncs');
  assert.equal(syncNow(), null, 'nothing changed since');

  put.run('writing', 'New Fund', 'Salt Marsh', 'New Fund', 'abstract', 'fund', '2026', '', '', 'A new abstract about tides and their slow arithmetic.');
  const r = syncNow()!;
  assert.equal(r.added, 1);
  assert.deepEqual(r.changed, [{ project_id: wild.id, title: 'Salt Marsh', added: 1, updated: 0, source: 'appception' }]);
  assert.equal(syncStatus().last_change!.added, 1);
  assert.equal(items(wild.id).at(-1).item_type, 'statement');

  assert.equal(syncNow(true)!.added, 0); // a forced look that finds nothing keeps the last real change on record
  assert.equal(syncStatus().last_change!.added, 1);
});

test('a draft entry is flagged once newer material exists; a frozen one is not', () => {
  const lens = db.prepare('INSERT INTO lenses (user_id, name) VALUES (?, ?)').run(user.id, 'Test lens');
  db.prepare("INSERT INTO entries (project_id, lens_id, doc_json, updated_at) VALUES (?,?,'{}', '2000-01-01 00:00:00')").run(wild.id, Number(lens.lastInsertRowid));
  const [s] = kinds('stale_entry');
  assert.equal(s.project_id, wild.id);
  assert.match(s.detail, /3 new items since the Test lens entry/);
  db.prepare("UPDATE entries SET status = 'frozen' WHERE project_id = ?").run(wild.id);
  assert.equal(kinds('stale_entry').length, 0);
});

test('links made before feeds existed are carried over when the library opens, and only once', () => {
  const dbPath = join(mkdtempSync(join(root, 'old-')), 'portfolio.db');
  const open = () => {
    const r = spawnSync(process.execPath, ['--import', 'tsx', '-e', "await import('./server/db.ts')"], {
      env: { ...process.env, PORTFOLIO_DB: dbPath }, encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
  };
  open(); // a fresh library
  const old = new DatabaseSync(dbPath);
  old.exec("INSERT INTO projects (user_id, title) VALUES (1, 'Old project')");
  old.exec("INSERT INTO appception_links (project_id, appception_project, last_pulled_at) VALUES (1, 'Salt Marsh', '2026-09-22 10:00:00')");
  old.close();

  open(); // the build with feeds opens it
  const now = new DatabaseSync(dbPath);
  assert.deepEqual({ ...(now.prepare('SELECT project_id, source, container, last_synced_at FROM feeds').get() as object) },
    { project_id: 1, source: 'appception', container: 'Salt Marsh', last_synced_at: '2026-09-22 10:00:00' });
  assert.equal((now.prepare('SELECT COUNT(*) AS n FROM appception_links').get() as { n: number }).n, 0);
  now.exec('DELETE FROM feeds'); // unlinked by the person
  now.close();

  open();
  const after = new DatabaseSync(dbPath);
  assert.equal((after.prepare('SELECT COUNT(*) AS n FROM feeds').get() as { n: number }).n, 0, 'an unlinked feed does not come back');
  after.close();
});
