import './env.ts';
import { fileURLToPath } from 'node:url';
import express, { type Request } from 'express';
import multer from 'multer';
import { existsSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { db } from './db.ts';
import { UPLOADS_DIR } from './paths.ts';
import { saveUpload, isImage } from './ingest/files.ts';
import { HttpError, intOrNull, intOrThrow, oneOf, route, str, trimmed } from './http.ts';
import {
  createUser, deleteProject, getFile, getItem, getMilestone, getProjectDetail, getVenue, insertFile, listPortfolioFiles,
  listProjects, listUsers, listVenues, ownedProject, renameUser, reorder, requireUser, writeItem, writeMilestone,
  writeProject, writeVenue,
} from './store.ts';
import {
  UNASSIGNED, addLink, appceptionAvailable, appceptionStatus, linksFor, pullProject, removeLink, restoreSkipped, skippedCount, syncAll,
} from './appception.ts';
import { accept, dismiss, draft, inbox, readCvFor, restoreDismissed } from './inbox.ts';
import { startAutoSync, syncNow } from './sync.ts';
import { linkWeb, listWebs, setPinned, setWebStatus, unlinkWeb } from './webs.ts';
import { draftIntro } from './intro.ts';
import { folderAvailable, unfedFolders } from './folders.ts';
import { addIndexFeed, indexAvailable, indexFeedsFor, indexStatus, pullIndexProject, removeFeed } from './notes-index.ts';
import { createPortfolio, deletePortfolio, getPortfolio, listPortfolios, updatePortfolio } from './portfolios.ts';
import { exportHtml, exportMarkdown, exportPdf, findChrome, renderLive } from './export.ts';
import { findClaudeBin } from './claude.ts';
import { deleteLens, listLenses, ownedLens, writeLens } from './lenses.ts';
import { generateEntry, getEntry, listEntriesForProject, saveEntryEdit, setFrozen } from './entries.ts';
import { getTheme, orderedThemes } from '../themes/index.ts';
import { ITEM_TYPES, MILESTONE_TYPES, PROJECT_STATUSES } from '../shared/types.ts';

const app = express();
app.use(express.json({ limit: '10mb' }));

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 80 * 1024 * 1024 } });

/** Which profile is asking. The switcher sends it on every request; there is no login. */
// Iframes and download links can't send headers, so `?user=` is accepted too.
const userIdOf = (req: Request) => intOrNull(req.header('x-user-id') ?? (typeof req.query.user === 'string' ? req.query.user : null));
const currentUser = (req: Request) => requireUser(userIdOf(req));

/** Browsers send multipart filenames as latin1; put the UTF-8 back. */
const cleanName = (name: string) => Buffer.from(name, 'latin1').toString('utf8');

// ---------- users ----------
app.get('/api/users', route(() => listUsers()));

// Which optional sources are configured, so the UI only shows pages for the ones that are.
app.get('/api/integrations', route(() => ({ appception: appceptionAvailable(), notesIndex: indexAvailable(), projectsDir: folderAvailable() })));
app.post('/api/users', route((req) => createUser(trimmed(req.body.name), trimmed(req.body.accent_color))));
app.put('/api/users/:id', route((req) =>
  renameUser(intOrThrow(req.params.id, 'id'), trimmed(req.body.name), trimmed(req.body.accent_color))));

// ---------- projects ----------
app.get('/api/projects', route((req) => listProjects(currentUser(req).id)));

app.post('/api/projects', route((req) => {
  const user = currentUser(req);
  return writeProject(null, user.id, { ...req.body, status: oneOf(req.body.status, PROJECT_STATUSES) });
}));

app.get('/api/projects/:id', route((req) =>
  getProjectDetail(intOrThrow(req.params.id, 'id'), currentUser(req).id)));

app.put('/api/projects/:id', route((req) => {
  const user = currentUser(req);
  return writeProject(intOrThrow(req.params.id, 'id'), user.id, {
    ...req.body,
    status: oneOf(req.body.status, PROJECT_STATUSES),
  });
}));

