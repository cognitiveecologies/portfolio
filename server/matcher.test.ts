import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalise, scoreMatch } from './matcher.ts';

test('normalise ignores case, punctuation, curly quotes and accents', () => {
  assert.equal(normalise('  Hurricane,  Baby! '), 'hurricane baby');
  assert.equal(normalise('‘Wild’ Café'), 'wild cafe');
});

test('identical names, however punctuated, score 1', () => {
  assert.equal(scoreMatch('Weather, Report!', 'weather report'), 1);
});

test('a compound Appception name matches each of its halves', () => {
  const name = 'Windward Quay & The Upper Lock';
  assert.equal(scoreMatch('The Upper Lock', name), 0.9);
  assert.equal(scoreMatch('Windward Quay', name), 0.9);
});

test('a subtitle after a colon is set aside', () => {
  const name = 'A Field Guide to Small Bridges: Crossings and Their Keepers';
  assert.equal(scoreMatch('A Field Guide to Small Bridges', name), 0.9);
});

test('one containing the other counts, but only for two or more words', () => {
  assert.equal(scoreMatch('Salt Marsh Project', 'Salt Marsh'), 0.6);
  assert.equal(scoreMatch('Tide', 'Salt Marsh'), 0);
});

test('unrelated names and empty names score 0', () => {
  assert.equal(scoreMatch('lantern', 'ledger'), 0);
  assert.equal(scoreMatch('', 'ledger'), 0);
});
