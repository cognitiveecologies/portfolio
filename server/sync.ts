import { db } from './db.ts';
import { appceptionAvailable, appceptionFingerprint, syncAll } from './appception.ts';
import { refreshSuggestions, syncWebs } from './webs.ts';
import { folderAvailable, folderFingerprint, syncFolders } from './folders.ts';
import { indexAvailable, indexFingerprint, syncIndex } from './notes-index.ts';
import type { SyncReport } from '../shared/types.ts';

/**
 * Keeps fed projects current without being asked. A sync only reads a copy of (or, for the notes index, a read-only view of)
 * the source's library and copies new writing across; it never calls Claude and never changes the source. Each
 * source runs when its files have changed since the last look, so an idle library costs a few file-stats a minute.
 */

interface StateRow { fingerprint: string; checked_at: string; last_change: string }
type Source = 'appception' | 'index' | 'folder';

const SOURCES: Record<Source, { available: () => boolean; fingerprint: () => string; run: (userId: number) => SyncReport }> = {
  appception: { available: appceptionAvailable, fingerprint: appceptionFingerprint, run: syncAll },
  index: { available: indexAvailable, fingerprint: indexFingerprint, run: syncIndex },
  folder: { available: folderAvailable, fingerprint: folderFingerprint, run: syncFolders },
};

const state = (source: Source) =>
  db.prepare('SELECT fingerprint, checked_at, last_change FROM sync_state WHERE source = ?').get(source) as StateRow | undefined;

const parse = (row?: StateRow): SyncReport | null => {
  try { return row?.last_change ? (JSON.parse(row.last_change) as SyncReport) : null; } catch { return null; }
};

export function syncStatus(): { available: boolean; checked_at: string; last_change: SyncReport | null } {
  const rows = (Object.keys(SOURCES) as Source[]).map((s) => state(s));
  const last = rows.map(parse).filter((r): r is SyncReport => r !== null).sort((a, b) => b.at.localeCompare(a.at))[0] ?? null;
  const checked = rows.map((r) => r?.checked_at ?? '').sort().at(-1) ?? '';
  return { available: Object.values(SOURCES).some((s) => s.available()), checked_at: checked, last_change: last };
}

/** Appception's library and the writing in the notes index are the main profile's, so that is whose projects are fed. */
const mainUserId = () => (db.prepare('SELECT id FROM users WHERE is_default = 1 ORDER BY id LIMIT 1').get() as { id: number } | undefined)?.id;

function syncSource(source: Source, userId: number, force: boolean): SyncReport | null {
  const src = SOURCES[source];
  if (!src.available()) return null;
  const before = src.fingerprint();
  if (!force && state(source)?.fingerprint === before) return null;
  const report = src.run(userId);
  const changed = report.added > 0 || report.updated > 0;
  db.prepare(
    `INSERT INTO sync_state (source, fingerprint, checked_at, last_change) VALUES (?, ?, ?, ?)
     ON CONFLICT (source) DO UPDATE SET fingerprint = excluded.fingerprint, checked_at = excluded.checked_at,
       last_change = CASE WHEN ? THEN excluded.last_change ELSE sync_state.last_change END`,
  ).run(source, before, report.at, changed ? JSON.stringify(report) : '', changed ? 1 : 0);
  return report;
}

/** Syncs each source that changed since its last look (or all of them, with `force`). Null when there was nothing to do. */
export function syncNow(force = false): SyncReport | null {
  const userId = mainUserId();
  if (userId == null) return null;
  // Appception first: a project can be fed by both, and Appception's statements are the better ground for a summary.
  const ran = (['appception', 'index', 'folder'] as Source[]).map((s) => syncSource(s, userId, force)).filter((r): r is SyncReport => r !== null);
  if (ran.length === 0) return null;
  // The writer's webs and how close they are to each project move with the sources above. A failure here only means
  // the suggestions are a little stale; the writing itself has already come across.
  try { syncWebs(userId); refreshSuggestions(userId); } catch (e) { console.error('Webs refresh failed:', (e as Error).message); }
  return {
    at: ran[ran.length - 1].at,
    projects: ran.reduce((n, r) => Math.max(n, r.projects), 0),
    added: ran.reduce((n, r) => n + r.added, 0), updated: ran.reduce((n, r) => n + r.updated, 0),
    unchanged: ran.reduce((n, r) => n + r.unchanged, 0), skipped: ran.reduce((n, r) => n + r.skipped, 0),
    conflicts: ran.flatMap((r) => r.conflicts), changed: ran.flatMap((r) => r.changed),
  };
}

let timer: NodeJS.Timeout | undefined;

/** Once at startup, then a look every minute. A failed sync is logged and tried again on the next look. */
export function startAutoSync(everyMs = 60_000) {
  const tick = () => {
    try {
      const r = syncNow();
      if (r && (r.added || r.updated)) console.log(`Synced: ${r.added} added, ${r.updated} updated.`);
    } catch (e) {
      console.error('Sync failed:', (e as Error).message);
    }
  };
  tick();
  timer = setInterval(tick, everyMs);
  timer.unref();
}

export function stopAutoSync() {
  if (timer) clearInterval(timer);
  timer = undefined;
}
