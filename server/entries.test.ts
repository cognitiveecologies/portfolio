import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'portfolio-test-'));
process.env.PORTFOLIO_DATA = join(root, 'data');
process.env.APPCEPTION_DB = join(root, 'none.db');

const { db } = await import('./db.ts');
const { writeProject, writeItem, requireUser, insertFile } = await import('./store.ts');
const { listLenses, writeLens, deleteLens } = await import('./lenses.ts');
const { generateEntry, saveEntryEdit, setFrozen, getEntry } = await import('./entries.ts');
const { buildDoc } = await import('./build-doc.ts');
const { skillPath, voiceGuide } = await import('./voice.ts');

after(() => rmSync(root, { recursive: true, force: true }));

const user = requireUser((db.prepare('SELECT id FROM users LIMIT 1').get() as { id: number }).id);
const project = (title: string, extra: object = {}) => writeProject(null, user.id, { title, status: 'developing', ...extra });

test('a fresh profile gets five starter lenses, once, and can add and remove its own', () => {
  const first = listLenses(user.id);
  assert.deepEqual(first.map((l) => l.name), ['Creative writing', 'Academic', 'Art & science', 'General', 'Tech']);
  const mine = writeLens(null, user.id, { name: 'Grant panels', description: 'x' });
  assert.equal(listLenses(user.id).length, 6);
  deleteLens(mine.id, user.id);
  assert.equal(listLenses(user.id).length, 5);
  // Deleting a starter doesn't bring it back on next list.
  const [cw] = listLenses(user.id);
  deleteLens(cw.id, user.id);
  assert.equal(listLenses(user.id).length, 4);
});

test('two lenses with the same name (per profile) are refused', () => {
  const [lens] = listLenses(user.id);
  assert.throws(() => writeLens(null, user.id, { name: lens.name }), /already have a lens/);
});

// A stand-in for the Claude CLI: returns a fixed structured answer instead of spawning the real thing.
const stub = (out: object) => async () => out;

test('mechanical facts (images, milestones, dates, kind, status) come from the library, never from Claude', async () => {
  const [lens] = listLenses(user.id);
  const p = project('The Burren Story', { kind: 'short story', status: 'complete', started_at: '2023', completed_at: '2025', summary: 'Original summary.' });
  const img = insertFile({ user_id: user.id, scope: 'project', project_id: null, original_name: 'a.png', stored_path: 'a.png', mime: 'image/png', bytes: 1, extracted_text: '', label: '' });
  writeItem(null, p.id, { item_type: 'work', title: 'The story', body: 'The limestone held the rain the way a hand holds water.' });
  writeItem(null, p.id, { item_type: 'image', title: 'Still', file_id: img.id, caption: 'A still' });

  const entry = await generateEntry(p.id, lens.id, user.id, '', stub({
    blurb: 'A story about limestone and grief.', quotes: [], image_ids: [], notes: 'Kept it short.',
  }));
  assert.equal(entry.doc.kind, 'short story');
  assert.equal(entry.doc.status, 'complete');
  assert.equal(entry.doc.dates, '2023–2025');
  assert.equal(entry.doc.images.length, 1);
  assert.equal(entry.doc.blurb, 'A story about limestone and grief.');
  assert.equal(entry.notes, 'Kept it short.');
  assert.equal(entry.status, 'draft');
});

test('a quote Claude invents is dropped and flagged rather than trusted', async () => {
  const [lens] = listLenses(user.id);
  const p = project('Quoted project');
  const it = writeItem(null, p.id, { item_type: 'work', title: 'Work', body: 'The tide keeps its own counsel.' });
  const entry = await generateEntry(p.id, lens.id, user.id, '', stub({
    blurb: 'A short piece about the sea.',
    quotes: [
      { text: 'The tide keeps its own counsel.', source_item_id: it.id, attribution: 'From Work' },
      { text: 'A line that was never written.', source_item_id: it.id, attribution: 'From Work' },
    ],
    image_ids: [], notes: '',
  }));
  assert.equal(entry.doc.quotes.length, 1);
  assert.equal(entry.doc.quotes[0].text, 'The tide keeps its own counsel.');
  assert.equal(entry.flags.length, 1);
  assert.equal(entry.flags[0].kind, 'quote_removed');
});

test('image_ids reorders and can drop images, but never adds one the project does not have', async () => {
  const [lens] = listLenses(user.id);
  const p = project('Image order');
  const f1 = insertFile({ user_id: user.id, scope: 'project', project_id: null, original_name: '1.png', stored_path: '1.png', mime: 'image/png', bytes: 1, extracted_text: '', label: '' });
  const f2 = insertFile({ user_id: user.id, scope: 'project', project_id: null, original_name: '2.png', stored_path: '2.png', mime: 'image/png', bytes: 1, extracted_text: '', label: '' });
  const i1 = writeItem(null, p.id, { item_type: 'image', title: 'One', file_id: f1.id });
  const i2 = writeItem(null, p.id, { item_type: 'image', title: 'Two', file_id: f2.id });
  const entry = await generateEntry(p.id, lens.id, user.id, '', stub({ blurb: 'x', quotes: [], image_ids: [i2.id], notes: '' }));
  assert.deepEqual(entry.doc.images.map((im) => im.file_id), [f2.id]);
});

