/**
 * Fills an empty library with an invented printmaker's three projects: writing, generated images, milestones,
 * an entry per project and two portfolios. Entries are written by a stand-in for Claude, so seeding needs no
 * Claude login. Refuses to touch a library that already has projects.
 */
import '../server/env.ts';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';
import { db } from '../server/db.ts';
import { DATA_DIR, UPLOADS_DIR } from '../server/paths.ts';
import { insertFile, listUsers, renameUser, writeItem, writeMilestone, writeProject, writeVenue } from '../server/store.ts';
import { listLenses } from '../server/lenses.ts';
import { generateEntry } from '../server/entries.ts';
import { createPortfolio } from '../server/portfolios.ts';
import type { Ask } from '../server/claude.ts';

const { n } = db.prepare('SELECT COUNT(*) AS n FROM projects').get() as { n: number };
if (n > 0) {
  console.log(`The library in ${DATA_DIR} already has ${n} projects. Seed only runs on an empty library.`);
  process.exit(0);
}

// ---------- a tiny PNG writer, for invented artwork ----------

type RGB = [number, number, number];
function png(w: number, h: number, pixel: (x: number, y: number) => RGB): Buffer {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const [r, g, b] = pixel(x, y);
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b;
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const mix = (a: RGB, b: RGB, t: number): RGB => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t)) as RGB;
const noise = (x: number, y: number) => ((Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1 + 1) % 1;
const PAPER: RGB = [241, 236, 224];

/** Ink on paper: a band of tide-curves, with grain. */
function tidePrint(seed: number, ink: RGB) {
  return png(1200, 900, (x, y) => {
    const curve = 450 + 160 * Math.sin(x / (140 + seed * 20) + seed) + 50 * Math.sin(x / 37 + seed * 2);
    let t = 0;
    for (let k = -3; k <= 3; k++) if (Math.abs(y - (curve + k * 34)) < 5 - Math.abs(k) * 0.6) t = 1;
    const grain = noise(x, y) * 0.18;
    return mix(PAPER, ink, Math.min(1, t * (0.85 + grain) + grain * 0.15));
  });
}

/** A relief print of found objects: soft blocks with a rough edge. */
function objectPrint(seed: number, ink: RGB) {
  const blobs = Array.from({ length: 5 }, (_, i) => ({ cx: 180 + i * 210 + 30 * Math.sin(seed + i), cy: 450 + 160 * Math.cos(seed * 1.7 + i * 1.3), r: 60 + 40 * ((i * 7 + seed) % 3) }));
  return png(1200, 900, (x, y) => {
    let t = 0;
    for (const b of blobs) {
      const d = Math.hypot(x - b.cx, (y - b.cy) * 1.4) - b.r * (1 + 0.12 * Math.sin(Math.atan2(y - b.cy, x - b.cx) * 7 + seed));
      if (d < 0) t = Math.max(t, 0.75 + 0.25 * noise(x * 0.5, y * 0.5));
    }
    return mix(PAPER, ink, t * (0.8 + noise(x, y) * 0.2));
  });
}

/** A screenshot-like panel for the software project. */
function appShot() {
  return png(1200, 800, (x, y) => {
    if (y < 60) return [40, 52, 60];
    if (x < 260) return [233, 236, 238];
    const wave = 520 + 120 * Math.sin((x - 260) / 90);
    if (y > 120 && y < 680 && Math.abs(y - wave) < 3) return [42, 110, 140];
    if (y > 120 && y < 680 && (x - 260) % 120 === 0) return [220, 224, 228];
    return [250, 250, 249];
  });
}

const [user] = listUsers();
renameUser(user.id, 'Robin Hale', '#3f6f78');

function image(projectId: number, name: string, data: Buffer) {
  const stored = `seed-${name}.png`;
  writeFileSync(join(UPLOADS_DIR, stored), data);
  return insertFile({ user_id: user.id, scope: 'project', project_id: projectId, original_name: `${name}.png`, stored_path: stored, mime: 'image/png', bytes: data.length, extracted_text: '', label: '' });
}

const INK_BLUE: RGB = [34, 58, 84];
const INK_RUST: RGB = [140, 68, 44];

// ---------- projects ----------

const salt = writeProject(null, user.id, {
  title: 'Salt Marsh', subtitle: 'A year of prints from what the tide leaves behind', kind: 'relief prints', status: 'complete',
  started_at: '2023', completed_at: '2024',
  summary: 'Salt Marsh is a year of relief prints made only from the debris the marsh returns, collected at low water on the first day of each month.',
});
const saltStatement = writeItem(null, salt.id, { item_type: 'statement', title: 'Artist statement', body: `I make relief prints from things the tide leaves behind. A length of rope, a crab's moult, a plank worn soft by sand: each is inked and pressed straight onto paper, so the print is a record of the object's surface and not my drawing of it.

The marsh behind my studio floods twice a day. Over a year I printed what it returned, in order. I think of the prints as a slow diary kept by the water.` });
writeItem(null, salt.id, { item_type: 'image', title: 'March, low water', file_id: image(salt.id, 'salt-march', objectPrint(1, INK_BLUE)).id, caption: 'March, low water. Relief print, oil-based ink on thin paper.' });
writeItem(null, salt.id, { item_type: 'image', title: 'September, rope and shell', file_id: image(salt.id, 'salt-september', objectPrint(4, INK_RUST)).id, caption: 'September. Rope, shell and a plank end.' });
writeItem(null, salt.id, { item_type: 'note', title: 'Studio note', body: 'Thin paper lets the grain of the object show through. Editions of five, never more.' });

const tide = writeProject(null, user.id, {
  title: 'Tide Tables', subtitle: 'Prints that chart a single tide', kind: 'relief prints', status: 'developing', started_at: '2025',
  summary: 'Tide Tables prints the water\'s timing: the objects found at one low water are laid along the published tide curve for that day.',
});
writeItem(null, tide.id, { item_type: 'statement', title: 'Project description', body: `Tide Tables grew out of Salt Marsh. Where the earlier work printed what the water left, this one prints the water's timing.

Each sheet is a single tide. I lay the objects found at one low water along a line that follows the published tide heights for that day, so the print becomes a chart you can read in two ways: as a list of things and as a curve.` });
writeItem(null, tide.id, { item_type: 'image', title: 'Tide sheet 4', file_id: image(tide.id, 'tide-4', tidePrint(1, INK_BLUE)).id, caption: 'Tide sheet 4. Proof, printed in two halves.' });
writeItem(null, tide.id, { item_type: 'image', title: 'Tide sheet 11', file_id: image(tide.id, 'tide-11', tidePrint(3, INK_RUST)).id, caption: 'Tide sheet 11, spring tide.' });

const recorder = writeProject(null, user.id, {
  title: 'Low Water Log', subtitle: 'A small app for logging finds against the tide', kind: 'software', status: 'active', started_at: '2026',
  summary: 'Low Water Log is a phone-sized web app for recording what turns up at each low tide, with the tide height filled in automatically.',
});
writeItem(null, recorder.id, { item_type: 'document', title: 'README', body: 'Low Water Log records finds (photo, place, a few words) and stamps each with the tide height at that minute, from a published tide table. It works offline and syncs later.' });
writeItem(null, recorder.id, { item_type: 'image', title: 'The log view', file_id: image(recorder.id, 'log-app', appShot()).id, caption: 'The log view: finds placed on the day\'s tide curve.' });

// ---------- venues and milestones ----------

const library = writeVenue(null, user.id, { name: 'Harbour Library', url: 'https://example.org/harbour-library' });
const review = writeVenue(null, user.id, { name: 'The Lamplight Review', url: 'https://example.org/lamplight' });
const workshop = writeVenue(null, user.id, { name: 'Northshore Print Workshop', url: 'https://example.org/northshore' });
writeMilestone(null, salt.id, { type: 'exhibited', title: 'Salt Marsh', date: '2024', venue_id: library.id, note: 'Solo show, all twelve months hung in order.' });
writeMilestone(null, salt.id, { type: 'published', title: 'Four prints and a statement', date: '2024', venue_id: review.id });
writeMilestone(null, tide.id, { type: 'shortlisted', title: 'Print residency', date: '2025', venue_id: workshop.id });

// ---------- entries, written by a stand-in for Claude ----------

const lenses = listLenses(user.id);
const general = lenses.find((l) => l.name === 'General')!;
const tech = lenses.find((l) => l.name === 'Tech') ?? general;

const BLURBS: Record<number, { blurb: string; quote?: { text: string; item: number } }> = {
  [salt.id]: {
    blurb: 'For a year, Robin Hale printed only what the marsh behind the studio returned: rope, moults, worn planks, each inked and pressed straight onto thin paper. The twelve months were shown in order at Harbour Library.',
    quote: { text: 'I think of the prints as a slow diary kept by the water.', item: saltStatement.id },
  },
  [tide.id]: { blurb: 'Each sheet of Tide Tables is one tide: the objects found at a single low water, laid along that day\'s published tide curve, so the print reads as a list of things and as a chart.' },
  [recorder.id]: { blurb: 'Low Water Log is a small offline-first web app for recording finds at low tide. Each record is stamped with the tide height at that minute, taken from a published tide table.' },
};

const fakeClaude = (projectId: number): Ask => async () => {
  const b = BLURBS[projectId];
  return { blurb: b.blurb, quotes: b.quote ? [{ text: b.quote.text, source_item_id: b.quote.item, attribution: '' }] : [], image_ids: [], notes: 'Written by the seed script, not by Claude.' };
};
for (const p of [salt, tide]) await generateEntry(p.id, general.id, user.id, '', fakeClaude(p.id));
await generateEntry(recorder.id, tech.id, user.id, '', fakeClaude(recorder.id));

// ---------- portfolios ----------

const me = listUsers()[0];
createPortfolio(me, { title: 'Robin Hale — Prints', lens: 'General', theme: 'editorial', intro: 'Relief prints made from what the tide leaves behind, and from the tide itself.', project_ids: [salt.id, tide.id] });
createPortfolio(me, { title: 'Robin Hale — Gallery', lens: 'General', theme: 'gallery', intro: '', project_ids: [tide.id, salt.id] });

console.log(`Seeded 3 projects, 5 images, 3 milestones, 3 entries and 2 portfolios into ${DATA_DIR}.`);
