import { useCallback, useEffect, useState } from 'react';
import {
  ITEM_TYPES, MILESTONE_TYPES, PROJECT_STATUSES,
  type Item, type ItemType, type Milestone, type MilestoneType, type ProjectDetail, type ProjectStatus, type StoredFile,
} from '../../shared/types.ts';
import { api, countWords, fileUrl, upload } from './api.ts';
import { go } from './App.tsx';
import { IndexFeeds } from './IndexFeeds.tsx';
import { DropZone, Empty, ErrorBanner, Field, ITEM_LABEL, MILESTONE_LABEL, Modal, STATUS_LABEL, describePull } from './ui.tsx';
import type { PullResult } from '../../shared/types.ts';
import { Entries } from './Entries.tsx';

type VenueRow = { id: number; name: string; logo_path: string | null };

export function ProjectView({ id }: { id: number }) {
  const [p, setP] = useState<ProjectDetail | null>(null);
  const [venues, setVenues] = useState<VenueRow[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [editingItem, setEditingItem] = useState<Partial<Item> | null>(null);
  const [editingMile, setEditingMile] = useState<Partial<Milestone> | null>(null);
  const [details, setDetails] = useState(false);
  const [ap, setAp] = useState<{ enabled: boolean; links: { id: number; appception_project: string; last_pulled_at: string }[]; skipped: number } | null>(null);
  const [apNote, setApNote] = useState('');

  const load = useCallback(async () => {
    try {
      const [proj, v, a] = await Promise.all([
        api<ProjectDetail>(`/projects/${id}`), api<VenueRow[]>('/venues'), api<NonNullable<typeof ap>>(`/projects/${id}/appception`),
      ]);
      setP(proj); setVenues(v); setAp(a); setError('');
    } catch (e) { setError((e as Error).message); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  const guard = async (fn: () => Promise<unknown>) => {
    try { await fn(); await load(); } catch (e) { setError((e as Error).message); }
  };

  async function uploadFile(file: File) {
    setBusy(true);
    await guard(() => upload(`/projects/${id}/upload`, file));
    setBusy(false);
  }

  async function move(item: Item, dir: -1 | 1) {
    if (!p) return;
    const ids = p.items.map((i) => i.id);
    const from = ids.indexOf(item.id);
    const to = from + dir;
    if (to < 0 || to >= ids.length) return;
    [ids[from], ids[to]] = [ids[to], ids[from]];
    await guard(() => api(`/projects/${id}/items/order`, { method: 'PUT', body: { ids } }));
  }

  if (!p) return error ? <ErrorBanner error={error} /> : null;

  const fileById = new Map<number, StoredFile>(p.files.map((f) => [f.id, f]));
  const venueById = new Map(venues.map((v) => [v.id, v]));

  return (
    <>
      <button className="back" onClick={() => go('/projects')}>← All projects</button>
      <div className="pagehead">
        <div>
          <span className={`pill ${p.status}`}>{STATUS_LABEL[p.status]}</span>
          <h1 style={{ marginTop: 10 }}>{p.title}</h1>
          {p.subtitle && <p className="lede">{p.subtitle}</p>}
          <div className="faint" style={{ marginTop: 8 }}>
            {[p.kind, p.started_at && `began ${p.started_at}`, p.completed_at && `finished ${p.completed_at}`].filter(Boolean).join(' · ')}
          </div>
        </div>
        <button className="btn" onClick={() => setDetails(true)}>Edit details</button>
      </div>
      <ErrorBanner error={error} />

      {p.summary && (
        <div className="panel" style={{ marginBottom: 8 }}>
          <div className="eyebrow" style={{ marginBottom: 8 }}>In your words</div>
          <div style={{ whiteSpace: 'pre-wrap', fontFamily: 'var(--serif)', fontSize: 17 }}>{p.summary}</div>
        </div>
      )}

      <section className="section">
        <div className="spread">
          <h2>Material <span className="faint" style={{ fontSize: 15 }}>{p.items.length}</span></h2>
          <button className="btn" onClick={() => setEditingItem({ item_type: 'work' })}>Paste text</button>
        </div>
        <div className="stack">
          <DropZone busy={busy} label="Drop files here — the piece itself, images, mood boards, pitch decks, PDFs, Word docs" onFile={uploadFile} />
          {p.items.length === 0 ? (
            <Empty title="Nothing attached yet">
              <p>Add the work itself, then anything that supports it. PDFs and Word files have their text pulled out so it can be quoted later.</p>
            </Empty>
          ) : (
            <div className="items">
              {p.items.map((it, i) => {
                const file = it.file_id ? fileById.get(it.file_id) : undefined;
                const isImg = file?.mime.startsWith('image/');
                return (
                  <div className="item" key={it.id}>
                    {isImg && file
                      ? <img className="thumb" src={fileUrl(file.stored_path)} alt={it.caption || it.title} />
                      : <div className="thumb">{ITEM_LABEL[it.item_type]}</div>}
                    <div>
                      <div className="eyebrow">{ITEM_LABEL[it.item_type]}{it.source !== 'manual' ? ` · from ${it.source}` : ''}</div>
                      <h3>{it.title || 'Untitled'}</h3>
                      {it.body && <div className="excerpt">{it.body}</div>}
                      <div className="faint" style={{ fontSize: 12, marginTop: 6 }}>
                        {[it.body && `${countWords(it.body).toLocaleString()} words`, it.credit && `credit: ${it.credit}`, file?.original_name].filter(Boolean).join(' · ')}
                      </div>
                      {it.caption && <div className="dim" style={{ marginTop: 4, fontSize: 13 }}>{it.caption}</div>}
                    </div>
                    <div className="actions">
                      <button className="btn small ghost" disabled={i === 0} onClick={() => move(it, -1)} aria-label="Move up">↑</button>
                      <button className="btn small ghost" disabled={i === p.items.length - 1} onClick={() => move(it, 1)} aria-label="Move down">↓</button>
                      <button className="btn small ghost" onClick={() => setEditingItem(it)}>Edit</button>
                      <button className="btn small ghost danger" onClick={() => confirm(`Delete "${it.title || 'Untitled'}"?`) && guard(() => api(`/items/${it.id}`, { method: 'DELETE' }))}>Delete</button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {ap?.enabled && (
        <section className="section">
          <div className="spread">
            <h2>From Appception</h2>
            <div className="row">
              <button className="btn small ghost" onClick={() => go('/appception')}>{ap.links.length ? 'Manage links' : 'Link a project'}</button>
              {ap.links.length > 0 && (
                <button className="btn small" onClick={() => guard(async () => setApNote(describePull(await api<PullResult>(`/projects/${id}/appception-pull`, { method: 'POST', body: {} })) + '.'))}>
                  Pull writing now
                </button>
              )}
            </div>
          </div>
          <div className="panel">
            {ap.links.length === 0
              ? <span className="dim">Not linked. Link an Appception project and its writing comes across here.</span>
              : <span className="dim">Pulling from {ap.links.map((l) => `“${l.appception_project}”`).join(' and ')}. Imported items are marked “from appception” above; edit them freely — a later pull won't overwrite your edits.</span>}
            {apNote && <div style={{ marginTop: 10 }}>{apNote}</div>}
            {ap.skipped > 0 && (
              <div style={{ marginTop: 10 }}>
                <span className="faint">{ap.skipped} imported {ap.skipped === 1 ? 'item was' : 'items were'} deleted here and won't come back. </span>
                <button className="btn small ghost" onClick={() => guard(async () => { await api(`/projects/${id}/appception-restore`, { method: 'POST', body: {} }); setApNote('Removed items will return on the next pull.'); })}>Allow them back</button>
              </div>
            )}
          </div>
        </section>
      )}

      <IndexFeeds projectId={id} onPulled={load} />

      <Entries projectId={id} />

      <section className="section">
        <div className="spread">
          <h2>Publication & recognition <span className="faint" style={{ fontSize: 15 }}>{p.milestones.length}</span></h2>
          <button className="btn" onClick={() => setEditingMile({ type: 'published' })}>Add milestone</button>
        </div>
        {p.milestones.length === 0 ? (
          <Empty title="No milestones yet"><p>Where it was published, shown, shortlisted or funded. These are the facts portfolios are allowed to state.</p></Empty>
        ) : (
          <div className="miles">
            {p.milestones.map((m) => {
              const v = m.venue_id ? venueById.get(m.venue_id) : undefined;
              return (
                <div className="mile" key={m.id}>
                  <div><div className="type">{MILESTONE_LABEL[m.type]}</div><div className="faint" style={{ fontSize: 13 }}>{m.date}</div></div>
                  {v?.logo_path ? <img className="logo" src={fileUrl(v.logo_path)} alt="" /> : <span />}
                  <div>
                    <div>{m.title || v?.name || '—'}</div>
                    <div className="faint" style={{ fontSize: 13 }}>{[m.title && v?.name, m.note].filter(Boolean).join(' · ')}</div>
                  </div>
                  <div className="row">
                    <button className="btn small ghost" onClick={() => setEditingMile(m)}>Edit</button>
                    <button className="btn small ghost danger" onClick={() => confirm('Delete this milestone?') && guard(() => api(`/milestones/${m.id}`, { method: 'DELETE' }))}>Delete</button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="section">
        <button className="btn ghost danger" onClick={() => confirm(`Delete "${p.title}" and everything attached to it? This can't be undone.`) && guard(async () => { await api(`/projects/${id}`, { method: 'DELETE' }); go('/projects'); })}>
          Delete this project
        </button>
      </section>

      {details && <DetailsModal p={p} onClose={() => setDetails(false)} onSaved={() => { setDetails(false); void load(); }} />}
      {editingItem && <ItemModal projectId={id} item={editingItem} onClose={() => setEditingItem(null)} onSaved={() => { setEditingItem(null); void load(); }} />}
      {editingMile && <MilestoneModal projectId={id} m={editingMile} venues={venues} onClose={() => setEditingMile(null)} onSaved={() => { setEditingMile(null); void load(); }} />}
    </>
  );
}

function DetailsModal({ p, onClose, onSaved }: { p: ProjectDetail; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ title: p.title, subtitle: p.subtitle, kind: p.kind, status: p.status, started_at: p.started_at, completed_at: p.completed_at, summary: p.summary });
  const [error, setError] = useState('');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  async function save() {
    try { await api(`/projects/${p.id}`, { method: 'PUT', body: f }); onSaved(); } catch (e) { setError((e as Error).message); }
  }
  return (
    <Modal title="Project details" onClose={onClose}>
      <div className="stack">
        <ErrorBanner error={error} />
        <Field label="Title"><input value={f.title} onChange={set('title')} /></Field>
        <Field label="One-line description"><input value={f.subtitle} onChange={set('subtitle')} /></Field>
        <div className="grid2">
          <Field label="Kind of work"><input value={f.kind} onChange={set('kind')} /></Field>
          <Field label="Status">
            <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as ProjectStatus })}>
              {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </select>
          </Field>
          <Field label="Started"><input placeholder="2024, or Mar 2024" value={f.started_at} onChange={set('started_at')} /></Field>
          <Field label="Finished"><input placeholder="leave blank if ongoing" value={f.completed_at} onChange={set('completed_at')} /></Field>
        </div>
        <Field label="What it is, in your own words">
          <textarea rows={6} value={f.summary} onChange={set('summary')} />
        </Field>
      </div>
      <div className="foot">
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!f.title.trim()} onClick={save}>Save</button>
      </div>
    </Modal>
  );
}

function ItemModal({ projectId, item, onClose, onSaved }: { projectId: number; item: Partial<Item>; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    item_type: (item.item_type ?? 'work') as ItemType, title: item.title ?? '', body: item.body ?? '',
    caption: item.caption ?? '', credit: item.credit ?? '', file_id: item.file_id ?? null,
  });
  const [error, setError] = useState('');
  async function save() {
    try {
      if (item.id) await api(`/items/${item.id}`, { method: 'PUT', body: f });
      else await api(`/projects/${projectId}/items`, { body: f });
      onSaved();
    } catch (e) { setError((e as Error).message); }
  }
  return (
    <Modal title={item.id ? 'Edit item' : 'Paste text'} onClose={onClose}>
      <div className="stack">
        <ErrorBanner error={error} />
        <div className="grid2">
          <Field label="What is it?">
            <select value={f.item_type} onChange={(e) => setF({ ...f, item_type: e.target.value as ItemType })}>
              {ITEM_TYPES.map((t) => <option key={t} value={t}>{ITEM_LABEL[t]}</option>)}
            </select>
          </Field>
          <Field label="Title"><input autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        </div>
        <Field label={f.item_type === 'image' || f.item_type === 'moodboard' ? 'Description (optional)' : 'Text'}>
          <textarea rows={12} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} />
        </Field>
        {f.body && <div className="faint" style={{ fontSize: 12, marginTop: -8 }}>{countWords(f.body).toLocaleString()} words</div>}
        <div className="grid2">
          <Field label="Caption"><input value={f.caption} onChange={(e) => setF({ ...f, caption: e.target.value })} /></Field>
          <Field label="Credit"><input value={f.credit} onChange={(e) => setF({ ...f, credit: e.target.value })} /></Field>
        </div>
      </div>
      <div className="foot">
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!f.title.trim() && !f.body.trim()} onClick={save}>Save</button>
      </div>
    </Modal>
  );
}

function MilestoneModal({ projectId, m, venues, onClose, onSaved }: { projectId: number; m: Partial<Milestone>; venues: VenueRow[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    type: (m.type ?? 'published') as MilestoneType, title: m.title ?? '', date: m.date ?? '',
    url: m.url ?? '', note: m.note ?? '', venue_id: m.venue_id ?? null,
  });
  const [error, setError] = useState('');
  async function save() {
    try {
      if (m.id) await api(`/milestones/${m.id}`, { method: 'PUT', body: f });
      else await api(`/projects/${projectId}/milestones`, { body: f });
      onSaved();
    } catch (e) { setError((e as Error).message); }
  }
  return (
    <Modal title={m.id ? 'Edit milestone' : 'Add milestone'} onClose={onClose}>
      <div className="stack">
        <ErrorBanner error={error} />
        <div className="grid2">
          <Field label="What happened?">
            <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as MilestoneType })}>
              {MILESTONE_TYPES.map((t) => <option key={t} value={t}>{MILESTONE_LABEL[t]}</option>)}
            </select>
          </Field>
          <Field label="When"><input placeholder="2025, or Mar 2025" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        </div>
        <Field label="Where (from your venues)">
          <select value={f.venue_id ?? ''} onChange={(e) => setF({ ...f, venue_id: e.target.value ? Number(e.target.value) : null })}>
            <option value="">— none / add one under Venues —</option>
            {venues.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </Field>
        <Field label="Title (e.g. the issue, prize or programme name)"><input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label="Link"><input value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} /></Field>
        <Field label="Note"><textarea rows={3} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      </div>
      <div className="foot">
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!f.title.trim() && !f.venue_id} onClick={save}>Save</button>
      </div>
    </Modal>
  );
}
