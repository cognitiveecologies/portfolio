import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DATA_DIR, UPLOADS_DIR } from './paths.ts';

const path = process.env.PORTFOLIO_DB ?? join(DATA_DIR, 'portfolio.db');
mkdirSync(dirname(path), { recursive: true });
mkdirSync(UPLOADS_DIR, { recursive: true });

export const db = new DatabaseSync(path);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    accent_color TEXT NOT NULL DEFAULT '#c2703d',
    is_default INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scope TEXT NOT NULL DEFAULT 'project',
    project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
    original_name TEXT NOT NULL,
    stored_path TEXT NOT NULL,
    mime TEXT NOT NULL DEFAULT '',
    bytes INTEGER NOT NULL DEFAULT 0,
    extracted_text TEXT NOT NULL DEFAULT '',
    label TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    slug TEXT NOT NULL DEFAULT '',
    subtitle TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'developing',
    started_at TEXT NOT NULL DEFAULT '',
    completed_at TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    item_type TEXT NOT NULL DEFAULT 'work',
    title TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '',
    file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
    caption TEXT NOT NULL DEFAULT '',
    credit TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'manual',
    source_ref TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS venues (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    url TEXT NOT NULL DEFAULT '',
    logo_file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS milestones (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    venue_id INTEGER REFERENCES venues(id) ON DELETE SET NULL,
    type TEXT NOT NULL DEFAULT 'published',
    title TEXT NOT NULL DEFAULT '',
    date TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Which Appception project name(s) feed a Portfolio project. Many-to-many: one Appception name can
  -- feed several Portfolio projects, and a Portfolio project can draw on several names.
  CREATE TABLE IF NOT EXISTS appception_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    appception_project TEXT NOT NULL,
    last_pulled_at TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (project_id, appception_project)
  );

  -- Imported items the user deleted, so the next pull doesn't bring them back.
  CREATE TABLE IF NOT EXISTS appception_skipped (
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    source_ref TEXT NOT NULL,
    PRIMARY KEY (project_id, source_ref)
  );

  -- What feeds a project: a named collection in another app (for now, an Appception project name). Many-to-many.
  -- Confirmed once, then synced without asking. Replaces appception_links, whose rows are moved here below.
  CREATE TABLE IF NOT EXISTS feeds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    source TEXT NOT NULL,
    container TEXT NOT NULL,
    last_synced_at TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (project_id, source, container)
  );

  -- One row per source app: what its files looked like when last read, and what the last sync that changed anything did.
  CREATE TABLE IF NOT EXISTS sync_state (
    source TEXT PRIMARY KEY,
    fingerprint TEXT NOT NULL DEFAULT '',
    checked_at TEXT NOT NULL DEFAULT '',
    last_change TEXT NOT NULL DEFAULT ''
  );

  -- What the person has decided about a proposal in "What's new". Proposals themselves are worked out fresh each
  -- time from the library; only a dismissal, or a draft waiting to be accepted, needs remembering.
  CREATE TABLE IF NOT EXISTS inbox_state (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    status TEXT NOT NULL,
    payload TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, key)
  );

  -- Webs: the named collections of ideas the writer keeps in another app (from the notes index), copied word for word. A web
  -- only ever speaks for a project once the person has accepted it for that project, and only quotes what they have pinned.
  CREATE TABLE IF NOT EXISTS webs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source_ref TEXT NOT NULL,
    name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (user_id, source_ref)
  );
  CREATE TABLE IF NOT EXISTS web_passages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    web_id INTEGER NOT NULL REFERENCES webs(id) ON DELETE CASCADE,
    source_ref TEXT NOT NULL,
    text TEXT NOT NULL,
    date TEXT NOT NULL DEFAULT '',
    pinned INTEGER NOT NULL DEFAULT 0,
    UNIQUE (web_id, source_ref)
  );
  CREATE TABLE IF NOT EXISTS project_webs (
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    web_id INTEGER NOT NULL REFERENCES webs(id) ON DELETE CASCADE,
    PRIMARY KEY (project_id, web_id)
  );
  -- How close each web's passages are in meaning to a project's own material, worked out at sync time from the notes index's vectors.
  CREATE TABLE IF NOT EXISTS web_suggestions (
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    web_id INTEGER NOT NULL REFERENCES webs(id) ON DELETE CASCADE,
    score REAL NOT NULL,
    PRIMARY KEY (project_id, web_id)
  );

  CREATE TABLE IF NOT EXISTS portfolios (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    lens TEXT NOT NULL DEFAULT '',
    intro TEXT NOT NULL DEFAULT '',
    theme TEXT NOT NULL DEFAULT 'editorial',
    project_ids TEXT NOT NULL DEFAULT '[]',
    doc_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- An angle a portfolio is written for: creative writing, academic, art-science, or one of your own.
  CREATE TABLE IF NOT EXISTS lenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL COLLATE NOCASE,
    description TEXT NOT NULL DEFAULT '',
    audience_notes TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (user_id, name)
  );

  -- The write-up of one project for one lens. Frozen means finished: it is reused as it is and never regenerated.
  CREATE TABLE IF NOT EXISTS entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    lens_id INTEGER NOT NULL REFERENCES lenses(id) ON DELETE CASCADE,
    doc_json TEXT NOT NULL,
    flags_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'draft',
    instruction TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (project_id, lens_id)
  );

  CREATE INDEX IF NOT EXISTS idx_projects_user ON projects(user_id);
  CREATE INDEX IF NOT EXISTS idx_items_project ON items(project_id);
  CREATE INDEX IF NOT EXISTS idx_files_user ON files(user_id);
  CREATE INDEX IF NOT EXISTS idx_files_project ON files(project_id);
  CREATE INDEX IF NOT EXISTS idx_milestones_project ON milestones(project_id);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_items_source ON items(project_id, source, source_ref)
    WHERE source_ref <> '';
