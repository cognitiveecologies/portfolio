import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// A stand-in Appception library, in WAL mode with the log left un-checkpointed like the real one.
const root = mkdtempSync(join(tmpdir(), 'portfolio-test-'));
const fakePath = join(root, 'appception.db');
process.env.PORTFOLIO_DATA = join(root, 'data');
process.env.APPCEPTION_DB = fakePath;

const fake = new DatabaseSync(fakePath);
fake.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA wal_autocheckpoint = 0;
  CREATE TABLE documents (id INTEGER PRIMARY KEY, kind TEXT, application TEXT, project TEXT, title TEXT,
    type TEXT, audience TEXT, written_at TEXT, outcome TEXT, source_prompt TEXT, body TEXT);
`);
const put = fake.prepare(
  'INSERT INTO documents (kind,application,project,title,type,audience,written_at,outcome,source_prompt,body) VALUES (?,?,?,?,?,?,?,?,?,?)',
);
put.run('writing', 'Larchwood Residency', 'Windward Quay & The Upper Lock', 'Larchwood Residency', 'Cover Letter', 'residency', '2024', 'waitlisted', '', 'Dear board, the old lock still holds.');
put.run('writing', 'Fernhill', 'Salt Marsh', 'Fernhill', 'statement', 'residency', '2024', 'rejected', '', 'The shore keeps its own hours.');
put.run('writing', 'Gannet Point', '', 'Gannet Point', 'cover letter', 'residency', '2024', 'accepted', '', 'No project on this one.');
put.run('cv', '', 'Salt Marsh', 'My CV', '', '', '', '', '', 'A CV, which is not project writing.');

const fingerprint = () =>
  [fakePath, `${fakePath}-wal`].filter(existsSync).map((f) => createHash('sha256').update(readFileSync(f)).digest('hex')).join('|');

const { db } = await import('./db.ts');
const { appceptionStatus, addLink, pullProject, restoreSkipped, itemTitle } = await import('./appception.ts');
const { writeProject } = await import('./store.ts');

const userId = (db.prepare('SELECT id FROM users LIMIT 1').get() as { id: number }).id;
const items = (pid: number) =>
  db.prepare('SELECT * FROM items WHERE project_id = ? ORDER BY id').all(pid) as any[];
const mkProject = (title: string) => writeProject(null, userId, { title, status: 'developing' });

after(() => { fake.close(); rmSync(root, { recursive: true, force: true }); });

test('status lists writing by project, puts writing with no project last, ignores CVs', () => {
  const s = appceptionStatus(userId);
  assert.equal(s.available, true);
  assert.deepEqual(s.projects.map((p) => [p.name, p.doc_count]), [
    ['Salt Marsh', 1],
    ['Windward Quay & The Upper Lock', 1],
    ['(no project)', 1],
  ]);
});

test('writing with no project can be linked and pulled like any other', () => {
  const p = mkProject('General');
  addLink(p.id, '(no project)');
  assert.equal(pullProject(p.id).added, 1);
  assert.equal(items(p.id)[0].body, 'No project on this one.');
  assert.deepEqual(appceptionStatus(userId).projects.find((x) => x.name === '(no project)')!.suggestions, []);
});

test('suggests both halves of a compound name, and only for projects that match', () => {
  const a = mkProject('The Upper Lock');
  const b = mkProject('Windward Quay');
  mkProject('Unrelated');
  const p = appceptionStatus(userId).projects.find((x) => x.name.startsWith('Windward'))!;
  assert.deepEqual(p.suggestions.map((x) => x.project_id).sort(), [a.id, b.id].sort());
});

test('linking to a name Appception does not have is refused', () => {
  const p = mkProject('Ghost');
  assert.throws(() => addLink(p.id, 'No Such Project'), /no project called/);
});

test('pulling imports once, then is a no-op', () => {
  const p = mkProject('Salt Marsh');
  addLink(p.id, 'Salt Marsh');
  assert.deepEqual(pullProject(p.id), { added: 1, updated: 0, unchanged: 0, conflicts: [], skipped: 0 });
  assert.deepEqual(pullProject(p.id), { added: 0, updated: 0, unchanged: 1, conflicts: [], skipped: 0 });
  const [it] = items(p.id);
  assert.equal(it.title, 'Fernhill — Statement');
  assert.equal(it.source, 'appception');
  assert.equal(it.body, 'The shore keeps its own hours.');
  assert.equal(JSON.parse(it.source_meta).outcome, 'rejected');
});

test('one Appception name can feed two Portfolio projects', () => {
  const a = mkProject('Old Town A');
  const b = mkProject('Old Town B');
  for (const p of [a, b]) addLink(p.id, 'Windward Quay & The Upper Lock');
  assert.equal(pullProject(a.id).added, 1);
  assert.equal(pullProject(b.id).added, 1);
});

test('a change in Appception updates an untouched item', () => {
  const p = mkProject('Update me');
  addLink(p.id, 'Salt Marsh');
  pullProject(p.id);
  fake.prepare("UPDATE documents SET body = 'The shore keeps its own hours, and waits.' WHERE project = 'Salt Marsh'").run();
  assert.equal(pullProject(p.id).updated, 1);
  assert.equal(items(p.id)[0].body, 'The shore keeps its own hours, and waits.');
});

test('a local edit survives a pull, and a change in both places is reported, not overwritten', () => {
  const p = mkProject('Edit me');
  addLink(p.id, 'Salt Marsh');
  pullProject(p.id);
  const id = items(p.id)[0].id;
  db.prepare('UPDATE items SET body = ? WHERE id = ?').run('My own rewrite.', id);

  assert.equal(pullProject(p.id).unchanged, 1); // source unchanged since last pull here: leave the edit alone

  fake.prepare("UPDATE documents SET body = 'Changed upstream again.' WHERE project = 'Salt Marsh'").run();
  const r = pullProject(p.id);
  assert.equal(r.updated, 0);
  assert.equal(r.conflicts.length, 1);
  assert.equal(items(p.id)[0].body, 'My own rewrite.');
});

test('a deleted import stays deleted until restored', () => {
  const p = mkProject('Delete me');
  addLink(p.id, 'Salt Marsh');
  pullProject(p.id);
  const it = items(p.id)[0];
  db.prepare('DELETE FROM items WHERE id = ?').run(it.id);
  db.prepare('INSERT INTO appception_skipped (project_id, source_ref) VALUES (?,?)').run(p.id, it.source_ref);

  assert.deepEqual(pullProject(p.id), { added: 0, updated: 0, unchanged: 0, conflicts: [], skipped: 1 });
  assert.equal(items(p.id).length, 0);
  assert.equal(restoreSkipped(p.id), 1);
  assert.equal(pullProject(p.id).added, 1);
});

test('unlinked projects and projects with no links pull nothing', () => {
  const p = mkProject('No links');
  assert.equal(pullProject(p.id).added, 0);
});

test('itemTitle appends the type only when the title does not already say it', () => {
  assert.equal(itemTitle({ title: 'Fernhill', application: '', type: 'cover letter' }), 'Fernhill — Cover letter');
  assert.equal(itemTitle({ title: 'Fernhill Cover Letter', application: '', type: 'cover letter' }), 'Fernhill Cover Letter');
  assert.equal(itemTitle({ title: '', application: '', type: '' }), 'Untitled');
});

test("reading and pulling leave Appception's files byte-for-byte unchanged", () => {
  fake.exec('PRAGMA wal_checkpoint(PASSIVE)'); // the edits above were the test's own; settle them first
  const settled = fingerprint();
  appceptionStatus(userId);
  const p = mkProject('Read only');
  addLink(p.id, 'Salt Marsh');
  pullProject(p.id);
  assert.equal(fingerprint(), settled);
});
