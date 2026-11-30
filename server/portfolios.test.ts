import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'portfolio-test-'));
process.env.PORTFOLIO_DATA = join(root, 'data');
process.env.APPCEPTION_DB = join(root, 'none.db');

const { db } = await import('./db.ts');
const { writeProject, writeItem, writeMilestone, writeVenue, insertFile, requireUser, createUser } = await import('./store.ts');
const { createPortfolio, updatePortfolio, getPortfolio, deletePortfolio } = await import('./portfolios.ts');
const { buildEntry } = await import('./build-doc.ts');

after(() => rmSync(root, { recursive: true, force: true }));

const user = requireUser((db.prepare('SELECT id FROM users LIMIT 1').get() as { id: number }).id);
const file = (mime: string, name = 'a.png') =>
  insertFile({ user_id: user.id, scope: 'project', project_id: null, original_name: name, stored_path: name, mime, bytes: 1, extracted_text: '', label: '' });
const project = (title: string, extra: object = {}) => writeProject(null, user.id, { title, status: 'complete', ...extra });

test('an entry uses only what is meant to be seen: images and mood boards, never letters, drafts or notes', () => {
  const p = project('Story', { summary: 'In my words.' });
  const img = file('image/png');
  const pdf = file('application/pdf', 'x.pdf');
  writeItem(null, p.id, { item_type: 'image', title: 'Still', file_id: img.id, caption: 'A still' });
  writeItem(null, p.id, { item_type: 'moodboard', title: 'Board', file_id: img.id });
  writeItem(null, p.id, { item_type: 'moodboard', title: 'Board as PDF', file_id: pdf.id }); // not an image
  writeItem(null, p.id, { item_type: 'document', title: 'Dear Board', body: 'Dear board, I apply...' });
  writeItem(null, p.id, { item_type: 'draft', title: 'Draft', body: 'early' });
  const e = buildEntry(p.id, user.id);
  assert.equal(e.blurb, 'In my words.');
  assert.deepEqual(e.images.map((i) => i.alt), ['A still', 'Board']);
  assert.equal(JSON.stringify(e).includes('Dear board'), false);
  assert.deepEqual(e.quotes, []);
});

test('milestones carry their venue and a printable label', () => {
  const p = project('With venue');
  const logo = file('image/png', 'logo.png');
  const v = writeVenue(null, user.id, { name: 'The Lamplight Review', logo_file_id: logo.id });
  writeMilestone(null, p.id, { type: 'shortlisted', title: 'Prize 2025', date: '2025', venue_id: v.id });
  const [m] = buildEntry(p.id, user.id).milestones;
  assert.equal(m.label, 'Shortlisted');
  assert.deepEqual(m.venue, { venue_id: v.id, name: 'The Lamplight Review', url: '', logo_file_id: logo.id });
});

test('dates read naturally', () => {
  const at = (started_at: string, completed_at: string, status: string) =>
    buildEntry(project('d', { started_at, completed_at, status }).id, user.id).dates;
  assert.equal(at('2023', '2025', 'complete'), '2023–2025');
  assert.equal(at('2024', '2024', 'complete'), '2024');
  assert.equal(at('2024', '', 'developing'), 'since 2024');
  assert.equal(at('2019', '', 'complete'), '2019');
  assert.equal(at('', '', 'developing'), '');
});

test('a portfolio keeps the order it is given and refuses repeats', () => {
  const [a, b, c] = ['A', 'B', 'C'].map((t) => project(t));
  const p = createPortfolio(user, { title: 'Mine', project_ids: [c.id, a.id, b.id] });
  assert.deepEqual(p.doc.sections[0].entries.map((e) => e.title), ['C', 'A', 'B']);
  assert.throws(() => createPortfolio(user, { title: 'x', project_ids: [a.id, a.id] }), /once each/);
  assert.throws(() => createPortfolio(user, { title: '  ' }), /title/);
});

