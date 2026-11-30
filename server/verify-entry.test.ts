import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flagUnsupportedFacts, flagVoice, verifyQuotes } from './verify-entry.ts';
import type { Item } from '../shared/types.ts';

const item = (id: number, body: string, project_id = 1): Item =>
  ({ id, project_id, item_type: 'work', title: '', body, file_id: null, caption: '', credit: '', source: 'manual', source_ref: '', source_meta: '', position: 0, created_at: '' });

test('a quote copied exactly, even across a whitespace difference, is kept', () => {
  const items = [item(1, 'The limestone held the rain\nthe way a hand holds water.')];
  const { quotes, flags } = verifyQuotes([{ text: 'The limestone held the rain the way a hand holds water.', source_item_id: 1, attribution: 'x' }], items);
  assert.equal(quotes.length, 1);
  assert.equal(flags.length, 0);
});

test('a quote that is not actually in the item is dropped and reported, not silently kept', () => {
  const items = [item(1, 'The limestone held the rain.')];
  const { quotes, flags } = verifyQuotes([{ text: 'The limestone wept with joy.', source_item_id: 1, attribution: 'x' }], items);
  assert.equal(quotes.length, 0);
  assert.equal(flags.length, 1);
  assert.equal(flags[0].kind, 'quote_removed');
});

test('a quote citing an item outside the project is dropped', () => {
  const items = [item(1, 'In this project.')];
  const { quotes, flags } = verifyQuotes([{ text: 'From elsewhere.', source_item_id: 99, attribution: 'x' }], items);
  assert.equal(quotes.length, 0);
  assert.equal(flags[0].detail, 'cites an item outside this project');
});

test('an empty quote is dropped', () => {
  const items = [item(1, 'Something.')];
  const { quotes } = verifyQuotes([{ text: '   ', source_item_id: 1, attribution: 'x' }], items);
  assert.equal(quotes.length, 0);
});

test('a fabricated venue is flagged even though it starts with "The"', () => {
  const flags = flagUnsupportedFacts('Published in The New Yorker in 2025.', 'a quiet story about limestone');
  assert.ok(flags.some((f) => f.text === 'The New Yorker'));
  assert.ok(flags.some((f) => f.text === '2025'));
});

test('a real venue and year already in the project record are not flagged', () => {
  const flags = flagUnsupportedFacts('Published in The Lamplight Review in 2025.', 'a story in The Lamplight Review, 2025 issue');
  assert.deepEqual(flags, []);
});

test('ordinary sentence-initial capitals are not flagged', () => {
  const flags = flagUnsupportedFacts('Written during a winter in County Clare, this story follows a woman.', 'County Clare winter');
  assert.deepEqual(flags, []);
});

test('generic promotional and outcome language is flagged by name', () => {
  const flags = flagVoice('This award-winning, groundbreaking piece was thrilled to be accepted.');
  const texts = flags.map((f) => f.text);
  assert.ok(texts.includes('award-winning'));
  assert.ok(texts.includes('groundbreaking'));
  assert.ok(texts.includes('thrilled'));
  assert.ok(texts.includes('accepted'));
});

test('contact details are flagged', () => {
  assert.ok(flagVoice('Reach the writer at someone@example.com.').some((f) => f.text === 'contact details'));
});

test('a plain, ordinary sentence gets no voice flags', () => {
  assert.deepEqual(flagVoice('A quiet story about limestone and leaving.'), []);
});