`);

// Where an imported item came from (JSON: application, type, audience, written_at, outcome, source_hash).
if (!(db.prepare('PRAGMA table_info(items)').all() as { name: string }[]).some((c) => c.name === 'source_meta')) {
  db.exec("ALTER TABLE items ADD COLUMN source_meta TEXT NOT NULL DEFAULT ''");
}

// Links made before feeds existed move across once; the old rows are cleared so an unlinked feed can't come back.
db.exec('BEGIN');
try {
  db.exec(`INSERT OR IGNORE INTO feeds (project_id, source, container, last_synced_at, created_at)
             SELECT project_id, 'appception', appception_project, last_pulled_at, created_at FROM appception_links`);
  db.exec('DELETE FROM appception_links');
  db.exec('COMMIT');
} catch (e) {
  db.exec('ROLLBACK');
  throw e;
}

// Starter lenses are added once per profile, so deleting one doesn't bring it back.
if (!(db.prepare('PRAGMA table_info(users)').all() as { name: string }[]).some((c) => c.name === 'lenses_seeded')) {
  db.exec('ALTER TABLE users ADD COLUMN lenses_seeded INTEGER NOT NULL DEFAULT 0');
}

// The Tech lens was added after lenses_seeded already existed for some profiles, so it gets its own one-time flag.
if (!(db.prepare('PRAGMA table_info(users)').all() as { name: string }[]).some((c) => c.name === 'tech_lens_seeded')) {
  db.exec('ALTER TABLE users ADD COLUMN tech_lens_seeded INTEGER NOT NULL DEFAULT 0');
}

// One profile to start with. A second is added from the user menu, so nobody's
// name gets guessed for them.
const count = db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number };
if (count.n === 0) {
  db.prepare('INSERT INTO users (name, slug, accent_color, is_default) VALUES (?,?,?,1)').run(
    'Me',
    'me',
    '#c2703d',
  );
}
