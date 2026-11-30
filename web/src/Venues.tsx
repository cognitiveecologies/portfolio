import { useCallback, useEffect, useState } from 'react';
import type { Venue } from '../../shared/types.ts';
import { api, fileUrl, upload } from './api.ts';
import { Empty, ErrorBanner, Field, Modal } from './ui.tsx';

type Row = Venue & { logo_path: string | null };

export function Venues() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [editing, setEditing] = useState<Partial<Row> | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(() => api<Row[]>('/venues').then(setRows).catch((e) => setError(e.message)), []);
  useEffect(() => { void load(); }, [load]);

  return (
    <>
      <div className="pagehead">
        <div>
          <div className="eyebrow">Where your work has appeared</div>
          <h1>Venues</h1>
          <p className="lede">Journals, festivals, galleries, funders. Add each one once — with its logo — and reuse it on any milestone.</p>
        </div>
        <button className="btn primary" onClick={() => setEditing({})}>Add venue</button>
      </div>
      <ErrorBanner error={error} />
      {rows && rows.length === 0 && <Empty title="No venues yet"><p>Add the places your work has been published, shown or funded.</p></Empty>}
      <div className="venues">
        {rows?.map((v) => (
          <div className="venue" key={v.id}>
            {v.logo_path ? <img className="logo" src={fileUrl(v.logo_path)} alt={`${v.name} logo`} /> : <div className="nologo">{v.name}</div>}
            <div>
              <h3>{v.name}</h3>
              {v.url && <a className="dim" href={v.url} target="_blank" rel="noreferrer">{v.url.replace(/^https?:\/\/(www\.)?/, '')}</a>}
            </div>
            <div className="row">
              <button className="btn small" onClick={() => setEditing(v)}>Edit</button>
              <button className="btn small ghost danger" onClick={async () => {
                if (!confirm(`Delete ${v.name}? Milestones that used it keep their other details.`)) return;
                try { await api(`/venues/${v.id}`, { method: 'DELETE' }); await load(); } catch (e) { setError((e as Error).message); }
              }}>Delete</button>
            </div>
          </div>
        ))}
      </div>
      {editing && <VenueModal v={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />}
    </>
  );
}

function VenueModal({ v, onClose, onSaved }: { v: Partial<Row>; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: v.name ?? '', url: v.url ?? '', notes: v.notes ?? '' });
  const [logo, setLogo] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(v.logo_path ? fileUrl(v.logo_path) : null);
  const [error, setError] = useState('');

  useEffect(() => () => { if (preview?.startsWith('blob:')) URL.revokeObjectURL(preview); }, [preview]);

  async function save() {
    try {
      const saved = v.id
        ? await api<Row>(`/venues/${v.id}`, { method: 'PUT', body: { ...f, logo_file_id: v.logo_file_id ?? null } })
        : await api<Row>('/venues', { body: f });
      if (logo) await upload(`/venues/${saved.id}/logo`, logo);
      onSaved();
    } catch (e) { setError((e as Error).message); }
  }

  return (
    <Modal title={v.id ? 'Edit venue' : 'Add venue'} onClose={onClose}>
      <div className="stack">
        <ErrorBanner error={error} />
        <Field label="Name"><input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Website"><input value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} /></Field>
        <Field label="Logo (PNG, SVG or JPG — a transparent PNG or SVG looks best)">
          <div className="row">
            {preview && <img src={preview} alt="" style={{ height: 44, maxWidth: 140, objectFit: 'contain', background: '#fff', borderRadius: 6, padding: 4 }} />}
            <input type="file" accept="image/*" onChange={(e) => {
              const file = e.target.files?.[0]; if (!file) return;
              setLogo(file); setPreview(URL.createObjectURL(file));
            }} />
          </div>
        </Field>
        <Field label="Notes (private)"><textarea rows={3} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </div>
      <div className="foot">
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!f.name.trim()} onClick={save}>Save</button>
      </div>
    </Modal>
  );
}
