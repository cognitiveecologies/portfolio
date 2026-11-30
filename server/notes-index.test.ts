import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// A stand-in for the notes index, shaped like the real one, with a settings file beside it.
const root = mkdtempSync(join(tmpdir(), 'portfolio-index-'));
const indexPath = join(root, 'index.db');
process.env.PORTFOLIO_DATA = join(root, 'data');
process.env.APPCEPTION_DB = join(root, 'no-appception.db');
process.env.NOTES_INDEX_DB = indexPath;
process.env.PROJECTS_DIR = join(root, 'no-projects'); // never the real folders
process.env.NOTES_INDEX_APPS = 'ideas=Ideas,scraps=Scraps,threads=Threads'; // the journal app is left out
// The settings file beside the index, with the phrases the writer has marked private.
const BASE_CONFIG = JSON.stringify({ privateTerms: ['secret door', 'hidden key'] });
writeFileSync(join(root, 'config.json'), BASE_CONFIG);

const ax = new DatabaseSync(indexPath);
ax.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE items (id INTEGER PRIMARY KEY, app TEXT, kind TEXT, ref TEXT, voice TEXT, title TEXT, text TEXT, place TEXT, date TEXT);
  CREATE TABLE containers (id INTEGER PRIMARY KEY, app TEXT, kind TEXT, ref TEXT, name TEXT);
  CREATE TABLE item_container (item_id INTEGER, container_id INTEGER);
  INSERT INTO containers VALUES (1,'ideas','board','board:1','lantern book'),(2,'scraps','notebook','notebook:2','Creative Writing'),(3,'journal','section','section:9','lantern book'),(4,'threads','web','web:5','Secret door and hidden key');
