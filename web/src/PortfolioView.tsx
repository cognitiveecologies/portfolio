import { useCallback, useEffect, useState } from 'react';
import type { Portfolio, Project } from '../../shared/types.ts';
import type { PortfolioDoc, ThemeMeta } from '../../shared/portfolio-doc.ts';
import { api, download, getCurrentUserId } from './api.ts';
import { go } from './App.tsx';
import { ErrorBanner, Field } from './ui.tsx';
import { LENSES } from './Portfolios.tsx';

type Full = Portfolio & { doc: PortfolioDoc };

export function PortfolioView({ id }: { id: number }) {
  const [p, setP] = useState<Full | null>(null);
  const [themes, setThemes] = useState<ThemeMeta[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [pdfOk, setPdfOk] = useState(true);
  const [draft, setDraft] = useState({ title: '', lens: '', intro: '' });
  const [rev, setRev] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [introNote, setIntroNote] = useState<{ notes: string; flags: { text: string; detail: string }[] } | null>(null);

  const load = useCallback(async () => {
    try {
      const [full, t, pr, caps] = await Promise.all([
        api<Full>(`/portfolios/${id}`), api<ThemeMeta[]>('/themes'), api<Project[]>('/projects'), api<{ pdf: boolean }>('/capabilities'),
      ]);
      setP(full); setThemes(t); setProjects(pr); setPdfOk(caps.pdf);
      setDraft({ title: full.title, lens: full.lens, intro: full.intro });
      setRev((r) => r + 1); setError('');
    } catch (e) { setError((e as Error).message); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  // Every change goes through here: save, rebuild the document, reload the preview.
  async function save(body: object, message = '') {
    setBusy('save'); setNotice('');
    try { await api(`/portfolios/${id}`, { method: 'PUT', body }); await load(); if (message) setNotice(message); }
    catch (e) { setError((e as Error).message); }
    setBusy('');
  }

  async function draftIntro() {
    setBusy('intro'); setError(''); setIntroNote(null);
    try {
      const r = await api<{ intro: string; notes: string; flags: { text: string; detail: string }[] }>(`/portfolios/${id}/draft-intro`, { method: 'POST', body: {} });
      setDraft((d) => ({ ...d, intro: r.intro })); // placed in the box to edit; nothing is saved until you save
      setIntroNote({ notes: r.notes, flags: r.flags });
    } catch (e) { setError((e as Error).message); }
    setBusy('');
  }

  async function exportAs(format: 'html' | 'pdf' | 'md', label: string) {
    setBusy(format); setNotice(''); setError('');
    try { const name = await download(`/portfolios/${id}/export?format=${format}`); setNotice(`${label} saved as ${name}. A copy is kept in the library's exports folder.`); }
    catch (e) { setError((e as Error).message); }
    setBusy('');
  }

  if (!p) return error ? <ErrorBanner error={error} /> : null;

  const ids = p.project_ids;
  const byId = new Map(projects.map((x) => [x.id, x]));
  const move = (i: number, d: -1 | 1) => {
    const next = [...ids]; [next[i], next[i + d]] = [next[i + d], next[i]];
    void save({ project_ids: next });
  };
  const addable = projects.filter((x) => !ids.includes(x.id));
  const dirty = draft.title !== p.title || draft.lens !== p.lens || draft.intro !== p.intro;
  const previewUrl = `/api/portfolios/${id}/preview?user=${getCurrentUserId()}&theme=${p.theme}&v=${rev}`;

  return (
    <>
      <button className="back" onClick={() => go('/portfolios')}>← All portfolios</button>
      <div className="pagehead"><h1>{p.title}</h1></div>
      <ErrorBanner error={error} />
      {notice && <div className="panel" style={{ marginBottom: 18 }}>{notice}</div>}

      <div className="pv">
        <div className="pv-controls stack">
          <div className="panel stack">
            <div className="eyebrow">Look</div>
            <div className="themes">
              {themes.map((t) => (
                <button key={t.slug} className="theme" aria-pressed={p.theme === t.slug} disabled={busy === 'save'} onClick={() => save({ theme: t.slug })}>
                  <b>{t.name}</b><span>{t.description}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="panel stack">
            <div className="eyebrow">Words</div>
            <Field label="Title"><input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></Field>
            <Field label="Angle">
              <input list="lenses2" value={draft.lens} onChange={(e) => setDraft({ ...draft, lens: e.target.value })} />
              <datalist id="lenses2">{LENSES.map((l) => <option key={l} value={l} />)}</datalist>
            </Field>
            <Field label="Introduction (your words; blank lines make paragraphs)">
              <textarea rows={7} value={draft.intro} onChange={(e) => setDraft({ ...draft, intro: e.target.value })} />
            </Field>
            <div className="row">
              <button className="btn small" disabled={!!busy || ids.length === 0} onClick={draftIntro}
                title="Drafts from your projects and the ideas running through them. Nothing is saved until you save.">
                {busy === 'intro' ? 'Drafting…' : draft.intro.trim() ? 'Draft a fresh introduction' : 'Draft an introduction'}
              </button>
            </div>
            {introNote && (
              <div className="faint" style={{ display: 'grid', gap: 4 }}>
                <span>Drafted in the box above. Edit it, then save.</span>
                {introNote.flags.map((f, n) => <span key={n}>Check “{f.text}”: {f.detail}.</span>)}
                {introNote.notes && <span>Claude's note: {introNote.notes}</span>}
              </div>
            )}
            <button className="btn primary" disabled={!dirty || !draft.title.trim() || busy === 'save'} onClick={() => save(draft)}>Save words</button>
          </div>

          <div className="panel stack">
            <div className="spread"><div className="eyebrow">Projects ({ids.length})</div>
              <button className="btn small ghost" disabled={busy === 'save'} title="Pick up new milestones, images and summaries from the library"
                onClick={() => save({}, 'Refreshed from your library.')}>Refresh from library</button></div>
            <div className="plist">
              {ids.map((pid, i) => (
                <div className="prow" key={pid}>
                  <span>{byId.get(pid)?.title ?? `#${pid}`}</span>
                  <span className="row">
                    <button className="btn small ghost" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">↑</button>
                    <button className="btn small ghost" disabled={i === ids.length - 1} onClick={() => move(i, 1)} aria-label="Move down">↓</button>
                    <button className="btn small ghost danger" onClick={() => save({ project_ids: ids.filter((x) => x !== pid) })} aria-label="Remove">×</button>
                  </span>
                </div>
              ))}
            </div>
            {addable.length > 0 && (
              <select value="" aria-label="Add a project" onChange={(e) => e.target.value && save({ project_ids: [...ids, Number(e.target.value)] })}>
                <option value="">Add a project…</option>
                {addable.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
              </select>
            )}
          </div>

          <div className="panel stack">
            <div className="eyebrow">Export</div>
            <button className="btn" disabled={!!busy} onClick={() => exportAs('html', 'Website')}>{busy === 'html' ? 'Building…' : 'Website folder (.zip)'}</button>
            <button className="btn" disabled={!!busy || !pdfOk} title={pdfOk ? '' : 'Needs Google Chrome'} onClick={() => exportAs('pdf', 'PDF')}>{busy === 'pdf' ? 'Making PDF…' : 'PDF'}</button>
            <button className="btn" disabled={!!busy} onClick={() => exportAs('md', 'Markdown')}>{busy === 'md' ? 'Building…' : 'Markdown + images (.zip)'}</button>
            {!pdfOk && <span className="faint" style={{ fontSize: 12 }}>PDF needs Google Chrome, which wasn't found.</span>}
          </div>

          <button className="btn ghost danger" onClick={async () => {
            if (!confirm(`Delete "${p.title}"? Your projects aren't affected.`)) return;
            try { await api(`/portfolios/${id}`, { method: 'DELETE' }); go('/portfolios'); } catch (e) { setError((e as Error).message); }
          }}>Delete this portfolio</button>
        </div>

        <div className="pv-preview">
          <div className="spread" style={{ marginBottom: 10 }}>
            <span className="eyebrow">Preview</span>
            <a className="btn small ghost" href={previewUrl} target="_blank" rel="noreferrer">Open full page ↗</a>
          </div>
          <iframe title="Portfolio preview" src={previewUrl} sandbox="allow-same-origin" />
        </div>
      </div>
    </>
  );
}
