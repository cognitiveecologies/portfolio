import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'portfolio-milestones-'));
process.env.PORTFOLIO_DATA = join(root, 'data');
process.env.APPCEPTION_DB = join(root, 'no-appception.db');
process.env.NOTES_INDEX_DB = join(root, 'no-index.db');
process.env.PROJECTS_DIR = join(root, 'no-projects'); // never the real folders

const { db } = await import('./db.ts');
const { writeProject, writeVenue, getProjectDetail } = await import('./store.ts');
const { inbox, accept, readCvFor } = await import('./inbox.ts');
const { verifyCandidates } = await import('./milestones.ts');

const user = db.prepare('SELECT * FROM users LIMIT 1').get() as any;
const proj = writeProject(null, user.id, { title: 'Weather Report', status: 'developing' });
const other = writeProject(null, user.id, { title: 'Salt Marsh', status: 'developing' });

let n = 0;
const app = (project: number, application: string, outcome: string, type = 'project description', written_at = '2025') =>
  db.prepare("INSERT INTO items (project_id,item_type,title,body,source,source_ref,source_meta) VALUES (?,?,?,?,?,?,?)")
    .run(project, 'document', application, `Text ${++n}`, 'appception', String(n), JSON.stringify({ application, type, outcome, written_at, source_hash: 'x' }));
app(proj.id, 'Ridgeline', 'accepted');
app(proj.id, 'Ridgeline', 'accepted', 'short answer');                      // same application: one proposal
app(proj.id, 'Fernhill Garden Trust', 'rejected');
app(proj.id, 'Stonecrop House', 'waitlisted');
app(proj.id, 'Meadowlark', 'unknown');
app(proj.id, 'Open call', '');
app(other.id, 'Northern Coasts Humanities Conference', 'accepted', 'abstract for conference', '2024');
app(other.id, '', 'accepted');                                              // no application name: nothing to call it

const CV = `Sam Example

Selected publications and talks
"The Flooded Orchard", The Lamplight Review, Issue 52, 2025
Paper, Northern Coasts Humanities Conference, 2024
Ridgeline Arts Center Residency, 2024
Teaching: Tutor in English, Example College, 2023
${'Further detail about the work. '.repeat(10)}`;
db.prepare("INSERT INTO files (user_id, scope, original_name, stored_path, label, extracted_text) VALUES (?, 'portfolio', 'cv.pdf', 'cv.pdf', 'cv', ?)").run(user.id, CV);

const items = () => inbox(user).items;
const general = writeProject(null, user.id, { title: 'General application writing', status: 'developing' });
db.prepare("INSERT INTO feeds (project_id, source, container) VALUES (?, 'appception', '(no project)')").run(general.id);
app(general.id, 'Brightwater Poetry Festival', 'accepted');
const milestones = (pid: number) => getProjectDetail(pid, user.id).milestones;

after(() => rmSync(root, { recursive: true, force: true }));

test('only accepted applications are proposed, once each, and the rest are never mentioned', () => {
  const ms = items().filter((i) => i.kind === 'milestone');
  assert.deepEqual(ms.map((m) => [m.title, m.milestone!.venue, m.milestone!.type]).sort(), [
    ['Not tied to a project yet', 'Brightwater Poetry Festival', 'awarded'],
    ['Salt Marsh', 'Northern Coasts Humanities Conference', 'talk'],
    ['Weather Report', 'Ridgeline', 'awarded'],
  ]);
  const text = JSON.stringify(inbox(user));
  for (const never of ['Fernhill', 'Stonecrop House', 'Meadowlark', 'Open call']) assert.ok(!text.includes(never), `${never} is not surfaced`);
  assert.ok(ms.every((m) => m.milestone!.date === ''), 'the year it was written is not the year it happened');
  assert.ok(ms.every((m) => !/accepted|rejected|waitlisted/.test(JSON.stringify(m.milestone))), 'no outcome words in what would be saved');
});

test("what the writer's general writing earned is offered untied, and the person picks the project", () => {
  const [g] = items().filter((i) => i.milestone?.venue === 'Brightwater Poetry Festival');
  assert.equal(g.project_id, null);
  assert.equal(g.milestone!.needs_project, true);
  assert.throws(() => accept(user.id, g.key, { type: 'talk', venue: 'Brightwater Poetry Festival' }), /which project/);
  accept(user.id, g.key, { type: 'talk', venue: 'Brightwater Poetry Festival', project_id: other.id });
  assert.deepEqual(milestones(other.id).map((m) => m.type), ['talk']);
  assert.ok(!items().some((i) => i.key === g.key));
  db.prepare('DELETE FROM milestones WHERE project_id = ?').run(other.id);
});

