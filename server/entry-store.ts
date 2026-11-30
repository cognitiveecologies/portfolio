import { db } from './db.ts';
import type { DocEntry } from '../shared/portfolio-doc.ts';
import type { Entry, EntryFlag } from '../shared/types.ts';

/**
 * Raw storage for entries — kept separate from entries.ts (which calls Claude and verifies what it returns) so
 * build-doc.ts can read a saved entry without pulling in the Claude client. entries.ts builds on this module.
 */

export interface EntryRow {
  id: number; project_id: number; lens_id: number; doc_json: string; flags_json: string;
  status: 'draft' | 'frozen'; instruction: string; notes: string; created_at: string; updated_at: string;
}

export const parseEntry = (r: EntryRow): Entry & { doc: DocEntry; flags: EntryFlag[] } => ({
  id: r.id, project_id: r.project_id, lens_id: r.lens_id, status: r.status, instruction: r.instruction,
  notes: r.notes, created_at: r.created_at, updated_at: r.updated_at,
  doc: JSON.parse(r.doc_json) as DocEntry, flags: JSON.parse(r.flags_json) as EntryFlag[],
});

export const getEntryRow = (projectId: number, lensId: number) =>
  db.prepare('SELECT * FROM entries WHERE project_id = ? AND lens_id = ?').get(projectId, lensId) as unknown as EntryRow | undefined;

export const listEntriesForProject = (projectId: number) =>
  (db.prepare('SELECT * FROM entries WHERE project_id = ? ORDER BY id').all(projectId) as unknown as EntryRow[]).map(parseEntry);

export function upsertEntry(projectId: number, lensId: number, doc: DocEntry, flags: EntryFlag[], instruction: string, notes: string) {
  db.prepare(
    `INSERT INTO entries (project_id,lens_id,doc_json,flags_json,status,instruction,notes) VALUES (?,?,?,?,'draft',?,?)
     ON CONFLICT(project_id,lens_id) DO UPDATE SET doc_json=excluded.doc_json,flags_json=excluded.flags_json,status='draft',instruction=excluded.instruction,notes=excluded.notes,updated_at=datetime('now')`,
  ).run(projectId, lensId, JSON.stringify(doc), JSON.stringify(flags), instruction, notes);
  return parseEntry(getEntryRow(projectId, lensId)!);
}

export function updateEntryDoc(projectId: number, lensId: number, doc: DocEntry, flags: EntryFlag[]) {
  db.prepare("UPDATE entries SET doc_json=?,flags_json=?,updated_at=datetime('now') WHERE project_id=? AND lens_id=?").run(JSON.stringify(doc), JSON.stringify(flags), projectId, lensId);
  return parseEntry(getEntryRow(projectId, lensId)!);
}

export function setEntryFrozen(projectId: number, lensId: number, frozen: boolean) {
  db.prepare("UPDATE entries SET status=?,updated_at=datetime('now') WHERE project_id=? AND lens_id=?").run(frozen ? 'frozen' : 'draft', projectId, lensId);
  return parseEntry(getEntryRow(projectId, lensId)!);
}