`);
let n = 0;
const add = (app: string, kind: string, ref: string, voice: string, title: string, text: string, container: number, date = '2026-10-01') => {
  const id = ++n;
  ax.prepare('INSERT INTO items VALUES (?,?,?,?,?,?,?,?,?)').run(id, app, kind, ref, voice, title, text, '', date);
  ax.prepare('INSERT INTO item_container VALUES (?,?)').run(id, container);
};
add('ideas', 'idea', '10', 'mine', '', 'The wanderers carry stories instead of names.', 1, '2026-09-01');
add('ideas', 'idea', '11', 'mine', '', 'A chapter told by the river.', 1, '2026-10-02');
add('ideas', 'idea', '12', 'condensed', '', 'A summary Claude wrote.', 1);
add('scraps', 'scrap', '20', 'mine', '', 'The wanderers carry stories instead of names.', 2); // the same words, in another app
add('scraps', 'scrap', '21', 'mine', '', 'A scrap about something else.', 2);
add('journal', 'note', '30', 'mine', '', 'The journal is not a source.', 3);
add('threads', 'thread', '40', 'mine', '', 'The secret door drifts toward the hidden key.', 4);
add('threads', 'thread', '41', 'mine', '', 'Listening is a kind of making.', 4);

const fingerprint = () =>
  [indexPath, `${indexPath}-wal`].filter(existsSync).map((f) => createHash('sha256').update(readFileSync(f)).digest('hex')).join('|');

const { db } = await import('./db.ts');
const nx = await import('./notes-index.ts');
const { writeProject } = await import('./store.ts');
const { inbox, accept } = await import('./inbox.ts');
const { syncNow } = await import('./sync.ts');
const { withinBudget } = await import('./entries.ts');

const user = db.prepare('SELECT * FROM users LIMIT 1').get() as { id: number; is_default: number };
const mk = (title: string) => writeProject(null, user.id, { title, status: 'developing' });
const items = (pid: number) => db.prepare('SELECT * FROM items WHERE project_id = ? ORDER BY id').all(pid) as any[];

after(() => { ax.close(); rmSync(root, { recursive: true, force: true }); });

test("only the apps that hold the writer's own account of a project can feed one", () => {
  const apps = nx.listContainers().map((c) => c.app);
  assert.ok(apps.includes('ideas') && apps.includes('scraps') && apps.includes('threads'));
  assert.ok(!apps.includes('journal'));
  assert.throws(() => nx.addIndexFeed(mk('x').id, 'journal:section:9'), /can't feed/);
  assert.throws(() => nx.addIndexFeed(mk('y').id, 'ideas:board:999'), /nothing under that name/);
  // counts are of the writer's own words only: the condensed idea is not counted
  assert.equal(nx.listContainers().find((c) => c.app === 'ideas')!.count, 2);
});

test("pulling brings in the writer's own passages as notes, once, and leaves out condensed text and repeats", () => {
  const p = mk('lantern book');
  nx.addIndexFeed(p.id, 'ideas:board:1');
  nx.addIndexFeed(p.id, 'scraps:notebook:2');
  assert.deepEqual(nx.pullIndexProject(p.id), { added: 3, updated: 0, unchanged: 1, conflicts: [], skipped: 0 });
  const got = items(p.id);
  assert.deepEqual(got.map((i) => i.body), ['The wanderers carry stories instead of names.', 'A chapter told by the river.', 'A scrap about something else.']);
  assert.ok(got.every((i) => i.item_type === 'note' && i.source === 'index'));
  assert.deepEqual(nx.pullIndexProject(p.id), { added: 0, updated: 0, unchanged: 4, conflicts: [], skipped: 0 });
});

test('passages the writer has marked private never come across', () => {
  const p = mk('Doors and keys');
  nx.addIndexFeed(p.id, 'threads:web:5');
  nx.pullIndexProject(p.id);
  assert.deepEqual(items(p.id).map((i) => i.body), ['Listening is a kind of making.']);
  writeFileSync(join(root, 'config.json'), JSON.stringify({ privateTerms: ['listening'] }));
  const q = mk('Doors and keys 2');
  nx.addIndexFeed(q.id, 'threads:web:5');
  nx.pullIndexProject(q.id);
  assert.deepEqual(items(q.id).map((i) => i.body), ['The secret door drifts toward the hidden key.']);
  writeFileSync(join(root, 'config.json'), BASE_CONFIG);
});

test('an edit survives, a change in both places is reported, a deletion stays deleted', () => {
  const p = mk('Edits');
  nx.addIndexFeed(p.id, 'ideas:board:1');
  nx.pullIndexProject(p.id);
  const [a, b] = items(p.id);
  db.prepare('UPDATE items SET body = ? WHERE id = ?').run('My own rewrite.', a.id);
  db.prepare('DELETE FROM items WHERE id = ?').run(b.id);
  db.prepare('INSERT INTO appception_skipped (project_id, source_ref) VALUES (?,?)').run(p.id, b.source_ref);

  ax.prepare("UPDATE items SET text = 'Changed in the ideas app.' WHERE ref = '10'").run();
  const r = nx.pullIndexProject(p.id);
  assert.equal(r.conflicts.length, 1);
  assert.equal(r.skipped, 1);
  assert.equal(items(p.id)[0].body, 'My own rewrite.');

  ax.prepare("UPDATE items SET text = 'The wanderers carry stories instead of names.' WHERE ref = '10'").run();
});

test('a collection named like a project is proposed, and accepting feeds and pulls it', () => {
  const p = mk('Creative Writing');
  const found = inbox(user as any).items.filter((i) => i.kind === 'feed' && i.project_id === p.id);
  assert.deepEqual(found.map((i) => i.feed!.name), ['Creative Writing']);
  accept(user.id, found[0].key);
  assert.equal(items(p.id).length, 2);
  assert.equal(inbox(user as any).items.filter((i) => i.kind === 'feed' && i.project_id === p.id).length, 0);
});

test('sync picks up a new passage in the notes index and says which project it went to', () => {
  const p = mk('Synced');
  nx.addIndexFeed(p.id, 'ideas:board:1');
  syncNow(true);
  assert.equal(syncNow(), null, 'nothing changed since');
  add('ideas', 'idea', '13', 'mine', '', 'A new idea about weather.', 1);
  const r = syncNow()!;
  assert.ok(r.changed.some((c) => c.project_id === p.id && c.source === 'index' && c.added === 1));
});

test("reading and pulling leave the notes index's files byte-for-byte unchanged", () => {
  ax.exec('PRAGMA wal_checkpoint(PASSIVE)');
  const settled = fingerprint();
  nx.listContainers();
  const p = mk('Read only');
  nx.addIndexFeed(p.id, 'ideas:board:1');
  nx.pullIndexProject(p.id);
  assert.equal(fingerprint(), settled);
});

test("a prompt for a project with hundreds of notes keeps the writer's statements and trims the notes", () => {
  const big = 'x'.repeat(5000);
  const mkItem = (id: number, item_type: string, source: string) => ({ id, item_type, source, body: big, source_meta: '' }) as any;
  const kept = withinBudget([mkItem(1, 'statement', 'appception'), ...Array.from({ length: 60 }, (_, i) => mkItem(10 + i, 'note', 'index'))], 50_000);
  assert.ok(kept.some((i) => i.id === 1));
  assert.ok(kept.length < 20 && kept.length > 5);
});
