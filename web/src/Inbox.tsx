import { useCallback, useEffect, useState } from 'react';
import { MILESTONE_TYPES, type BlanksDraft, type Inbox as InboxData, type InboxItem, type InboxKind, type Project } from '../../shared/types.ts';
import { api } from './api.ts';
import { go } from './App.tsx';
import { Empty, ErrorBanner, Field, MILESTONE_LABEL } from './ui.tsx';

const GROUPS: [InboxKind, string, string][] = [
  ['new_project', 'In Appception, not here yet', 'Writing filed under a project name that feeds nothing in Portfolio.'],
  ['feed', 'In your other apps', 'Collections named like a project, holding your own writing. Feeding one brings that writing in as notes and keeps it current.'],
  ['web', 'Recurring ideas', "Your own webs from the notes index that sit close in meaning to a project's writing. Accepting one frames that project's entries around it. To show one on a portfolio, pin its passages on the Webs page."],
  ['tech', 'Apps you have built', "For a Tech portfolio: each app's README, CLAUDE.md and its section of the Design Decisions Catalog. The README and CLAUDE.md were written by an assistant, so they supply facts and are never quoted as yours; only the catalog's quotation marks hold your own words. Apps that look personal (money, health, relationships, a life timeline) aren't proposed."],
  ['cv', 'Your CV', 'Read once for publications, talks, residencies and awards. Each line it finds is checked against the CV word for word.'],
  ['milestone', 'Milestones to confirm', 'A milestone is a claim a portfolio states as fact, so each one waits for you to check it, add when it happened, and accept.'],
  ['blanks', 'Missing summaries', 'Put together from sentences you have already written. Claude chooses and orders them; it writes nothing.'],
  ['dates', 'Missing start dates', 'Taken from the dates on your own writing.'],
  ['stale_entry', 'Entries that have fallen behind', 'New material has arrived since these were written.'],
];

const when = (iso: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
};

