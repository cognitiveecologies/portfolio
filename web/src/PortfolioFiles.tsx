import { useCallback, useEffect, useState } from 'react';
import type { StoredFile } from '../../shared/types.ts';
import { api, fileUrl, humanBytes, upload } from './api.ts';
import { DropZone, Empty, ErrorBanner } from './ui.tsx';

const LABELS = ['cv', 'resume', 'bio', 'headshot', 'other'];

export function PortfolioFiles() {
  const [rows, setRows] = useState<StoredFile[] | null>(null);
  const [label, setLabel] = useState('cv');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => api<StoredFile[]>('/portfolio-files').then(setRows).catch((e) => setError(e.message)), []);
  useEffect(() => { void load(); }, [load]);

  async function add(file: File) {
    setBusy(true);
    try {
      // Headshots and photos default to the right label without asking.
      await upload('/portfolio-files', file, { label: file.type.startsWith('image/') && label === 'cv' ? 'headshot' : label });
      await load();
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }

  return (
    <>
      <div className="pagehead">
        <div>
          <div className="eyebrow">About you, not any one project</div>
          <h1>CV & files</h1>
          <p className="lede">Your CV, résumé, bio and headshot. Portfolios draw on these alongside your projects.</p>
        </div>
      </div>
      <ErrorBanner error={error} />
      <div className="stack">
        <div className="row"><span className="dim">Adding as</span>
          <div className="chips">{LABELS.map((l) => <button key={l} className="chip" aria-pressed={label === l} onClick={() => setLabel(l)}>{l}</button>)}</div>
        </div>
        <DropZone busy={busy} label="Drop a CV, résumé, bio or headshot" onFile={add} />
        {rows && rows.length === 0 && <Empty title="No files yet" />}
        <div className="files">
          {rows?.map((f) => (
            <div className="file" key={f.id}>
              {f.mime.startsWith('image/') && <img src={fileUrl(f.stored_path)} alt="" style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 6 }} />}
              <div className="name">
                <div><a href={fileUrl(f.stored_path)} target="_blank" rel="noreferrer">{f.original_name}</a></div>
                <div className="faint" style={{ fontSize: 12 }}>{humanBytes(f.bytes)}{f.extracted_text ? ' · text extracted' : ''}</div>
              </div>
              <select style={{ width: 130 }} value={f.label} onChange={async (e) => { await api(`/files/${f.id}`, { method: 'PUT', body: { label: e.target.value } }); await load(); }}>
                {[...new Set([...LABELS, f.label].filter(Boolean))].map((l) => <option key={l}>{l}</option>)}
              </select>
              <button className="btn small ghost danger" onClick={async () => {
                if (!confirm(`Delete ${f.original_name}?`)) return;
                try { await api(`/files/${f.id}`, { method: 'DELETE' }); await load(); } catch (e) { setError((e as Error).message); }
              }}>Delete</button>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
