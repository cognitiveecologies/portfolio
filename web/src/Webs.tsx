import { useCallback, useEffect, useState } from 'react';
import type { Project } from '../../shared/types.ts';
import { api } from './api.ts';
import { go } from './App.tsx';
import { Empty, ErrorBanner } from './ui.tsx';

interface WebData {
  id: number; name: string; status: 'active' | 'excluded';
  passages: { id: number; text: string; date: string; pinned: boolean }[];
  projects: { project_id: number; title: string }[];
}

/** The writer's recurring ideas (webs from the notes index): which projects each runs through, and which of their words may appear on a page. */
export function Webs() {
  const [webs, setWebs] = useState<WebData[] | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const [w, p] = await Promise.all([api<WebData[]>('/webs'), api<Project[]>('/projects')]);
      setWebs(w); setProjects(p); setError('');
    } catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const act = async (fn: () => Promise<WebData[]>) => {
    try { setWebs(await fn()); setError(''); } catch (e) { setError((e as Error).message); }
  };

  return (
    <>
      <div className="pagehead">
        <div>
          <div className="eyebrow">Your own names for what the work keeps returning to</div>
          <h1>Webs</h1>
          <p className="lede">These come from the webs in your notes index, copied word for word. Accept a web for a project and entries about that project are framed around it. A web only appears on a portfolio, with its project list, if you pin at least one of its passages; only pinned passages are ever shown.</p>
        </div>
      </div>
      <ErrorBanner error={error} />
      {webs && webs.length === 0 && <Empty title="No webs yet"><p>Portfolio reads webs from an optional notes index (set <code>NOTES_INDEX_DB</code>; see docs/notes-index.md). Without one, this page stays empty and everything else works.</p></Empty>}
      <div className="stack">
        {webs?.map((w) => {
          const pins = w.passages.filter((p) => p.pinned).length;
          const addable = projects.filter((p) => !w.projects.some((x) => x.project_id === p.id));
          return (
            <div className="panel" key={w.id} style={w.status === 'excluded' ? { opacity: 0.7 } : undefined}>
              <div className="spread" style={{ alignItems: 'flex-start' }}>
                <div>
                  <h3>{w.name}</h3>
                  <div className="faint" style={{ marginTop: 4 }}>
                    {w.passages.length} {w.passages.length === 1 ? 'passage' : 'passages'}
                    {w.status === 'active' && <> · {pins ? `${pins} pinned, so it can appear on portfolios` : 'none pinned, so it stays off portfolios'}</>}
                    {w.status === 'excluded' && <> · left out of everything</>}
                  </div>
                </div>
                <div className="row">
                  <button className="btn small ghost" onClick={() => setOpen(open === w.id ? null : w.id)}>{open === w.id ? 'Hide passages' : 'Show passages'}</button>
                  <button className="btn small" onClick={() => act(() => api<WebData[]>(`/webs/${w.id}`, { method: 'PUT', body: { status: w.status === 'active' ? 'excluded' : 'active' } }))}>
                    {w.status === 'active' ? 'Leave out' : 'Include'}
                  </button>
                </div>
              </div>

              {w.status === 'active' && (
                <div className="row" style={{ flexWrap: 'wrap', marginTop: 14 }}>
                  <span className="dim">Runs through</span>
                  {w.projects.length === 0 && <span className="faint">no project yet</span>}
                  {w.projects.map((p) => (
                    <span className="pill active" key={p.project_id} style={{ gap: 8 }}>
                      <a href={`#/project/${p.project_id}`} onClick={(e) => { e.preventDefault(); go(`/project/${p.project_id}`); }}>{p.title}</a>
                      <button aria-label={`Remove ${p.title}`} style={{ background: 'none', border: 0, cursor: 'pointer', color: 'inherit', padding: 0 }}
                        onClick={() => act(() => api<WebData[]>(`/webs/${w.id}/projects/${p.project_id}`, { method: 'DELETE' }))}>×</button>
                    </span>
                  ))}
                  {addable.length > 0 && (
                    <select style={{ maxWidth: 260 }} defaultValue="" aria-label={`Add a project to ${w.name}`}
                      onChange={(e) => { const id = Number(e.target.value); e.target.value = ''; if (id) void act(() => api<WebData[]>(`/webs/${w.id}/projects`, { body: { project_id: id } })); }}>
                      <option value="">Add a project…</option>
                      {addable.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
                    </select>
                  )}
                </div>
              )}

              {open === w.id && (
                <ul style={{ listStyle: 'none', padding: 0, margin: '16px 0 0', display: 'grid', gap: 10 }}>
                  {w.passages.map((p) => (
                    <li key={p.id}>
                      <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer' }}>
                        <input type="checkbox" checked={p.pinned} style={{ marginTop: 5 }}
                          onChange={(e) => act(() => api<WebData[]>(`/web-passages/${p.id}`, { method: 'PUT', body: { pinned: e.target.checked } }))} />
                        <span><span className="dim">{p.text}</span>{p.date && <span className="faint"> · {p.date}</span>}</span>
                      </label>
                    </li>
                  ))}
                  <li className="faint">Tick a passage to let it appear on portfolios, in your words exactly.</li>
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}
