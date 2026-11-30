import { useEffect, useState } from 'react';
import { ITEM_TYPES, type Item } from '../../shared/types.ts';
import { api, fileUrl } from './api.ts';
import { go } from './App.tsx';
import { Empty, ErrorBanner, ITEM_LABEL } from './ui.tsx';

type Row = Item & { project_title: string; stored_path: string | null; mime: string | null };

export function Library() {
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    // Wait for a pause in typing so each keystroke doesn't hit the database.
    const t = setTimeout(() => {
      api<Row[]>(`/library?q=${encodeURIComponent(q)}&type=${type}`).then(setRows).catch((e) => setError(e.message));
    }, 200);
    return () => clearTimeout(t);
  }, [q, type]);

  return (
    <>
      <div className="pagehead">
        <div>
          <div className="eyebrow">Across every project</div>
          <h1>Library</h1>
        </div>
      </div>
      <ErrorBanner error={error} />
      <div className="searchbar">
        <input placeholder="Search titles and text…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="chips" style={{ marginBottom: 22 }}>
        <button className="chip" aria-pressed={type === ''} onClick={() => setType('')}>All</button>
        {ITEM_TYPES.map((t) => (
          <button key={t} className="chip" aria-pressed={type === t} onClick={() => setType(t)}>{ITEM_LABEL[t]}</button>
        ))}
      </div>
      {rows && rows.length === 0 && <Empty title={q || type ? 'Nothing matches' : 'Nothing in the library yet'} />}
      <div className="items">
        {rows?.map((it) => (
          <div className="item" key={it.id} style={{ gridTemplateColumns: '84px 1fr auto' }}>
            {it.mime?.startsWith('image/') && it.stored_path
              ? <img className="thumb" src={fileUrl(it.stored_path)} alt={it.caption || it.title} />
              : <div className="thumb">{ITEM_LABEL[it.item_type]}</div>}
            <div>
              <div className="eyebrow">{ITEM_LABEL[it.item_type]} · {it.project_title}</div>
              <h3>{it.title || 'Untitled'}</h3>
              {it.body && <div className="excerpt">{it.body}</div>}
            </div>
            <button className="btn small" onClick={() => go(`/project/${it.project_id}`)}>Open project</button>
          </div>
        ))}
      </div>
    </>
  );
}
