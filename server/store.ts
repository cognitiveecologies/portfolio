import { db } from './db.ts';
import { HttpError, slugify } from './http.ts';
import type {
  Item, Milestone, Project, ProjectDetail, ProjectStatus, StoredFile, User, Venue,
} from '../shared/types.ts';

// ---------- users ----------

export const listUsers = () =>
  db.prepare('SELECT * FROM users ORDER BY is_default DESC, id').all() as unknown as User[];

export const getUser = (id: number) =>
  db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as User | undefined;

export function requireUser(id: number | null): User {
  const user = id == null ? undefined : getUser(id);
  if (!user) throw new HttpError(400, 'Pick a profile first.');
  return user;
}

export function createUser(name: string, accent: string): User {
  if (!name) throw new HttpError(400, 'A name is required.');
  let slug = slugify(name) || 'profile';
  const taken = new Set(listUsers().map((u) => u.slug));
  if (taken.has(slug)) slug = `${slug}-${taken.size + 1}`;
  const r = db
    .prepare('INSERT INTO users (name, slug, accent_color) VALUES (?,?,?)')
    .run(name, slug, accent || '#4f6d7a');
  return getUser(Number(r.lastInsertRowid))!;
}

export function renameUser(id: number, name: string, accent: string): User {
  const user = requireUser(id);
  db.prepare('UPDATE users SET name = ?, accent_color = ? WHERE id = ?').run(
    name || user.name,
    accent || user.accent_color,
    id,
  );
  return getUser(id)!;
}

// ---------- projects ----------

export const listProjects = (userId: number) =>
  db
    .prepare(
      `SELECT p.*,
              (SELECT COUNT(*) FROM items WHERE project_id = p.id)      AS item_count,
              (SELECT COUNT(*) FROM milestones WHERE project_id = p.id) AS milestone_count,
              (SELECT COUNT(*) FROM files WHERE project_id = p.id)      AS file_count
         FROM projects p
        WHERE p.user_id = ?
        ORDER BY
          CASE p.status WHEN 'active' THEN 0 WHEN 'developing' THEN 1 WHEN 'complete' THEN 2 ELSE 3 END,
          p.title COLLATE NOCASE`,
    )
    .all(userId) as unknown as (Project & { item_count: number; milestone_count: number; file_count: number })[];

export const getProject = (id: number) =>
  db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as unknown as Project | undefined;

/** Loads a project and everything hanging off it, ordered the way it is displayed. */
export function getProjectDetail(id: number, userId: number): ProjectDetail {
  const project = getProject(id);
  if (!project || project.user_id !== userId) throw new HttpError(404, 'That project is not in this library.');
  return {
    ...project,
    items: db
      .prepare('SELECT * FROM items WHERE project_id = ? ORDER BY position, id')
      .all(id) as unknown as Item[],
    files: db
      .prepare('SELECT * FROM files WHERE project_id = ? ORDER BY id')
      .all(id) as unknown as StoredFile[],
    milestones: db
      .prepare('SELECT * FROM milestones WHERE project_id = ? ORDER BY position, date DESC, id')
      .all(id) as unknown as Milestone[],
  };
}

export function writeProject(id: number | null, userId: number, b: any): Project {
  const title = String(b.title ?? '').trim();
  if (!title) throw new HttpError(400, 'A title is required.');
  const vals = [
    title,
    slugify(title),
    String(b.subtitle ?? '').trim(),
    String(b.kind ?? '').trim(),
    b.status as ProjectStatus,
    String(b.started_at ?? '').trim(),
    String(b.completed_at ?? '').trim(),
    String(b.summary ?? '').trim(),
  ];
  if (id == null) {
    const r = db
      .prepare(
        `INSERT INTO projects (title,slug,subtitle,kind,status,started_at,completed_at,summary,user_id)
         VALUES (?,?,?,?,?,?,?,?,?)`,
      )
      .run(...(vals as any), userId);
    return getProject(Number(r.lastInsertRowid))!;
  }
  const existing = getProject(id);
  if (!existing || existing.user_id !== userId) throw new HttpError(404, 'That project is not in this library.');
  db.prepare(
    `UPDATE projects SET title=?,slug=?,subtitle=?,kind=?,status=?,started_at=?,completed_at=?,summary=?
      WHERE id=?`,
  ).run(...(vals as any), id);
  return getProject(id)!;
}

/** Confirms the project is in this user's library before anything is attached to it. */
export function ownedProject(id: number, userId: number): Project {
  const project = getProject(id);
  if (!project || project.user_id !== userId) throw new HttpError(404, 'That project is not in this library.');
  return project;
}

export const deleteProject = (id: number, userId: number) => {
  ownedProject(id, userId);
  db.prepare('DELETE FROM projects WHERE id = ?').run(id);
};

// ---------- items ----------

export const getItem = (id: number) =>
  db.prepare('SELECT * FROM items WHERE id = ?').get(id) as unknown as Item | undefined;