test('unsupported facts and voice slips are flagged but the text is kept as Claude wrote it', async () => {
  const [lens] = listLenses(user.id);
  const p = project('Flagged project', { summary: 'A quiet project.' });
  const entry = await generateEntry(p.id, lens.id, user.id, '', stub({
    blurb: 'This groundbreaking work was published in The New Yorker in 2025.', quotes: [], image_ids: [], notes: '',
  }));
  assert.equal(entry.doc.blurb, 'This groundbreaking work was published in The New Yorker in 2025.');
  const kinds = entry.flags.map((f) => f.kind).sort();
  assert.deepEqual(kinds, ['achievement', 'name', 'voice']);
});

test('a frozen entry refuses to regenerate until unlocked', async () => {
  const [lens] = listLenses(user.id);
  const p = project('Freeze me');
  await generateEntry(p.id, lens.id, user.id, '', stub({ blurb: 'v1', quotes: [], image_ids: [], notes: '' }));
  setFrozen(p.id, lens.id, user.id, true);
  await assert.rejects(() => generateEntry(p.id, lens.id, user.id, '', stub({ blurb: 'v2', quotes: [], image_ids: [], notes: '' })), /frozen/);
  assert.equal(getEntry(p.id, lens.id)!.doc_json.includes('v1'), true);
  setFrozen(p.id, lens.id, user.id, false);
  const after2 = await generateEntry(p.id, lens.id, user.id, '', stub({ blurb: 'v2', quotes: [], image_ids: [], notes: '' }));
  assert.equal(after2.doc.blurb, 'v2');
});

test('a hand edit through saveEntryEdit is re-verified and is refused while frozen', async () => {
  const [lens] = listLenses(user.id);
  const p = project('Hand edit');
  await generateEntry(p.id, lens.id, user.id, '', stub({ blurb: 'first', quotes: [], image_ids: [], notes: '' }));
  const edited = saveEntryEdit(p.id, lens.id, user.id, { blurb: 'This thrilled, groundbreaking rewrite.' });
  assert.equal(edited.doc.blurb, 'This thrilled, groundbreaking rewrite.');
  assert.ok(edited.flags.some((f) => f.kind === 'voice'));
  setFrozen(p.id, lens.id, user.id, true);
  assert.throws(() => saveEntryEdit(p.id, lens.id, user.id, { blurb: 'blocked' }), /frozen/);
});

test('regenerating overwrites the previous version for that lens rather than duplicating', async () => {
  const [lens] = listLenses(user.id);
  const p = project('Overwrite');
  await generateEntry(p.id, lens.id, user.id, '', stub({ blurb: 'v1', quotes: [], image_ids: [], notes: '' }));
  await generateEntry(p.id, lens.id, user.id, 'shorter please', stub({ blurb: 'v2', quotes: [], image_ids: [], notes: '' }));
  const n = (db.prepare('SELECT COUNT(*) n FROM entries WHERE project_id=? AND lens_id=?').get(p.id, lens.id) as { n: number }).n;
  assert.equal(n, 1);
});

test('a portfolio under a matching lens name uses the generated entry; a non-matching lens gets the mechanical build', async () => {
  const [lens] = listLenses(user.id); // "Creative writing"
  const p = project('Matched', { summary: 'Mechanical summary.' });
  await generateEntry(p.id, lens.id, user.id, '', stub({ blurb: 'Generated blurb.', quotes: [], image_ids: [], notes: '' }));

  const matched = buildDoc(user.id, 'Writer', { title: 'T', lens: lens.name, intro: '', projectIds: [p.id] });
  assert.equal(matched.sections[0].entries[0].blurb, 'Generated blurb.');

  const unmatched = buildDoc(user.id, 'Writer', { title: 'T', lens: 'Some other lens', intro: '', projectIds: [p.id] });
  assert.equal(unmatched.sections[0].entries[0].blurb, 'Mechanical summary.');
});

test('a configured voice skill is appended to the system prompt sent to Claude', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'voice-'));
  writeFileSync(join(dir, 'SKILL.md'), '---\nname: voice\n---\n# Portfolio voice\n\nNever write: "passionate about".\n');
  process.env.PORTFOLIO_VOICE_SKILL = join(dir, 'SKILL.md');
  try {
    const [lens] = listLenses(user.id);
    const p = project('Voice check');
    let seenSystem = '';
    await generateEntry(p.id, lens.id, user.id, '', async (system: string) => { seenSystem = system; return { blurb: 'x', quotes: [], image_ids: [], notes: '' }; });
    assert.ok(seenSystem.includes('<voice_guide>'));
    assert.ok(seenSystem.includes('Never write:'), 'the skill content is actually present');
    assert.ok(!seenSystem.includes('name: voice'), 'frontmatter is stripped');
  } finally {
    delete process.env.PORTFOLIO_VOICE_SKILL;
  }
});

test('without a voice skill nothing is appended, and the template is never read as one', () => {
  process.env.PORTFOLIO_VOICE_SKILL = join(tmpdir(), 'no-such-dir', 'SKILL.md');
  try { assert.equal(voiceGuide(), ''); } finally { delete process.env.PORTFOLIO_VOICE_SKILL; }
  assert.ok(!skillPath().includes('example-voice'));
});
