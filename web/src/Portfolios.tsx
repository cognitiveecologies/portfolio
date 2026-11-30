import { useEffect, useState } from 'react';
import type { Portfolio, Project } from '../../shared/types.ts';
import type { ThemeMeta } from '../../shared/portfolio-doc.ts';
import { api } from './api.ts';
import { go } from './App.tsx';
import { Empty, ErrorBanner, Field, Modal, STATUS_LABEL } from './ui.tsx';

type Row = Portfolio & { entry_count: number };

export const LENSES = ['Creative writing', 'Academic', 'Art & science', 'Tech', 'General'];

export function Portfolios() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { api<Row[]>('/portfolios').then(setRows).catch((e) => setError(e.message)); }, []);

  return (
    <>
      <div className="pagehead">
        <div>
          <div className="eyebrow">Made from your projects</div>
          <h1>Portfolios</h1>
          <p className="lede">Choose the projects and an angle, pick a look, and export it as a website, a PDF or Markdown. Change the look any time; the words stay put.</p>
        </div>
        <button className="btn primary" onClick={() => setCreating(true)}>New portfolio</button>
      </div>
      <ErrorBanner error={error} />
      {rows && rows.length === 0 && <Empty title="No portfolios yet"><p>Start one from the projects you want to show.</p></Empty>}
      <div className="cards">
        {rows?.map((p) => (
          <button key={p.id} className="card" onClick={() => go(`/portfolio/${p.id}`)}>
            {p.lens && <span className="pill">{p.lens}</span>}
            <h3>{p.title}</h3>
            <div className="meta"><span>{p.entry_count} {p.entry_count === 1 ? 'project' : 'projects'}</span><span>{p.theme}</span></div>
          </button>
        ))}
      </div>
      {creating && <NewPortfolio onClose={() => setCreating(false)} />}
    </>
  );
}

function NewPortfolio({ onClose }: { onClose: () => void }) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [themes, setThemes] = useState<ThemeMeta[]>([]);
  const [f, setF] = useState({ title: '', lens: '', theme: 'editorial' });
  const [picked, setPicked] = useState<number[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    api<Project[]>('/projects').then(setProjects).catch((e) => setError(e.message));
    api<ThemeMeta[]>('/themes').then(setThemes).catch((e) => setError(e.message));
  }, []);

  const toggle = (id: number) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  async function save() {
    try {
      const p = await api<Portfolio>('/portfolios', { body: { ...f, project_ids: picked } });
      go(`/portfolio/${p.id}`);
    } catch (e) { setError((e as Error).message); }
  }

  return (
    <Modal title="New portfolio" onClose={onClose}>
      <div className="stack">
        <ErrorBanner error={error} />
        <Field label="Title"><input autoFocus placeholder="Your Name — Selected writing" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <div className="grid2">
          <Field label="Angle (who it's for)">
            <input list="lenses" placeholder="Creative writing" value={f.lens} onChange={(e) => setF({ ...f, lens: e.target.value })} />
            <datalist id="lenses">{LENSES.map((l) => <option key={l} value={l} />)}</datalist>
          </Field>
          <Field label="Look">
            <select value={f.theme} onChange={(e) => setF({ ...f, theme: e.target.value })}>
              {themes.map((t) => <option key={t.slug} value={t.slug}>{t.name}</option>)}
            </select>
          </Field>
        </div>
        <Field label={`Projects to include (${picked.length} chosen — you can reorder afterwards)`}>
          <div className="picklist">
            {projects.map((p) => (
              <label key={p.id} className="pick">
                <input type="checkbox" checked={picked.includes(p.id)} onChange={() => toggle(p.id)} />
                <span>{p.title}</span><span className="faint">{STATUS_LABEL[p.status]}</span>
              </label>
            ))}
            {projects.length === 0 && <span className="faint">No projects yet.</span>}
          </div>
        </Field>
      </div>
      <div className="foot">
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!f.title.trim()} onClick={save}>Create</button>
      </div>
    </Modal>
  );
}