const nextPosition = (table: 'items' | 'milestones', projectId: number) =>
  (db.prepare(`SELECT COALESCE(MAX(position), -1) + 1 AS n FROM ${table} WHERE project_id = ?`).get(projectId) as {
    n: number;
  }).n;

export function writeItem(id: number | null, projectId: number, b: any): Item {
  const vals = [
    b.item_type,
    String(b.title ?? '').trim(),
    String(b.body ?? ''),
    b.file_id ?? null,
    String(b.caption ?? '').trim(),
    String(b.credit ?? '').trim(),
  ];
  if (id == null) {
    const r = db
      .prepare(
        `INSERT INTO items (item_type,title,body,file_id,caption,credit,project_id,position,source,source_ref)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        ...(vals as any),
        projectId,
        nextPosition('items', projectId),
        String(b.source ?? 'manual'),
        String(b.source_ref ?? ''),
      );
    return getItem(Number(r.lastInsertRowid))!;
  }
  db.prepare('UPDATE items SET item_type=?,title=?,body=?,file_id=?,caption=?,credit=? WHERE id=?').run(
    ...(vals as any),
    id,
  );
  return getItem(id)!;
}

/** Rewrites `position` to match the given id order. Ids not in the project are ignored. */
export function reorder(table: 'items' | 'milestones', projectId: number, ids: number[]) {
  const stmt = db.prepare(`UPDATE ${table} SET position = ? WHERE id = ? AND project_id = ?`);
  ids.forEach((id, i) => stmt.run(i, id, projectId));
}

// ---------- files ----------

export const getFile = (id: number) =>
  db.prepare('SELECT * FROM files WHERE id = ?').get(id) as unknown as StoredFile | undefined;

export const listPortfolioFiles = (userId: number) =>
  db
    .prepare("SELECT * FROM files WHERE user_id = ? AND scope = 'portfolio' ORDER BY id DESC")
    .all(userId) as unknown as StoredFile[];

export function insertFile(f: {
  user_id: number;
  scope: string;
  project_id: number | null;
  original_name: string;
  stored_path: string;
  mime: string;
  bytes: number;
  extracted_text: string;
  label: string;
}): StoredFile {
  const r = db
    .prepare(
      `INSERT INTO files (user_id,scope,project_id,original_name,stored_path,mime,bytes,extracted_text,label)
       VALUES (?,?,?,?,?,?,?,?,?)`,
    )
    .run(
      f.user_id, f.scope, f.project_id, f.original_name, f.stored_path,
      f.mime, f.bytes, f.extracted_text, f.label,
    );
  return getFile(Number(r.lastInsertRowid))!;
}

// ---------- venues ----------

export const listVenues = (userId: number) =>
  db
    .prepare(
      `SELECT v.*, f.stored_path AS logo_path
         FROM venues v LEFT JOIN files f ON f.id = v.logo_file_id
        WHERE v.user_id = ? ORDER BY v.name COLLATE NOCASE`,
    )
    .all(userId) as unknown as (Venue & { logo_path: string | null })[];

export const getVenue = (id: number) =>
  db.prepare('SELECT * FROM venues WHERE id = ?').get(id) as unknown as Venue | undefined;

export function writeVenue(id: number | null, userId: number, b: any): Venue {
  const name = String(b.name ?? '').trim();
  if (!name) throw new HttpError(400, 'A venue name is required.');
  const vals = [name, String(b.url ?? '').trim(), b.logo_file_id ?? null, String(b.notes ?? '').trim()];
  if (id == null) {
    const r = db
      .prepare('INSERT INTO venues (name,url,logo_file_id,notes,user_id) VALUES (?,?,?,?,?)')
      .run(...(vals as any), userId);
    return getVenue(Number(r.lastInsertRowid))!;
  }
  const existing = getVenue(id);
  if (!existing || existing.user_id !== userId) throw new HttpError(404, 'No such venue.');
  db.prepare('UPDATE venues SET name=?,url=?,logo_file_id=?,notes=? WHERE id=?').run(...(vals as any), id);
  return getVenue(id)!;
}

// ---------- milestones ----------

export const getMilestone = (id: number) =>
  db.prepare('SELECT * FROM milestones WHERE id = ?').get(id) as unknown as Milestone | undefined;

export function writeMilestone(id: number | null, projectId: number, b: any): Milestone {
  const vals = [
    b.type,
    String(b.title ?? '').trim(),
    String(b.date ?? '').trim(),
    String(b.url ?? '').trim(),
    String(b.note ?? '').trim(),
    b.venue_id ?? null,
  ];
  if (id == null) {
    const r = db
      .prepare(
        'INSERT INTO milestones (type,title,date,url,note,venue_id,project_id,position) VALUES (?,?,?,?,?,?,?,?)',
      )
      .run(...(vals as any), projectId, nextPosition('milestones', projectId));
    return getMilestone(Number(r.lastInsertRowid))!;
  }
  db.prepare('UPDATE milestones SET type=?,title=?,date=?,url=?,note=?,venue_id=? WHERE id=?').run(
    ...(vals as any),
    id,
  );
  return getMilestone(id)!;
}
