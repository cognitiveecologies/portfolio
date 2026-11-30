import { useCallback, useEffect, useState } from 'react';
import type { EntryFlag, Lens } from '../../shared/types.ts';
import type { DocEntry, DocQuote } from '../../shared/portfolio-doc.ts';
import { api } from './api.ts';
import { go } from './App.tsx';
import { ErrorBanner } from './ui.tsx';

type Full = { id: number; project_id: number; lens_id: number; status: 'draft' | 'frozen'; instruction: string; notes: string; doc: DocEntry; flags: EntryFlag[] };

const FLAG_LABEL: Record<EntryFlag['kind'], string> = {
  quote_removed: 'Quote removed — not found in the text',
  name: "Name not in this project's records",
  achievement: "Date not in this project's records",
  voice: 'Register',
};

/** Portfolio entries: what this project says under each lens, generated with Claude and checked against the record. */
export function Entries({ projectId }: { projectId: number }) {
  const [lenses, setLenses] = useState<Lens[] | null>(null);
  const [entries, setEntries] = useState<Map<number, Full>>(new Map());
  const [open, setOpen] = useState<number | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [ls, rows] = await Promise.all([api<Lens[]>('/lenses'), api<Full[]>(`/projects/${projectId}/entries`)]);
      setLenses(ls);
      setEntries(new Map(rows.map((r) => [r.lens_id, r])));
      setError('');
    } catch (e) { setError((e as Error).message); }
  }, [projectId]);
  useEffect(() => { void load(); }, [load]);

  if (error) return <ErrorBanner error={error} />;
  if (!lenses) return null;

  return (
    <section className="section">
      <div className="spread">
        <h2>Portfolio entries</h2>
        <button className="btn small ghost" onClick={() => go('/lenses')}>Manage lenses</button>
      </div>
      {lenses.length === 0 ? (
        <p className="dim">No lenses yet. <a href="#/lenses" onClick={(e) => { e.preventDefault(); go('/lenses'); }}>Add one</a> to start writing this project up for a portfolio.</p>
      ) : (
        <div className="stack">
          {lenses.map((l) => (
            <EntryCard key={l.id} lens={l} projectId={projectId} entry={entries.get(l.id)}
              open={open === l.id} onToggle={() => setOpen(open === l.id ? null : l.id)} onChanged={load} />
          ))}
        </div>
      )}
    </section>
  );
}

function EntryCard({ lens, projectId, entry, open, onToggle, onChanged }: {
  lens: Lens; projectId: number; entry: Full | undefined; open: boolean; onToggle: () => void; onChanged: () => Promise<void>;
}) {
  const [instruction, setInstruction] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [draftBlurb, setDraftBlurb] = useState(entry?.doc.blurb ?? '');
  useEffect(() => setDraftBlurb(entry?.doc.blurb ?? ''), [entry?.doc.blurb]);

  async function generate() {
    setBusy(true); setError('');
    try { await api(`/projects/${projectId}/entries/${lens.id}/generate`, { body: { instruction } }); setInstruction(''); await onChanged(); }
    catch (e) { setError((e as Error).message); }
    setBusy(false);
  }
  async function saveBlurb() {
    setBusy(true); setError('');
    try { await api(`/projects/${projectId}/entries/${lens.id}`, { method: 'PUT', body: { blurb: draftBlurb } }); await onChanged(); }
    catch (e) { setError((e as Error).message); }
    setBusy(false);
  }
  async function removeQuote(q: DocQuote) {
    if (!entry) return;
    const quotes = entry.doc.quotes.filter((x) => x !== q);
    setBusy(true);
    try { await api(`/projects/${projectId}/entries/${lens.id}`, { method: 'PUT', body: { quotes } }); await onChanged(); }
    catch (e) { setError((e as Error).message); }
    setBusy(false);
  }
  async function toggleFreeze() {
    setBusy(true); setError('');
    try { await api(`/projects/${projectId}/entries/${lens.id}/freeze`, { body: { frozen: entry?.status !== 'frozen' } }); await onChanged(); }
    catch (e) { setError((e as Error).message); }
    setBusy(false);
  }

  const frozen = entry?.status === 'frozen';

  return (
    <div className="panel">
      <div className="spread" style={{ cursor: 'pointer' }} onClick={onToggle}>
        <div className="row">
          <b>{lens.name}</b>
          {entry && <span className={`pill ${frozen ? 'complete' : 'developing'}`}>{frozen ? 'Frozen — done for this lens' : 'Draft'}</span>}
          {!!entry?.flags.length && <span className="pill" style={{ color: 'var(--danger)', borderColor: 'var(--danger)' }}>{entry.flags.length} to check</span>}
        </div>
        <span className="faint">{open ? 'Hide' : entry ? 'Review' : 'Generate'}</span>
      </div>
      {!open && entry && <p className="dim" style={{ margin: '10px 0 0', fontSize: 14 }}>{entry.doc.blurb.slice(0, 160)}{entry.doc.blurb.length > 160 ? '…' : ''}</p>}

      {open && (
        <div className="stack" style={{ marginTop: 16 }}>
          <ErrorBanner error={error} />
          {entry && (
            <>
              <textarea rows={5} value={draftBlurb} disabled={frozen} onChange={(e) => setDraftBlurb(e.target.value)} />
              {draftBlurb !== entry.doc.blurb && !frozen && (
                <button className="btn small primary" disabled={busy} onClick={saveBlurb}>Save edit</button>
              )}

              {entry.doc.quotes.length > 0 && (
                <div className="stack" style={{ gap: 6 }}>
                  <span className="eyebrow">Quotes</span>
                  {entry.doc.quotes.map((q, i) => (
                    <div key={i} className="row" style={{ alignItems: 'flex-start', background: 'var(--bg-sunk)', borderRadius: 8, padding: '8px 10px' }}>
                      <span style={{ flex: 1, fontStyle: 'italic' }}>“{q.text}” <span className="faint">— {q.attribution}</span></span>
                      {!frozen && <button className="btn small ghost danger" onClick={() => removeQuote(q)}>Remove</button>}
                    </div>
                  ))}
                </div>
              )}

              {entry.flags.length > 0 && (
                <div className="stack" style={{ gap: 6 }}>
                  <span className="eyebrow">To check — not automatically fixed or removed</span>
                  {entry.flags.map((f, i) => (
                    <div key={i} className="row" style={{ fontSize: 13.5 }}>
                      <span className="faint" style={{ minWidth: 190 }}>{FLAG_LABEL[f.kind]}</span>
                      <span>"{f.text}" — {f.detail}</span>
                    </div>
                  ))}
                </div>
              )}
              {entry.notes && <p className="dim" style={{ fontSize: 13.5, margin: 0 }}>Claude's notes: {entry.notes}</p>}
            </>
          )}

          {!frozen && (
            <div className="stack" style={{ gap: 8 }}>
              <textarea rows={2} placeholder={entry ? 'Instruction for this regeneration (optional) — e.g. "shorter", "lead with the installation photo"' : 'Anything to steer the first draft (optional)'}
                value={instruction} onChange={(e) => setInstruction(e.target.value)} />
              <div className="row">
                <button className="btn primary small" disabled={busy} onClick={generate}>{busy ? 'Writing…' : entry ? 'Regenerate' : 'Generate'}</button>
                {entry && <button className="btn small" disabled={busy} onClick={toggleFreeze}>Freeze — this lens is done</button>}
              </div>
            </div>
          )}
          {frozen && <button className="btn small ghost" disabled={busy} onClick={toggleFreeze}>Unlock to edit or regenerate</button>}
        </div>
      )}
    </div>
  );
}
