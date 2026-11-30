import { useCallback, useEffect, useState } from 'react';
import type { Lens } from '../../shared/types.ts';
import { api } from './api.ts';
import { Empty, ErrorBanner, Field, Modal } from './ui.tsx';

export function Lenses() {
  const [rows, setRows] = useState<Lens[] | null>(null);
  const [editing, setEditing] = useState<Partial<Lens> | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(() => api<Lens[]>('/lenses').then(setRows).catch((e) => setError(e.message)), []);
  useEffect(() => { void load(); }, [load]);

  return (
    <>
      <div className="pagehead">
        <div>
          <div className="eyebrow">Angles on the same work</div>
          <h1>Lenses</h1>
          <p className="lede">A lens is who a portfolio is for. You start with four; add your own with notes on what that reader wants to see first.</p>
        </div>
        <button className="btn primary" onClick={() => setEditing({})}>Add lens</button>
      </div>
      <ErrorBanner error={error} />
      {rows && rows.length === 0 && <Empty title="No lenses yet" />}
      <div className="stack">
        {rows?.map((l) => (
          <div className="panel" key={l.id}>
            <div className="spread">
              <div><h3>{l.name}</h3>{l.description && <p className="dim" style={{ margin: '4px 0 0' }}>{l.description}</p>}</div>
              <div className="row">
                <button className="btn small" onClick={() => setEditing(l)}>Edit</button>
                <button className="btn small ghost danger" onClick={async () => {
                  if (!confirm(`Delete "${l.name}"? Entries already written for it are kept but won't be reused by new portfolios.`)) return;
                  try { await api(`/lenses/${l.id}`, { method: 'DELETE' }); await load(); } catch (e) { setError((e as Error).message); }
                }}>Delete</button>
              </div>
            </div>
            {l.audience_notes && <p className="dim" style={{ marginTop: 10, fontSize: 13.5 }}>{l.audience_notes}</p>}
          </div>
        ))}
      </div>
      {editing && <LensModal l={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />}
    </>
  );
}

function LensModal({ l, onClose, onSaved }: { l: Partial<Lens>; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: l.name ?? '', description: l.description ?? '', audience_notes: l.audience_notes ?? '' });
  const [error, setError] = useState('');
  async function save() {
    try {
      if (l.id) await api(`/lenses/${l.id}`, { method: 'PUT', body: f });
      else await api('/lenses', { body: f });
      onSaved();
    } catch (e) { setError((e as Error).message); }
  }
  return (
    <Modal title={l.id ? 'Edit lens' : 'Add lens'} onClose={onClose}>
      <div className="stack">
        <ErrorBanner error={error} />
        <Field label="Name"><input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Who it's for, in a line"><input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <Field label="What to lead with, what to leave out — read by Claude when it writes for this lens">
          <textarea rows={4} value={f.audience_notes} onChange={(e) => setF({ ...f, audience_notes: e.target.value })} />
        </Field>
      </div>
      <div className="foot">
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!f.name.trim()} onClick={save}>Save</button>
      </div>
    </Modal>
  );
}
