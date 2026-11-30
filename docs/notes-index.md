# The optional notes index

Portfolio can read your own writing from other apps through a single SQLite file, set with
`NOTES_INDEX_DB`. Nothing in this repo builds that file: it is meant for people who already
keep a searchable index of their notes, or who want to write a small exporter for one. Without
it, the **Webs** page and the "fed by" panel on project pages stay hidden.

Portfolio opens the file read-only (`PRAGMA query_only`), and the tests check that pulling
leaves it byte-for-byte unchanged.

## Tables

```sql
-- One row per passage.
CREATE TABLE items (
  id    INTEGER PRIMARY KEY,
  app   TEXT,   -- which app it came from, e.g. 'notebook'
  kind  TEXT,   -- what it is in that app, e.g. 'note', 'idea', 'thread'
  ref   TEXT,   -- the app's own id for it
  voice TEXT,   -- 'mine' for your own words; anything else ('condensed', 'quoted'...) is ignored
  title TEXT,
  text  TEXT,
  place TEXT,
  date  TEXT    -- ISO date, or NULL
);

-- Named collections: boards, notebooks, chapters. kind = 'web' marks a collection of
-- recurring ideas, which appears on the Webs page.
CREATE TABLE containers (id INTEGER PRIMARY KEY, app TEXT, kind TEXT, ref TEXT, name TEXT);
CREATE TABLE item_container (item_id INTEGER, container_id INTEGER);

-- Optional. Unit-length float32 embeddings, one per item. Used to suggest which webs run
-- through which projects; without it there are simply no suggestions.
CREATE TABLE vectors (item_id INTEGER PRIMARY KEY, hash TEXT, vec BLOB);
```

If an Appception library is indexed too, its passages should use `app = 'appception'` and
`ref` = the Appception document id (or `<id>#<n>` for chunks), so their vectors line up with
documents Portfolio pulled directly.

## Settings

- `NOTES_INDEX_APPS="notebook=Notebook,board=Idea board"` limits which apps may feed a
  project, and names them in the UI. Unset, every app in the index may.
- A `config.json` beside the database with `{ "privateTerms": ["a phrase"] }` keeps any
  passage containing one of those phrases out of Portfolio, and starts any web whose name
  contains one as excluded. The same list is applied to files read from `PROJECTS_DIR`.