app.delete('/api/projects/:id', route((req) => {
  deleteProject(intOrThrow(req.params.id, 'id'), currentUser(req).id);
  return { ok: true };
}));

// ---------- items ----------
app.post('/api/projects/:id/items', route((req) => {
  const project = ownedProject(intOrThrow(req.params.id, 'id'), currentUser(req).id);
  return writeItem(null, project.id, { ...req.body, item_type: oneOf(req.body.item_type, ITEM_TYPES) });
}));

app.put('/api/items/:id', route((req) => {
  const user = currentUser(req);
  const item = getItem(intOrThrow(req.params.id, 'id'));
  if (!item) throw new HttpError(404, 'No such item.');
  ownedProject(item.project_id, user.id);
  return writeItem(item.id, item.project_id, { ...req.body, item_type: oneOf(req.body.item_type, ITEM_TYPES) });
}));

app.delete('/api/items/:id', route((req) => {
  const user = currentUser(req);
  const item = getItem(intOrThrow(req.params.id, 'id'));
  if (!item) throw new HttpError(404, 'No such item.');
  ownedProject(item.project_id, user.id);
  db.prepare('DELETE FROM items WHERE id = ?').run(item.id);
  // An imported item that's deleted stays deleted on the next pull.
  if ((item.source === 'appception' || item.source === 'index') && item.source_ref) {
    db.prepare('INSERT OR IGNORE INTO appception_skipped (project_id, source_ref) VALUES (?,?)').run(item.project_id, item.source_ref);
  }
  return { ok: true };
}));

app.put('/api/projects/:id/items/order', route((req) => {
  const project = ownedProject(intOrThrow(req.params.id, 'id'), currentUser(req).id);
  reorder('items', project.id, (req.body.ids as unknown[]).map(Number));
  return { ok: true };
}));

// ---------- library (items across every project) ----------
app.get('/api/library', route((req) => {
  const user = currentUser(req);
  const q = trimmed(req.query.q);
  const type = str(req.query.type);
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  return db
    .prepare(
      `SELECT i.*, p.title AS project_title, f.stored_path, f.mime
         FROM items i
         JOIN projects p ON p.id = i.project_id
         LEFT JOIN files f ON f.id = i.file_id
        WHERE p.user_id = ?
          AND (? = '' OR i.item_type = ?)
          AND (? = '' OR i.title LIKE ? ESCAPE '\\' OR i.body LIKE ? ESCAPE '\\' OR p.title LIKE ? ESCAPE '\\')
        ORDER BY i.created_at DESC, i.id DESC
        LIMIT 300`,
    )
    .all(user.id, type, type, q, like, like, like);
}));

// ---------- portfolios ----------
app.get('/api/themes', route(() => orderedThemes().map((t) => t.meta)));

app.get('/api/portfolios', route((req) => listPortfolios(currentUser(req).id)));

app.post('/api/portfolios', route((req) => createPortfolio(currentUser(req), req.body)));

app.get('/api/portfolios/:id', route((req) => getPortfolio(intOrThrow(req.params.id, 'id'), currentUser(req).id)));

// Saving rebuilds the document from the library, so an empty body is "refresh from the library".
app.put('/api/portfolios/:id', route((req) => updatePortfolio(intOrThrow(req.params.id, 'id'), currentUser(req), req.body ?? {})));

app.delete('/api/portfolios/:id', route((req) => {
  deletePortfolio(intOrThrow(req.params.id, 'id'), currentUser(req).id);
  return { ok: true };
}));

