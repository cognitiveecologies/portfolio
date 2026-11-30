import { useEffect, useState } from 'react';
import { PROJECT_STATUSES, type Project, type ProjectStatus } from '../../shared/types.ts';
import { api } from './api.ts';
import { go } from './App.tsx';
import { Empty, ErrorBanner, Field, Modal, STATUS_LABEL } from './ui.tsx';

type Row = Project & { item_count: number; milestone_count: number; file_count: number };

export function Projects() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api<Row[]>('/projects').then(setRows).catch((e) => setError(e.message));
  }, []);

  return (
    <>
      <div className="pagehead">
        <div>
          <div className="eyebrow">Everything you've made</div>
          <h1>Projects</h1>
        </div>
        <button className="btn primary" onClick={() => setCreating(true)}>New project</button>
      </div>
      <ErrorBanner error={error} />
      {rows && rows.length === 0 && (
        <Empty title="Nothing here yet">
          <p>A project is any piece of work or thread of development — a screenplay, a story, a concept. Start one and add what belongs to it.</p>
        </Empty>
      )}
      <div className="cards">
        {rows?.map((p) => (
          <button key={p.id} className="card" onClick={() => go(`/project/${p.id}`)}>
            <span className={`pill ${p.status}`}>{STATUS_LABEL[p.status]}</span>
            <h3>{p.title}</h3>
            {p.subtitle && <span className="dim">{p.subtitle}</span>}
            <div className="meta">
              {p.kind && <span>{p.kind}</span>}
              <span>{p.item_count} {p.item_count === 1 ? 'item' : 'items'}</span>
              <span>{p.milestone_count} {p.milestone_count === 1 ? 'milestone' : 'milestones'}</span>
            </div>
          </button>
        ))}
      </div>
      {creating && <NewProject onClose={() => setCreating(false)} />}
    </>
  );
}

function NewProject({ onClose }: { onClose: () => void }) {
  const [f, setF] = useState({ title: '', subtitle: '', kind: '', status: 'developing' as ProjectStatus });
  const [error, setError] = useState('');
  async function save() {
    try {
      const p = await api<Project>('/projects', { body: f });
      go(`/project/${p.id}`);
    } catch (e) { setError((e as Error).message); }
  }
  return (
    <Modal title="New project" onClose={onClose}>
      <div className="stack">
        <ErrorBanner error={error} />
        <Field label="Title"><input autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label="One-line description (optional)">
          <input value={f.subtitle} onChange={(e) => setF({ ...f, subtitle: e.target.value })} />
        </Field>
        <div className="grid2">
          <Field label="What kind of work is it?">
            <input placeholder="screenplay, short story, installation…" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} />
          </Field>
          <Field label="Where is it at?">
            <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as ProjectStatus })}>
              {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </select>
          </Field>
        </div>
      </div>
      <div className="foot">
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!f.title.trim()} onClick={save}>Create project</button>
      </div>
    </Modal>
  );
}
