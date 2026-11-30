import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { THEMES } from '../themes/index.ts';
import { renderMarkdown } from './markdown.ts';
import { DOC_VERSION, type DocEntry, type PortfolioDoc, type RenderContext } from '../shared/portfolio-doc.ts';

const ctx: RenderContext = { fileUrl: (id) => (id < 100 ? `assets/${id}.png` : null) };

const entry = (over: Partial<DocEntry> = {}): DocEntry => ({
  project_id: 1, title: 'Plain', subtitle: '', kind: '', status: 'developing', dates: '', blurb: '',
  quotes: [], images: [], milestones: [], ...over,
});
const doc = (entries: DocEntry[], over: Partial<PortfolioDoc> = {}): PortfolioDoc => ({
  version: DOC_VERSION, title: 'T', owner: 'Owner', lens: '', intro: '',
  sections: [{ id: 's', heading: 'Selected work', entries }], generated_at: '2026-01-01T00:00:00Z', ...over,
});

const HOSTILE = `<script>alert(1)</script> "><img src=x onerror=alert(1)> & 'q'`;
const hostile = entry({
  project_id: 2, title: HOSTILE, subtitle: HOSTILE, kind: HOSTILE, blurb: HOSTILE, dates: HOSTILE,
  quotes: [{ text: HOSTILE, source_item_id: 1, attribution: HOSTILE }],
  images: [{ file_id: 1, alt: HOSTILE, caption: HOSTILE, credit: HOSTILE }],
  milestones: [{
    milestone_id: 1, type: 'published', label: 'Published', title: HOSTILE, date: HOSTILE, url: 'javascript:alert(1)', note: HOSTILE,
    venue: { venue_id: 1, name: HOSTILE, url: 'javascript:alert(1)', logo_file_id: 2 },
  }],
});

const full = (n: number) =>
  doc(Array.from({ length: n }, (_, i) => entry({
    project_id: i + 1, title: `Work number ${i + 1}`, subtitle: 'A subtitle', kind: 'short story', dates: '2024', status: 'complete',
    blurb: 'First paragraph.\n\nSecond paragraph.',
    quotes: [{ text: 'A line of the work.', source_item_id: 1, attribution: 'From the story' }],
    images: [
      { file_id: 1, alt: 'a', caption: 'Cap', credit: 'Me' }, { file_id: 2, alt: 'b', caption: '', credit: '' },
      { file_id: 999, alt: 'missing file', caption: '', credit: '' },
    ],
    milestones: [{
      milestone_id: i + 1, type: 'published', label: 'Published', title: 'Issue 52', date: '2025', url: 'https://example.org/x', note: '',
      venue: { venue_id: 1, name: 'The Lamplight Review', url: '', logo_file_id: 3 },
    }],
  })), { intro: 'Hello.\n\nSecond intro paragraph.', lens: 'Creative writing' });

test('the four shipped themes are found', () => {
  for (const slug of ['editorial', 'gallery', 'brutalist', 'academic']) assert.ok(THEMES.has(slug), slug);
});

for (const [slug, theme] of THEMES) {
  test(`${slug}: renders a sparse document, a single entry and a large one`, () => {
    assert.match(theme.render(doc([]), ctx), /^<!doctype html>/i);
    assert.match(theme.render(doc([entry()]), ctx), /Plain/);
    const html = theme.render(full(40), ctx);
    for (const n of [1, 20, 40]) assert.ok(html.includes(`Work number ${n}<`) || html.includes(`Work number ${n} `) || html.includes(`Work number ${n}</`), `entry ${n}`);
  });

  test(`${slug}: keeps entries in the given order and shows every part of the doc`, () => {
    const html = theme.render(full(3), ctx);
    assert.ok(html.indexOf('Work number 1') < html.indexOf('Work number 2'));
    assert.ok(html.indexOf('Work number 2') < html.indexOf('Work number 3'));
    for (const text of ['Second paragraph.', 'A line of the work.', 'The Lamplight Review', 'Issue 52', 'Second intro paragraph.', 'Creative writing']) {
      assert.ok(html.includes(text), `missing "${text}"`);
    }
    assert.ok(html.includes('assets/1.png') && html.includes('assets/3.png'), 'images and logos are used');
  });

  test(`${slug}: never outputs an image for a file that could not be found`, () => {
    assert.ok(!theme.render(full(1), ctx).includes('missing file'), 'alt text of the skipped image is not on the page');
  });

  test(`${slug}: escapes hostile text and refuses unsafe links`, () => {
    const html = theme.render(doc([hostile], { title: HOSTILE, owner: HOSTILE, lens: HOSTILE, intro: HOSTILE }), ctx);
    assert.ok(!html.includes('<script>alert'), 'script tag is escaped');
    assert.ok(!html.includes('<img src=x'), 'injected tag is escaped');
    assert.ok(!/(href|src)\s*=\s*"?javascript:/i.test(html), 'no javascript: links');
    assert.ok(!/<script/i.test(html), 'no script element at all');
  });

  test(`${slug}: is self-contained — no scripts, imports or remote resources`, () => {
    const html = theme.render(full(2), ctx);
    assert.ok(!/<script/i.test(html));
    assert.ok(!/@import/i.test(html));
    assert.ok(!/url\(\s*['"]?https?:/i.test(html), 'no remote css resources');
    assert.ok(!/<(img|link|script|iframe)[^>]+(src|href)="https?:/i.test(html), 'nothing fetched from the internet');
    assert.match(html, /<meta name="viewport"/);
    assert.match(html, /@media print/, 'has print rules');
  });

  test(`${slug}: a real link is kept`, () => {
    assert.ok(theme.render(full(1), ctx).includes('href="https://example.org/x"'));
  });
}

test('every theme stylesheet on disk stays free of remote resources', () => {
  for (const slug of THEMES.keys()) {
    const dir = slug;
    const css = readFileSync(new URL(`../themes/${dir}/theme.css`, import.meta.url), 'utf8');
    assert.ok(!/https?:\/\//i.test(css), `${slug}/theme.css mentions a URL`);
  }
});

test('markdown carries the same content', () => {
  const md = renderMarkdown(full(2), ctx);
  for (const text of ['# T', '### Work number 2', '> A line of the work.', '![a](assets/1.png)', 'Published — The Lamplight Review, Issue 52 (2025)', 'Second paragraph.']) {
    assert.ok(md.includes(text), `missing "${text}"`);
  }
  assert.ok(!md.includes('missing file'), 'no image for the missing file');
});
