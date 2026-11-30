import { useCallback, useEffect, useState } from 'react';
import type { AppceptionStatus, Project, PullResult } from '../../shared/types.ts';
import { api } from './api.ts';
import { go } from './App.tsx';
import { Empty, ErrorBanner, describePull } from './ui.tsx';

const NO_PROJECT = '(no project)';

export function Appception() {
  const [s, setS] = useState<AppceptionStatus | null>(null);
  const [mine, setMine] = useState<Project[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [status, projects] = await Promise.all([api<AppceptionStatus>('/appception'), api<Project[]>('/projects')]);
      setS(status); setMine(projects); setError('');
    } catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  // Every action reloads afterwards so the pending counts always reflect what is really imported.
  async function act(fn: () => Promise<string | void>) {
    setBusy(true); setNotice('');
    try { const msg = await fn(); if (msg) setNotice(msg); await load(); }
    catch (e) { setError((e as Error).message); }
    setBusy(false);
  }

  const linkTo = (project_id: number, name: string) =>
    act(async () => { await api(`/projects/${project_id}/appception-links`, { body: { appception_project: name } }); });

  const anyLinked = s?.projects.some((p) => p.links.length > 0);
  const pendingTotal = s?.projects.reduce((n, p) => n + p.links.reduce((m, l) => m + l.pending, 0), 0) ?? 0;

  return (
    <>
      <div className="pagehead">
        <div>
          <div className="eyebrow">Writing you've already uploaded</div>
          <h1>Appception</h1>
          <p className="lede">Link an Appception project to a Portfolio project once and its writing keeps coming across by itself, so you never upload it twice. Portfolio only reads Appception; it never changes anything there.</p>
        </div>
        {anyLinked && (
          <button className="btn primary" disabled={busy} onClick={() => act(async () => describePullAll(await api('/appception/pull-all', { method: 'POST', body: {} })))}>
            {pendingTotal ? `Pull ${pendingTotal} new or changed` : 'Check for changes'}
          </button>
        )}
      </div>
      <ErrorBanner error={error} />
      {notice && <div className="panel" style={{ marginBottom: 18 }}>{notice}</div>}

      {s && !s.available && (
        <Empty title="Appception's library wasn't found"><p>Looked for it at {s.path}</p></Empty>
      )}
      {s?.available && s.projects.length === 0 && <Empty title="Appception has no projects yet" />}

      <div className="stack">
        {s?.projects.map((p) => {
          const linkedIds = new Set(p.links.map((l) => l.project_id));
          const unlinked = mine.filter((m) => !linkedIds.has(m.id));
          return (
            <div className="panel" key={p.name}>
              <div className="spread" style={{ alignItems: 'flex-start' }}>
                <div>
                  <h3>{p.name === NO_PROJECT ? 'No project in Appception' : p.name}</h3>
                  <div className="faint" style={{ marginTop: 4 }}>
                    {p.doc_count} {p.doc_count === 1 ? 'document' : 'documents'} · {p.word_count.toLocaleString()} words
                  </div>
                </div>
                <button className="btn small" disabled={busy} title="Create a Portfolio project with this name, link it, and pull the writing in"
                  onClick={() => act(async () => {
                    const r = await api<{ project: Project; pulled: PullResult }>('/appception/adopt', { body: { appception_project: p.name } });
                    return `Started "${r.project.title}" — ${describePull(r.pulled)}.`;
                  })}>Start a project from this</button>
              </div>

              {p.links.length > 0 && (
                <div className="row" style={{ flexWrap: 'wrap', marginTop: 14 }}>
                  <span className="dim">Feeds</span>
                  {p.links.map((l) => (
                    <span className="pill active" key={l.link_id} style={{ gap: 8 }}>
                      <a href={`#/project/${l.project_id}`} onClick={(e) => { e.preventDefault(); go(`/project/${l.project_id}`); }}>{l.title}</a>
                      {l.pending > 0 && <strong>{l.pending} to pull</strong>}
                      <button aria-label={`Unlink ${l.title}`} title="Unlink (writing already pulled stays)" disabled={busy}
                        style={{ background: 'none', border: 0, cursor: 'pointer', color: 'inherit', padding: 0 }}
                        onClick={() => act(async () => { await api(`/appception-links/${l.link_id}`, { method: 'DELETE' }); })}>×</button>
                    </span>
                  ))}
                </div>
              )}

              {p.suggestions.length > 0 && (
                <div className="row" style={{ flexWrap: 'wrap', marginTop: 12 }}>
                  <span className="dim">Looks like</span>
                  {p.suggestions.map((sg) => (
                    <button className="btn small" key={sg.project_id} disabled={busy} onClick={() => linkTo(sg.project_id, p.name)}>
                      Link to {sg.title}
                    </button>
                  ))}
                </div>
              )}

              {unlinked.length > 0 && (
                <div className="row" style={{ marginTop: 12 }}>
                  <select style={{ maxWidth: 300 }} defaultValue="" aria-label={`Link ${p.name} to a Portfolio project`}
                    onChange={(e) => { const id = Number(e.target.value); e.target.value = ''; if (id) void linkTo(id, p.name); }}>
                    <option value="">Link to another project…</option>
                    {unlinked.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
                  </select>
                </div>
              )}
            </div>
          );
        })}
      </div>

    </>
  );
}

function describePullAll(r: PullResult & { projects: number }): string {
  return `Checked ${r.projects} linked ${r.projects === 1 ? 'project' : 'projects'}. ${describePull(r)}.`;
}
