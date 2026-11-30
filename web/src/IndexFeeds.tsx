import { useCallback, useEffect, useState } from 'react';
import type { PullResult } from '../../shared/types.ts';
import { api } from './api.ts';
import { ErrorBanner, describePull } from './ui.tsx';

interface Feed { id: number; app: string; label?: string; name: string; count: number; last_synced_at: string }
interface Status {
  available: boolean;
  apps: { app: string; label: string; containers: { app: string; ref: string; kind: string; name: string; count: number }[] }[];
}

/** Which collections in the writer's other apps (a board, a notebook, a chapter...) feed this project. */
export function IndexFeeds({ projectId, onPulled }: { projectId: number; onPulled: () => void }) {
  const [feeds, setFeeds] = useState<Feed[] | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [f, s] = await Promise.all([api<Feed[]>(`/projects/${projectId}/index-feeds`), api<Status>('/notes-index')]);
      setFeeds(f); setStatus(s); setError('');
    } catch (e) { setError((e as Error).message); }
  }, [projectId]);
  useEffect(() => { void load(); }, [load]);

  async function act(fn: () => Promise<string | void>) {
    setBusy(true); setNote('');
    try { const msg = await fn(); if (msg) setNote(msg); await load(); onPulled(); }
    catch (e) { setError((e as Error).message); }
    setBusy(false);
  }

  if (!status?.available) return null; // other profile, or no notes index is configured: nothing to offer
  const fed = new Set((feeds ?? []).map((f) => `${f.app}:${status.apps.find((a) => a.app === f.app)?.containers.find((c) => c.name === f.name)?.ref ?? ''}`));

  return (
    <section className="section">
      <div className="spread">
        <h2>From your other apps</h2>
        {feeds && feeds.length > 0 && (
          <button className="btn small" disabled={busy} onClick={() => act(async () => describePull(await api<PullResult>(`/projects/${projectId}/index-pull`, { method: 'POST', body: {} })) + '.')}>
            Pull now
          </button>
        )}
      </div>
      <div className="panel">
        <ErrorBanner error={error} />
        <div className="dim">Pick a board, pocket, chapter or web and your own words in it come across as notes, then stay up to date. Only your own writing is taken, never anything Claude condensed or other people wrote.</div>
        {feeds && feeds.length > 0 && (
          <div className="row" style={{ flexWrap: 'wrap', marginTop: 14 }}>
            <span className="dim">Feeds</span>
            {feeds.map((f) => (
              <span className="pill active" key={f.id} style={{ gap: 8 }}>
                {f.label ?? f.app}: {f.name}{f.count ? <span className="faint"> · {f.count}</span> : null}
                <button aria-label={`Stop feeding from ${f.name}`} title="Stop (notes already pulled stay)" disabled={busy}
                  style={{ background: 'none', border: 0, cursor: 'pointer', color: 'inherit', padding: 0 }}
                  onClick={() => act(async () => { await api(`/feeds/${f.id}`, { method: 'DELETE' }); })}>×</button>
              </span>
            ))}
          </div>
        )}
        <div className="row" style={{ marginTop: 14 }}>
          <select style={{ maxWidth: 360 }} defaultValue="" aria-label="Feed this project from a collection in another app"
            onChange={(e) => {
              const v = e.target.value; e.target.value = '';
              if (v) void act(async () => describePull(await api<PullResult>(`/projects/${projectId}/index-feeds`, { body: { container: v } })) + '.');
            }}>
            <option value="">Add a collection…</option>
            {status.apps.map((a) => (
              <optgroup key={a.app} label={a.label}>
                {a.containers.filter((c) => !fed.has(`${c.app}:${c.ref}`)).map((c) => (
                  <option key={c.ref} value={`${c.app}:${c.ref}`}>{c.name} ({c.count})</option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
        {note && <div style={{ marginTop: 10 }}>{note}</div>}
      </div>
    </section>
  );
}