// The live page. `?theme=` previews another look without saving it: same document, different design.
app.get('/api/portfolios/:id/preview', route((req, res) => {
  const user = currentUser(req);
  const p = getPortfolio(intOrThrow(req.params.id, 'id'), user.id);
  const theme = getTheme(str(req.query.theme) || p.theme).meta.slug;
  res
    .type('html')
    // Everything on the page is escaped already; this is a second lock. No scripts, only our own images.
    .set('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'")
    .send(renderLive(p.doc, theme, user.id));
}));

app.get('/api/portfolios/:id/export', route(async (req, res) => {
  const user = currentUser(req);
  const p = getPortfolio(intOrThrow(req.params.id, 'id'), user.id);
  const theme = getTheme(str(req.query.theme) || p.theme).meta.slug;
  const format = str(req.query.format);
  const out =
    format === 'html' ? await exportHtml(p.doc, theme, user.id)
    : format === 'pdf' ? await exportPdf(p.doc, theme, user.id)
    : format === 'md' ? await exportMarkdown(p.doc, user.id)
    : (() => { throw new HttpError(400, 'Choose html, pdf or md.'); })();
  res.type(out.contentType).download(out.path, out.filename);
}));

app.get('/api/capabilities', route(() => ({ pdf: findChrome() !== null, claude: findClaudeBin() !== null })));

// ---------- lenses ----------
app.get('/api/lenses', route((req) => listLenses(currentUser(req).id)));
app.post('/api/lenses', route((req) => writeLens(null, currentUser(req).id, req.body)));
app.put('/api/lenses/:id', route((req) => writeLens(intOrThrow(req.params.id, 'id'), currentUser(req).id, req.body)));
app.delete('/api/lenses/:id', route((req) => {
  deleteLens(intOrThrow(req.params.id, 'id'), currentUser(req).id);
  return { ok: true };
}));

// ---------- entries (generated per project × lens) ----------
app.get('/api/projects/:id/entries', route((req) => {
  const project = ownedProject(intOrThrow(req.params.id, 'id'), currentUser(req).id);
  return listEntriesForProject(project.id);
}));

app.get('/api/projects/:id/entries/:lensId', route((req) => {
  const user = currentUser(req);
  ownedProject(intOrThrow(req.params.id, 'id'), user.id);
  ownedLens(intOrThrow(req.params.lensId, 'lensId'), user.id);
  const row = getEntry(Number(req.params.id), Number(req.params.lensId));
  return row ?? null;
}));

app.post('/api/projects/:id/entries/:lensId/generate', route(async (req) => {
  const user = currentUser(req);
  const projectId = intOrThrow(req.params.id, 'id');
  const lensId = intOrThrow(req.params.lensId, 'lensId');
  ownedProject(projectId, user.id);
  ownedLens(lensId, user.id);
  return generateEntry(projectId, lensId, user.id, trimmed(req.body?.instruction));
}));

app.put('/api/projects/:id/entries/:lensId', route((req) => {
  const user = currentUser(req);
  const projectId = intOrThrow(req.params.id, 'id');
  const lensId = intOrThrow(req.params.lensId, 'lensId');
  ownedLens(lensId, user.id);
  return saveEntryEdit(projectId, lensId, user.id, req.body ?? {});
}));

app.post('/api/projects/:id/entries/:lensId/freeze', route((req) => {
  const user = currentUser(req);
  const projectId = intOrThrow(req.params.id, 'id');
  const lensId = intOrThrow(req.params.lensId, 'lensId');
  ownedLens(lensId, user.id);
  return setFrozen(projectId, lensId, user.id, req.body?.frozen !== false);
}));

// ---------- Appception (read-only) ----------
// Appception has no notion of users, so its library is the main profile's. Other profiles don't see it.
function appceptionUser(req: Request) {
  const user = currentUser(req);
  if (!user.is_default) throw new HttpError(403, "Appception's library belongs to the main profile.");
  return user;
}

app.get('/api/appception', route((req) => appceptionStatus(appceptionUser(req).id)));

app.get('/api/projects/:id/appception', route((req) => {
  const user = currentUser(req);
  const project = ownedProject(intOrThrow(req.params.id, 'id'), user.id);
  if (!user.is_default || !appceptionAvailable()) return { enabled: false, links: [], skipped: 0 };
  return { enabled: true, links: linksFor(project.id), skipped: skippedCount(project.id) };
}));

app.post('/api/projects/:id/appception-links', route((req) => {
  const project = ownedProject(intOrThrow(req.params.id, 'id'), appceptionUser(req).id);
  addLink(project.id, trimmed(req.body.appception_project));
  return linksFor(project.id);
}));

app.delete('/api/appception-links/:id', route((req) => {
  removeLink(intOrThrow(req.params.id, 'id'), appceptionUser(req).id);
  return { ok: true };
}));

app.post('/api/projects/:id/appception-pull', route((req) =>
  pullProject(ownedProject(intOrThrow(req.params.id, 'id'), appceptionUser(req).id).id)));

app.post('/api/projects/:id/appception-restore', route((req) =>
  ({ restored: restoreSkipped(ownedProject(intOrThrow(req.params.id, 'id'), appceptionUser(req).id).id) })));

// Pull every linked project at once.
app.post('/api/appception/pull-all', route((req) => syncAll(appceptionUser(req).id)));

app.post('/api/appception/adopt', route((req) => {
  const user = appceptionUser(req);
  const name = trimmed(req.body.appception_project);
  const project = name === UNASSIGNED
    ? writeProject(null, user.id, { title: 'General application writing', kind: 'general', status: 'developing' })
    : writeProject(null, user.id, { title: name, status: 'developing' });
  try {
    addLink(project.id, name);
  } catch (e) {
    deleteProject(project.id, user.id); // don't leave an empty project behind if the name was bad
    throw e;
  }
  return { project, pulled: pullProject(project.id) };
}));

// ---------- milestones ----------
app.post('/api/projects/:id/milestones', route((req) => {
  const user = currentUser(req);
  const project = ownedProject(intOrThrow(req.params.id, 'id'), user.id);
  const venueId = intOrNull(req.body.venue_id);
  if (venueId != null && getVenue(venueId)?.user_id !== user.id) throw new HttpError(400, 'No such venue.');
  return writeMilestone(null, project.id, {
    ...req.body,
    type: oneOf(req.body.type, MILESTONE_TYPES),
    venue_id: venueId,
  });
}));

app.put('/api/milestones/:id', route((req) => {
  const user = currentUser(req);
  const m = getMilestone(intOrThrow(req.params.id, 'id'));
  if (!m) throw new HttpError(404, 'No such milestone.');
  ownedProject(m.project_id, user.id);
  const venueId = intOrNull(req.body.venue_id);
  if (venueId != null && getVenue(venueId)?.user_id !== user.id) throw new HttpError(400, 'No such venue.');
  return writeMilestone(m.id, m.project_id, { ...req.body, type: oneOf(req.body.type, MILESTONE_TYPES), venue_id: venueId });
}));

app.delete('/api/milestones/:id', route((req) => {
  const user = currentUser(req);
  const m = getMilestone(intOrThrow(req.params.id, 'id'));
  if (!m) throw new HttpError(404, 'No such milestone.');
  ownedProject(m.project_id, user.id);
  db.prepare('DELETE FROM milestones WHERE id = ?').run(m.id);
  return { ok: true };
}));

// ---------- venues ----------
app.get('/api/venues', route((req) => listVenues(currentUser(req).id)));

app.post('/api/venues', route((req) => writeVenue(null, currentUser(req).id, req.body)));

app.put('/api/venues/:id', route((req) => writeVenue(intOrThrow(req.params.id, 'id'), currentUser(req).id, req.body)));

app.delete('/api/venues/:id', route((req) => {
  const user = currentUser(req);
  const venue = getVenue(intOrThrow(req.params.id, 'id'));
  if (!venue || venue.user_id !== user.id) throw new HttpError(404, 'No such venue.');
  db.prepare('DELETE FROM venues WHERE id = ?').run(venue.id);
  if (venue.logo_file_id) removeFile(venue.logo_file_id);
  return { ok: true };
}));

// ---------- files ----------
function removeFile(id: number) {
  const file = getFile(id);
  if (!file) return;
  db.prepare('DELETE FROM files WHERE id = ?').run(id);
  const path = resolve(UPLOADS_DIR, file.stored_path);
  if (path.startsWith(UPLOADS_DIR) && existsSync(path)) unlinkSync(path);
}

async function storeUpload(req: Request, scope: 'project' | 'portfolio', projectId: number | null, label = '') {
  const user = currentUser(req);
  const f = req.file;
  if (!f) throw new HttpError(400, 'No file was received.');
  const name = cleanName(f.originalname);
  const saved = await saveUpload(f.buffer, name, f.mimetype);
  return insertFile({
    user_id: user.id,
    scope,
    project_id: projectId,
    original_name: name,
    stored_path: saved.storedPath,
    mime: f.mimetype,
    bytes: f.size,
    extracted_text: saved.extractedText,
    label,
  });
}

// Attach a file to a project. It becomes an item so it can be ordered and captioned alongside pasted text.
app.post('/api/projects/:id/upload', upload.single('file'), route(async (req) => {
  const project = ownedProject(intOrThrow(req.params.id, 'id'), currentUser(req).id);
  const file = await storeUpload(req, 'project', project.id);
  const requested = str(req.body.item_type);
  const item = writeItem(null, project.id, {
    item_type: (ITEM_TYPES as readonly string[]).includes(requested)
      ? requested
      : isImage(file.mime) ? 'image' : 'document',
    title: trimmed(req.body.title) || file.original_name.replace(/\.[^.]+$/, ''),
    body: file.extracted_text,
    file_id: file.id,
    caption: trimmed(req.body.caption),
    credit: trimmed(req.body.credit),
  });
  return { file, item };
}));

// CV, resume, headshot, bio: yours as a whole, not any one project's.
app.get('/api/portfolio-files', route((req) => listPortfolioFiles(currentUser(req).id)));

app.post('/api/portfolio-files', upload.single('file'), route((req) =>
  storeUpload(req, 'portfolio', null, trimmed(req.body.label))));

app.put('/api/files/:id', route((req) => {
  const user = currentUser(req);
  const file = getFile(intOrThrow(req.params.id, 'id'));
  if (!file || file.user_id !== user.id) throw new HttpError(404, 'No such file.');
  db.prepare('UPDATE files SET label = ? WHERE id = ?').run(trimmed(req.body.label), file.id);
  return getFile(file.id);
}));

app.delete('/api/files/:id', route((req) => {
  const user = currentUser(req);
  const file = getFile(intOrThrow(req.params.id, 'id'));
  if (!file || file.user_id !== user.id) throw new HttpError(404, 'No such file.');
  removeFile(file.id);
  return { ok: true };
}));

app.post('/api/venues/:id/logo', upload.single('file'), route(async (req) => {
  const user = currentUser(req);
  const venue = getVenue(intOrThrow(req.params.id, 'id'));
  if (!venue || venue.user_id !== user.id) throw new HttpError(404, 'No such venue.');
  if (!req.file || !isImage(req.file.mimetype)) throw new HttpError(400, 'A logo has to be an image.');
  const file = await storeUpload(req, 'portfolio', null, 'logo');
  const old = venue.logo_file_id;
  db.prepare('UPDATE venues SET logo_file_id = ? WHERE id = ?').run(file.id, venue.id);
  if (old) removeFile(old);
  return getVenue(venue.id);
}));

// Uploaded images and logos are served straight off disk.
app.use('/files', express.static(UPLOADS_DIR, { fallthrough: false, index: false, maxAge: '1h' }));

// ---------- the writer's other apps, through the notes index ----------
app.get('/api/notes-index', route((req) => indexStatus(appceptionUser(req).id)));

app.get('/api/projects/:id/index-feeds', route((req) => {
  const user = currentUser(req);
  const project = ownedProject(intOrThrow(req.params.id, 'id'), user.id);
  return user.is_default ? indexFeedsFor(project.id) : [];
}));

app.post('/api/projects/:id/index-feeds', route((req) => {
  const project = ownedProject(intOrThrow(req.params.id, 'id'), appceptionUser(req).id);
  addIndexFeed(project.id, trimmed(req.body.container));
  return pullIndexProject(project.id);
}));

app.post('/api/projects/:id/index-pull', route((req) =>
  pullIndexProject(ownedProject(intOrThrow(req.params.id, 'id'), appceptionUser(req).id).id)));

app.delete('/api/feeds/:id', route((req) => {
  removeFeed(intOrThrow(req.params.id, 'id'), appceptionUser(req).id);
  return { ok: true };
}));

// ---------- app folders, for the Tech portfolio ----------
app.get('/api/folders', route((req) => (appceptionUser(req), unfedFolders())));

// ---------- webs: the writer's recurring ideas ----------
app.get('/api/webs', route((req) => listWebs(appceptionUser(req).id)));

app.put('/api/webs/:id', route((req) => {
  setWebStatus(intOrThrow(req.params.id, 'id'), appceptionUser(req).id, req.body.status);
  return listWebs(currentUser(req).id);
}));

app.put('/api/web-passages/:id', route((req) => {
  setPinned(intOrThrow(req.params.id, 'id'), appceptionUser(req).id, req.body.pinned === true);
  return listWebs(currentUser(req).id);
}));

app.post('/api/webs/:id/projects', route((req) => {
  const user = appceptionUser(req);
  linkWeb(intOrThrow(req.body.project_id, 'project_id'), intOrThrow(req.params.id, 'id'), user.id);
  return listWebs(user.id);
}));

app.delete('/api/webs/:id/projects/:projectId', route((req) => {
  const user = appceptionUser(req);
  unlinkWeb(intOrThrow(req.params.projectId, 'projectId'), intOrThrow(req.params.id, 'id'), user.id);
  return listWebs(user.id);
}));

// Drafts an introduction from the portfolio's projects and the ideas running through them. Saves nothing.
app.post('/api/portfolios/:id/draft-intro', route(async (req) =>
  draftIntro(intOrThrow(req.params.id, 'id'), currentUser(req).id)));

// ---------- what's new ----------
app.get('/api/inbox', route((req) => inbox(currentUser(req))));

app.post('/api/inbox/sync', route((req) => {
  const user = currentUser(req);
  if (user.is_default) syncNow(true);
  return inbox(user);
}));

app.post('/api/inbox/dismiss', route((req) => {
  const user = currentUser(req);
  dismiss(user.id, trimmed(req.body.key));
  return inbox(user);
}));

app.post('/api/inbox/restore', route((req) => {
  const user = currentUser(req);
  restoreDismissed(user.id);
  return inbox(user);
}));

// The one inbox action that calls Claude, and only when asked.
app.post('/api/inbox/draft', route(async (req) => {
  const user = currentUser(req);
  await draft(user.id, trimmed(req.body.key));
  return inbox(user);
}));

app.post('/api/inbox/read-cv', route(async (req) => {
  const user = currentUser(req);
  await readCvFor(user.id, trimmed(req.body.key));
  return inbox(user);
}));

app.post('/api/inbox/accept', route((req) => {
  const user = currentUser(req);
  accept(user.id, trimmed(req.body.key), req.body.fields ?? {});
  return inbox(user);
}));

// ---------- static app + errors ----------
app.get('/api/status', (_req, res) => res.json({ ok: true }));

const dist = fileURLToPath(new URL('../dist', import.meta.url));
if (process.env.NODE_ENV === 'production' && existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^(?!\/(api|files)\/).*/, (_req, res) => res.sendFile(`${dist}/index.html`));
}

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  // Errors from express.static (404 for a missing file, 403 for a traversal attempt) carry their own status.
  const carried = (err as { status?: unknown } | null)?.status;
  const status =
    err instanceof HttpError ? err.status
    : err instanceof multer.MulterError ? 400
    : typeof carried === 'number' && carried >= 400 && carried < 500 ? carried
    : 500;
  if (status === 500) console.error(err);
  const message =
    err instanceof HttpError || err instanceof multer.MulterError ? err.message
    : status === 404 ? 'Not found.'
    : status === 403 ? 'Forbidden.'
    : status === 500 ? 'Something went wrong.'
    : err instanceof Error ? err.message : 'Something went wrong.';
  res.status(status).json({ error: message });
});

const port = Number(process.env.PORT ?? 4479);
app.listen(port, '127.0.0.1', () => {
  console.log(`Portfolio on http://127.0.0.1:${port}`);
  startAutoSync();
});
