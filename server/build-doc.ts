import { db } from './db.ts';
import { getProjectDetail } from './store.ts';
import { getEntryRow, parseEntry } from './entry-store.ts';
import { lensByName } from './lenses.ts';
import { docWebs } from './webs.ts';
import { DOC_VERSION, type DocEntry, type PortfolioDoc } from '../shared/portfolio-doc.ts';
import { MILESTONE_LABELS, type Item, type MilestoneType } from '../shared/types.ts';

/**
 * Builds a PortfolioDoc from what's in the library, with no writing of its own: your summary is the blurb,
 * your images are the images, your milestones are the facts. Only material meant to be seen is included —
 * work, images, mood boards and press — so application letters and drafts never end up on a page by accident.
 * (Quotes come later, chosen and verified, not guessed here.)
 */

const VISUAL: Item['item_type'][] = ['image', 'moodboard'];

function dates(started: string, finished: string, status: string): string {
  if (started && finished) return started === finished ? started : `${started}–${finished}`;
  if (finished) return finished;
  if (started) return status === 'complete' || status === 'archived' ? started : `since ${started}`;
  return '';
}

interface VenueRow { id: number; name: string; url: string; logo_file_id: number | null }

export function buildEntry(projectId: number, userId: number): DocEntry {
  const p = getProjectDetail(projectId, userId);
  // An item points at its file directly; it needn't be in the project's own file list to be shown.
  const isImage = (fileId: number | null) =>
    fileId != null && (db.prepare('SELECT mime FROM files WHERE id = ? AND user_id = ?').get(fileId, userId) as { mime: string } | undefined)?.mime.startsWith('image/') === true;
  const venues = new Map<number, VenueRow>(
    (db.prepare('SELECT id, name, url, logo_file_id FROM venues WHERE user_id = ?').all(userId) as unknown as VenueRow[]).map((v) => [v.id, v]),
  );

  return {
    project_id: p.id,
    title: p.title,
    subtitle: p.subtitle,
    kind: p.kind,
    status: p.status,
    dates: dates(p.started_at, p.completed_at, p.status),
    blurb: p.summary,
    quotes: [],
    images: p.items
      .filter((i) => VISUAL.includes(i.item_type) && isImage(i.file_id))
      .map((i) => ({ file_id: i.file_id!, alt: i.caption || i.title, caption: i.caption, credit: i.credit })),
    milestones: p.milestones.map((m) => {
      const v = m.venue_id != null ? venues.get(m.venue_id) : undefined;
      return {
        milestone_id: m.id,
        type: m.type,
        label: MILESTONE_LABELS[m.type as MilestoneType] ?? m.type,
        title: m.title,
        date: m.date,
        url: m.url,
        note: m.note,
        venue: v ? { venue_id: v.id, name: v.name, url: v.url, logo_file_id: v.logo_file_id } : null,
      };
    }),
  };
}

/**
 * A generated, reviewed entry for this project under a lens with the same name as the portfolio's, if one
 * exists — draft or frozen; generating it was already the writer's deliberate choice. Falls back to the
 * mechanical build (your summary, your images and milestones, no quotes) when there isn't one.
 */
function resolvedEntry(projectId: number, userId: number, lensName: string): DocEntry {
  const lens = lensByName(userId, lensName);
  const saved = lens ? getEntryRow(projectId, lens.id) : undefined;
  return saved ? parseEntry(saved).doc : buildEntry(projectId, userId);
}

export function buildDoc(
  userId: number,
  owner: string,
  o: { title: string; lens: string; intro: string; projectIds: number[] },
  /** Entries to keep exactly as they are, by project id, instead of rebuilding from the library. */
  keep: Map<number, DocEntry> = new Map(),
): PortfolioDoc {
  const webs = docWebs(userId, o.projectIds);
  return {
    version: DOC_VERSION,
    title: o.title,
    owner,
    lens: o.lens,
    intro: o.intro,
    sections: [{ id: 'work', heading: o.projectIds.length > 1 ? 'Selected work' : '', entries: o.projectIds.map((id) => keep.get(id) ?? resolvedEntry(id, userId, o.lens)) }],
    ...(webs.length ? { webs } : {}),
    generated_at: new Date().toISOString(),
  };
}