test("another profile's projects can't go into your portfolio", () => {
  const other = createUser('Guest', '');
  const theirs = writeProject(null, other.id, { title: 'Theirs', status: 'developing' });
  assert.throws(() => createPortfolio(user, { title: 'Sneaky', project_ids: [theirs.id] }), /not in this library/);
  const mine = createPortfolio(user, { title: 'Mine', project_ids: [] });
  assert.throws(() => getPortfolio(mine.id, other.id), /No such portfolio/);
});

test('changing the theme swaps the design without changing a word of the document', () => {
  const p = project('Same words', { summary: 'Unchanged.' });
  const first = createPortfolio(user, { title: 'P', project_ids: [p.id], theme: 'editorial' });
  const second = updatePortfolio(first.id, user, { theme: 'gallery' });
  assert.equal(second.theme, 'gallery');
  assert.deepEqual(second.doc.sections, first.doc.sections);
});

test('refreshing picks up new milestones, and a deleted project just drops out', () => {
  const keep = project('Keep');
  const gone = project('Gone');
  const p = createPortfolio(user, { title: 'R', project_ids: [keep.id, gone.id] });
  writeMilestone(null, keep.id, { type: 'published', title: 'New' });
  db.prepare('DELETE FROM projects WHERE id = ?').run(gone.id);
  const refreshed = updatePortfolio(p.id, user, {});
  assert.deepEqual(refreshed.project_ids, [keep.id]);
  assert.equal(refreshed.doc.sections[0].entries[0].milestones.length, 1);
});

test('an unknown theme falls back to the default rather than failing', () => {
  assert.equal(createPortfolio(user, { title: 'T', theme: 'nonexistent' }).theme, 'editorial');
});

test('deleting a portfolio leaves the projects alone', () => {
  const pr = project('Survivor');
  const p = createPortfolio(user, { title: 'D', project_ids: [pr.id] });
  deletePortfolio(p.id, user.id);
  assert.throws(() => getPortfolio(p.id, user.id), /No such portfolio/);
  assert.ok(db.prepare('SELECT 1 FROM projects WHERE id = ?').get(pr.id));
});

test('changing theme, words or the project list never disturbs entries already written; only refresh rebuilds them', () => {
  const a = project('Keeps its quote', { summary: 'From the library.' });
  const b = project('Added later');
  const p = createPortfolio(user, { title: 'Q', project_ids: [a.id] });

  // Something written into the entry that the library doesn't hold (a chosen quote, later a generated blurb).
  const doc = p.doc;
  doc.sections[0].entries[0].quotes = [{ text: 'Chosen.', source_item_id: 1, attribution: '' }];
  doc.sections[0].entries[0].blurb = 'Rewritten in my voice.';
  db.prepare('UPDATE portfolios SET doc_json = ? WHERE id = ?').run(JSON.stringify(doc), p.id);
  const entry = () => getPortfolio(p.id, user.id).doc.sections[0].entries[0];

  updatePortfolio(p.id, user, { theme: 'gallery' });
  assert.equal(entry().blurb, 'Rewritten in my voice.');
  updatePortfolio(p.id, user, { title: 'New title', lens: 'Academic', intro: 'Hi' });
  assert.equal(entry().quotes.length, 1);
  assert.equal(getPortfolio(p.id, user.id).doc.title, 'New title');
  assert.equal(getPortfolio(p.id, user.id).doc.intro, 'Hi');
  updatePortfolio(p.id, user, { project_ids: [a.id, b.id] });
  assert.equal(entry().blurb, 'Rewritten in my voice.'); // kept
  assert.equal(getPortfolio(p.id, user.id).doc.sections[0].entries[1].title, 'Added later'); // built fresh

  updatePortfolio(p.id, user, {}); // refresh
  assert.equal(entry().blurb, 'From the library.');
  assert.equal(entry().quotes.length, 0);
});