export function Inbox({ onCount }: { onCount?: (n: number) => void }) {
  const [data, setData] = useState<InboxData | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [projects, setProjects] = useState<Project[]>([]);
  const [folders, setFolders] = useState<{ folder: string; name: string; personal: boolean }[]>([]);
  useEffect(() => { api<Project[]>('/projects').then(setProjects).catch(() => setProjects([])); }, []);
  useEffect(() => { api<typeof folders>('/folders').then(setFolders).catch(() => setFolders([])); }, [data?.items.length]);

  const take = useCallback((d: InboxData) => { setData(d); onCount?.(d.items.length); }, [onCount]);
  useEffect(() => { api<InboxData>('/inbox').then(take).catch((e) => setError((e as Error).message)); }, [take]);

  /** Every action answers with the fresh inbox, so what is shown is always what is true. */
  async function act(label: string, fn: () => Promise<InboxData>) {
    setBusy(label); setError('');
    try { take(await fn()); } catch (e) { setError((e as Error).message); }
    setBusy('');
  }
  const post = (path: string, body: unknown = {}) => api<InboxData>(path, { body });
  const refresh = () => api<InboxData>('/inbox');

  const undrafted = data?.items.filter((i) => i.kind === 'blanks' && !i.draft) ?? [];
  async function draftAll() {
    setError('');
    for (const i of undrafted) {
      setBusy(i.key);
      try { take(await post('/inbox/draft', { key: i.key })); }
      catch (e) { setError(`${i.title}: ${(e as Error).message}`); break; }
    }
    setBusy('');
  }

  const last = data?.sync.last_change;

  return (
    <>
      <div className="pagehead">
        <div>
          <div className="eyebrow">Proposals, never changes</div>
          <h1>What's new</h1>
          <p className="lede">Portfolio proposes summaries, dates and milestones from what is already in your library and, if you connect them, from an Appception library, a notes index or a folder of apps. Proposals are listed here. Nothing on a project changes until you accept it.</p>
        </div>
        <button className="btn" disabled={!!busy} onClick={() => act('sync', () => post('/inbox/sync'))}>{busy === 'sync' ? 'Checking…' : 'Check now'}</button>
      </div>
      <ErrorBanner error={error} />

      {data && data.sync.available && (
        <div className="panel" style={{ marginBottom: 22 }}>
          {last
            ? <>
                <strong>{when(last.at)}</strong>: {last.added > 0 && `${last.added} new ${last.added === 1 ? 'piece' : 'pieces'} of writing arrived`}
                {last.added > 0 && last.updated > 0 && ', '}{last.updated > 0 && `${last.updated} updated`}.
                <div className="row" style={{ flexWrap: 'wrap', marginTop: 10 }}>
                  {last.changed.map((c) => (
                    <button key={c.project_id} className="btn small" onClick={() => go(`/project/${c.project_id}`)}>
                      {c.title} <span className="faint">+{c.added + c.updated}</span>
                    </button>
                  ))}
                </div>
              </>
            : <span className="dim">Nothing has arrived from your other apps since syncing began.</span>}
          {data.sync.checked_at && <div className="faint" style={{ marginTop: 10 }}>Last checked {when(data.sync.checked_at)}. Checked again whenever Appception's library or the notes index changes.</div>}
          {last && last.conflicts.length > 0 && (
            <div className="dim" style={{ marginTop: 10 }}>Changed both here and in Appception, so left as you have it: {last.conflicts.join(', ')}.</div>
          )}
        </div>
      )}

      {data && data.items.length === 0 && <Empty title="Nothing waiting"><p>Every project is fed, summarised and dated.</p></Empty>}

      {data && GROUPS.map(([kind, heading, sub]) => {
        const items = data.items.filter((i) => i.kind === kind);
        if (items.length === 0) return null;
        return (
          <section className="section" key={kind}>
            <div className="spread">
              <div>
                <h2>{heading} <span className="faint" style={{ fontSize: '0.7em' }}>{items.length}</span></h2>
                <div className="dim" style={{ marginTop: 4 }}>{sub}</div>
              </div>
              {kind === 'blanks' && undrafted.length > 1 && (
                <button className="btn" disabled={!!busy || !data.claude} title={data.claude ? '' : 'The Claude Code CLI was not found'} onClick={draftAll}>
                  {busy.startsWith('blanks:') ? 'Drafting…' : `Draft all ${undrafted.length}`}
                </button>
              )}
            </div>
            <div className="stack">
              {items.map((i) => (
                <div className="panel" key={i.key}>
                  <div className="spread" style={{ alignItems: 'flex-start' }}>
                    <div>
                      <h3>{i.project_id
                        ? <a href={`#/project/${i.project_id}`} onClick={(e) => { e.preventDefault(); go(`/project/${i.project_id}`); }}>{i.title}</a>
                        : i.title}</h3>
                      <div className="dim" style={{ marginTop: 4 }}>{i.detail}</div>
                    </div>
                    <button className="btn small ghost" disabled={!!busy} onClick={() => act(i.key, () => post('/inbox/dismiss', { key: i.key }))}>Dismiss</button>
                  </div>
                  <div style={{ marginTop: 14 }}>
                    {i.kind === 'new_project' && <NewProject item={i} busy={!!busy} run={(fn) => act(i.key, async () => { await fn(); return refresh(); })} />}
                    {i.kind === 'feed' && i.feed && (
                      <button className="btn small primary" disabled={!!busy} onClick={() => act(i.key, () => post('/inbox/accept', { key: i.key }))}>
                        Feed from {i.feed.label}: {i.feed.name}
                      </button>
                    )}
                    {i.kind === 'web' && i.web && (
                      <button className="btn small primary" disabled={!!busy} onClick={() => act(i.key, () => post('/inbox/accept', { key: i.key }))}>
                        Run “{i.web.name}” through this project
                      </button>
                    )}
                    {i.kind === 'tech' && i.tech && (
                      <div className="row" style={{ flexWrap: 'wrap' }}>
                        <button className="btn small primary" disabled={!!busy} onClick={() => act(i.key, () => post('/inbox/accept', { key: i.key }))}>Start a project from this</button>
                        {i.tech.candidates.map((c) => (
                          <button key={c.project_id} className="btn small" disabled={!!busy} onClick={() => act(i.key, () => post('/inbox/accept', { key: i.key, fields: { project_id: c.project_id } }))}>Add to {c.title}</button>
                        ))}
                      </div>
                    )}
                    {i.kind === 'cv' && (
                      <button className="btn small primary" disabled={!!busy || !data.claude} title={data.claude ? '' : 'The Claude Code CLI was not found'}
                        onClick={() => act(i.key, () => post('/inbox/read-cv', { key: i.key }))}>
                        {busy === i.key ? 'Reading your CV…' : 'Read my CV for milestones'}
                      </button>
                    )}
                    {i.kind === 'milestone' && i.milestone && (
                      <MilestoneForm item={i} projects={projects} busy={!!busy}
                        onAccept={(fields) => act(i.key, () => post('/inbox/accept', { key: i.key, fields }))} />
                    )}
                    {i.kind === 'dates' && (
                      <button className="btn small primary" disabled={!!busy} onClick={() => act(i.key, () => post('/inbox/accept', { key: i.key }))}>
                        Set start to {i.started_at}
                      </button>
                    )}
                    {i.kind === 'blanks' && !i.draft && (
                      <button className="btn small primary" disabled={!!busy || !data.claude} title={data.claude ? '' : 'The Claude Code CLI was not found'}
                        onClick={() => act(i.key, () => post('/inbox/draft', { key: i.key }))}>
                        {busy === i.key ? 'Reading your writing…' : 'Draft from my words'}
                      </button>
                    )}
                    {i.kind === 'blanks' && i.draft && (
                      <Draft item={i} draft={i.draft} busy={!!busy}
                        onAccept={(fields) => act(i.key, () => post('/inbox/accept', { key: i.key, fields }))}
                        onRedo={() => act(i.key, () => post('/inbox/draft', { key: i.key }))} redoing={busy === i.key} canRedo={data.claude} />
                    )}
                    {i.kind === 'stale_entry' && (
                      <button className="btn small" onClick={() => go(`/project/${i.project_id}`)}>Open the project to refresh it</button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        );
      })}

      {data && folders.length > 0 && (
        <p className="row faint" style={{ marginTop: 28, flexWrap: 'wrap' }}>
          Start a project from another app folder:
          <select style={{ maxWidth: 280 }} defaultValue="" aria-label="Start a project from an app folder"
            onChange={(e) => { const f = e.target.value; e.target.value = ''; if (f) void act(`tech:${f}`, () => post('/inbox/accept', { key: `tech:${f}` })); }}>
            <option value="">Pick a folder…</option>
            {folders.map((f) => <option key={f.folder} value={f.folder}>{f.name}{f.personal ? ' (looks personal)' : ''}</option>)}
          </select>
        </p>
      )}

      {data && data.dismissed > 0 && (
        <p className="faint" style={{ marginTop: 28 }}>
          {data.dismissed} dismissed. <button className="btn small ghost" disabled={!!busy} onClick={() => act('restore', () => post('/inbox/restore'))}>Show them again</button>
        </p>
      )}
    </>
  );
}

function MilestoneForm({ item, projects, busy, onAccept }: {
  item: InboxItem; projects: Project[]; busy: boolean; onAccept: (f: Record<string, unknown>) => void;
}) {
  const m = item.milestone!;
  const [type, setType] = useState<string>(m.type);
  const [venue, setVenue] = useState(m.venue);
  const [title, setTitle] = useState(m.title);
  const [date, setDate] = useState(m.date);
  const [note, setNote] = useState(m.note);
  const [project, setProject] = useState(item.project_id ?? 0);
  const ok = project > 0 && (venue.trim() || title.trim());
  return (
    <div className="stack">
      <div className="row" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 140px' }}><Field label="What it was">
          <select value={type} onChange={(e) => setType(e.target.value)}>{MILESTONE_TYPES.map((t) => <option key={t} value={t}>{MILESTONE_LABEL[t]}</option>)}</select>
        </Field></div>
        <div style={{ flex: '2 1 220px' }}><Field label={m.existing_venue ? 'Venue (already in your venues)' : 'Venue (added to your venues)'}><input value={venue} onChange={(e) => setVenue(e.target.value)} /></Field></div>
        <div style={{ flex: '2 1 220px' }}><Field label="Title (optional)"><input value={title} onChange={(e) => setTitle(e.target.value)} /></Field></div>
        <div style={{ flex: '0 1 110px' }}><Field label={m.source === 'appception' ? 'When it happened' : 'Year'}><input value={date} onChange={(e) => setDate(e.target.value)} placeholder="2025" /></Field></div>
      </div>
      <Field label="Note (optional)"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      {item.project_id == null && (
        <Field label="Which project">
          <select value={project} onChange={(e) => setProject(Number(e.target.value))}>
            <option value={0}>Pick a project…</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
          </select>
        </Field>
      )}
      <div className="row"><button className="btn small primary" disabled={busy || !ok} onClick={() => onAccept({ type, venue, title, date, note, project_id: project })}>Add milestone</button></div>
    </div>
  );
}

function NewProject({ item, busy, run }: { item: InboxItem; busy: boolean; run: (fn: () => Promise<unknown>) => void }) {
  const a = item.appception!;
  return (
    <div className="row" style={{ flexWrap: 'wrap' }}>
      <button className="btn small primary" disabled={busy} onClick={() => run(() => api('/appception/adopt', { body: { appception_project: a.name } }))}>
        Start a project from this
      </button>
      {a.candidates.map((c) => (
        <button key={c.project_id} className="btn small" disabled={busy} title={`Because it has ${c.why}`}
          onClick={() => run(async () => {
            await api(`/projects/${c.project_id}/appception-links`, { body: { appception_project: a.name } });
            await api(`/projects/${c.project_id}/appception-pull`, { method: 'POST', body: {} });
          })}>
          Add to {c.title}
        </button>
      ))}
      {a.candidates.length > 0 && <span className="faint">{a.candidates.map((c) => `${c.title}: ${c.why}`).join(' · ')}</span>}
    </div>
  );
}

function Draft({ item, draft, busy, onAccept, onRedo, redoing, canRedo }: {
  item: InboxItem; draft: BlanksDraft; busy: boolean; redoing: boolean; canRedo: boolean;
  onAccept: (fields: { summary: string; subtitle: string; kind: string }) => void; onRedo: () => void;
}) {
  const [summary, setSummary] = useState(draft.summary);
  const [subtitle, setSubtitle] = useState(draft.subtitle);
  const [kind, setKind] = useState(draft.kind);
  // A fresh draft replaces whatever was being edited.
  useEffect(() => { setSummary(draft.summary); setSubtitle(draft.subtitle); setKind(draft.kind); }, [draft]);
  const edited = summary.trim() !== draft.summary.trim();

  return (
    <div className="stack">
      {draft.parts.length === 0 && <div className="dim">Nothing in this project's writing could be used word for word as a summary.</div>}
      <Field label={edited ? 'Summary (edited by you)' : 'Summary, in your sentences'}>
        <textarea rows={6} value={summary} onChange={(e) => setSummary(e.target.value)} />
      </Field>
      {draft.parts.length > 0 && (
        <details>
          <summary className="dim" style={{ cursor: 'pointer' }}>Where each sentence came from</summary>
          <ol className="dim" style={{ margin: '10px 0 0', paddingLeft: 20 }}>
            {draft.parts.map((p, n) => <li key={n} style={{ marginBottom: 6 }}>{p.text} <span className="faint">({p.item_title})</span></li>)}
          </ol>
        </details>
      )}
      <div className="row" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
        {item.empty?.subtitle && <div style={{ flex: '2 1 280px' }}><Field label="Subtitle"><input value={subtitle} onChange={(e) => setSubtitle(e.target.value)} placeholder="None found in your writing" /></Field></div>}
        {item.empty?.kind && <div style={{ flex: '1 1 160px' }}><Field label="Kind"><input value={kind} onChange={(e) => setKind(e.target.value)} placeholder="None found" /></Field></div>}
      </div>
      {draft.dropped > 0 && <div className="faint">{draft.dropped} {draft.dropped === 1 ? 'sentence was' : 'sentences were'} left out because the wording wasn't found exactly in your writing.</div>}
      {draft.flags.map((f, n) => <div className="faint" key={n}>Check “{f.text}”: {f.detail}.</div>)}
      {draft.notes && <div className="faint">Claude's note: {draft.notes}</div>}
      <div className="row">
        <button className="btn small primary" disabled={busy || !summary.trim()} onClick={() => onAccept({ summary, subtitle, kind })}>Accept</button>
        <button className="btn small" disabled={busy || !canRedo} onClick={onRedo}>{redoing ? 'Reading your writing…' : 'Draft again'}</button>
      </div>
    </div>
  );
}