test('accepting saves exactly what the person typed, makes the venue once, and stops the proposal', () => {
  const [p] = items().filter((i) => i.kind === 'milestone' && i.title === 'Weather Report');
  accept(user.id, p.key, { type: 'awarded', venue: 'Ridgeline Arts Center', title: 'Residency', date: '2024', note: '' });
  const [m] = milestones(proj.id);
  assert.deepEqual([m.type, m.title, m.date], ['awarded', 'Residency', '2024']);
  assert.equal((db.prepare('SELECT name FROM venues WHERE id = ?').get(m.venue_id) as { name: string }).name, 'Ridgeline Arts Center');
  assert.ok(!items().some((i) => i.key === p.key));

  const venues = () => (db.prepare('SELECT COUNT(*) AS n FROM venues').get() as { n: number }).n;
  const before = venues();
  const again = writeProject(null, user.id, { title: 'Another', status: 'developing' });
  accept(user.id, `milestone:${again.id}:x`, { type: 'talk', venue: ' ridgeline  arts center ', date: '2025' });
  assert.equal(venues(), before, 'an existing venue is reused, not duplicated');
  assert.throws(() => accept(user.id, `milestone:${again.id}:y`, { type: 'nonsense', venue: 'X' }), /what kind/);
  assert.throws(() => accept(user.id, `milestone:${again.id}:y`, { type: 'talk' }), /venue or a title/);
});

test('a CV line is kept only if it is the CV\'s own, with its venue, title and year inside it', () => {
  const projects = [{ id: 1, title: 'Weather Report' }];
  const { kept, dropped } = verifyCandidates(CV, [
    { evidence: '"The Flooded Orchard", The Lamplight Review, Issue 52, 2025', type: 'published', venue: 'The Lamplight Review', title: 'The Flooded Orchard', date: '2025', project_title: 'Weather Report' },
    { evidence: 'Paper, Northern Coasts Humanities Conference, 2024', type: 'talk', venue: 'The Coasts Conference', title: '', date: '2099', project_title: 'Unknown project' },
    { evidence: 'Won the Booker Prize, 2025', type: 'awarded', venue: 'Booker', title: '', date: '2025', project_title: '' }, // not in the CV
    { evidence: 'Ridgeline Arts Center Residency, 2024', type: 'residency', venue: 'Ridgeline Arts Center', title: '', date: '2024', project_title: '' }, // not a milestone type
    { evidence: 'Teaching: Tutor in English, Example College, 2023', type: 'talk', venue: '', title: '', date: '2023', project_title: '' }, // names nothing
  ], projects);
  assert.equal(dropped, 4);
  assert.deepEqual(kept.map((k) => [k.venue, k.title, k.date, k.project_id]), [['The Lamplight Review', 'The Flooded Orchard', '2025', 1]]);
});

test('a CV is read only when asked; its checked lines become proposals the person completes', async () => {
  const [cv] = items().filter((i) => i.kind === 'cv');
  assert.match(cv.detail, /Not read yet/);
  let prompt = '';
  await readCvFor(user.id, cv.key, (async (_s: string, _sc: object, p: string) => {
    prompt = p;
    return { notes: '', items: [
      { evidence: '"The Flooded Orchard", The Lamplight Review, Issue 52, 2025', type: 'published', venue: 'The Lamplight Review', title: 'The Flooded Orchard', date: '2025', project_title: 'Salt Marsh' },
      { evidence: 'Paper, Northern Coasts Humanities Conference, 2024', type: 'talk', venue: 'Northern Coasts Humanities Conference', title: '', date: '2024', project_title: '' },
      { evidence: 'An invented line, 2020', type: 'awarded', venue: 'Nowhere', title: '', date: '2020', project_title: '' },
    ] };
  }) as any);
  assert.match(prompt, /<project>Salt Marsh<\/project>/);
  assert.ok(!items().some((i) => i.kind === 'cv'), 'once read it is not offered again');

  const fromCv = items().filter((i) => i.key.startsWith('cvm:'));
  assert.deepEqual(fromCv.map((i) => [i.milestone!.venue, i.project_id, i.milestone!.needs_project]), [['The Lamplight Review', other.id, false], ['Northern Coasts Humanities Conference', null, true]]);
  assert.match(fromCv[0].detail, /The Flooded Orchard/);

  assert.throws(() => accept(user.id, fromCv[1].key, { type: 'talk', venue: 'Northern Coasts Humanities Conference' }), /which project/);
  accept(user.id, fromCv[1].key, { type: 'talk', venue: 'Northern Coasts Humanities Conference', date: '2024', project_id: proj.id });
  assert.equal(milestones(proj.id).length, 2);
  assert.ok(!items().some((i) => i.key === fromCv[1].key), 'accepted, so no longer offered');
  assert.equal(items().filter((i) => i.key.startsWith('cvm:')).length, 1);
});
