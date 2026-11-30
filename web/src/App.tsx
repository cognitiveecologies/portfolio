import { useCallback, useEffect, useState } from 'react';
import type { User } from '../../shared/types.ts';
import { api, getStoredUserId, setCurrentUserId } from './api.ts';
import { ErrorBanner, Field, Modal } from './ui.tsx';
import { Projects } from './Projects.tsx';
import { ProjectView } from './ProjectView.tsx';
import { Library } from './Library.tsx';
import { Venues } from './Venues.tsx';
import { PortfolioFiles } from './PortfolioFiles.tsx';
import { Appception } from './Appception.tsx';
import { Portfolios } from './Portfolios.tsx';
import { Lenses } from './Lenses.tsx';
import { PortfolioView } from './PortfolioView.tsx';
import { Inbox } from './Inbox.tsx';
import { Webs } from './Webs.tsx';
import type { Inbox as InboxData } from '../../shared/types.ts';

type Route = { page: 'projects' } | { page: 'project'; id: number } | { page: 'library' } | { page: 'venues' } | { page: 'files' } | { page: 'appception' } | { page: 'portfolios' } | { page: 'portfolio'; id: number } | { page: 'lenses' } | { page: 'inbox' } | { page: 'webs' };

function parseHash(): Route {
  const [, page, id] = window.location.hash.split('/');
  if (page === 'project' && Number(id) > 0) return { page: 'project', id: Number(id) };
  if (page === 'portfolio' && Number(id) > 0) return { page: 'portfolio', id: Number(id) };
  if (page === 'portfolios') return { page };
  if (page === 'library' || page === 'venues' || page === 'files' || page === 'appception' || page === 'lenses' || page === 'inbox' || page === 'webs') return { page };
  return { page: 'projects' };
}

export const go = (path: string) => { window.location.hash = path; };

export function App() {
  const [users, setUsers] = useState<User[]>([]);
  const [userId, setUserId] = useState<number | null>(null);
  const [route, setRoute] = useState<Route>(parseHash);
  const [menu, setMenu] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const [waiting, setWaiting] = useState(0);

  useEffect(() => {
    const on = () => setRoute(parseHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  const loadUsers = useCallback(async () => {
    try {
      const list = await api<User[]>('/users');
      setUsers(list);
      const stored = getStoredUserId();
      const pick = list.find((u) => u.id === stored) ?? list.find((u) => u.is_default) ?? list[0];
      if (pick) { setCurrentUserId(pick.id); setUserId(pick.id); }
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => { void loadUsers(); }, [loadUsers]);

  const user = users.find((u) => u.id === userId);

  // Optional sources: their pages appear only when the server has them configured.
  const [integrations, setIntegrations] = useState({ appception: false, notesIndex: false, projectsDir: false });
  useEffect(() => { api<typeof integrations>('/integrations').then(setIntegrations).catch(() => {}); }, []);

  // How many proposals are waiting, for the nav. Looked up again on each page change; a miss just shows no number.
  useEffect(() => {
    if (userId == null) return;
    api<InboxData>('/inbox').then((d) => setWaiting(d.items.length)).catch(() => setWaiting(0));
  }, [userId, route.page]);

  function switchTo(u: User) {
    setCurrentUserId(u.id);
    setUserId(u.id);
    setMenu(false);
    go('/projects'); // a project id from the other library would 404
  }

  // Accent follows the profile so it is always obvious whose library is open.
  useEffect(() => {
    if (user) document.documentElement.style.setProperty('--accent', user.accent_color);
  }, [user]);

  const nav: [Route['page'], string][] = [['inbox', waiting ? `What's new · ${waiting}` : "What's new"], ['projects', 'Projects'], ['portfolios', 'Portfolios'], ['lenses', 'Lenses'], ['library', 'Library'], ['venues', 'Venues'], ['files', 'CV & files']];
  // Appception's library is the main profile's, so only that profile is shown the link.
  if (user?.is_default && integrations.notesIndex) nav.push(['webs', 'Webs']);
  if (user?.is_default && integrations.appception) nav.push(['appception', 'Appception']);
  const active = route.page === 'project' ? 'projects' : route.page === 'portfolio' ? 'portfolios' : route.page;

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand" onClick={() => go('/projects')}>Port<span>folio</span></div>
        <nav className="nav">
          {nav.map(([page, label]) => (
            <button key={page} aria-current={active === page ? 'page' : undefined} onClick={() => go(`/${page}`)}>{label}</button>
          ))}
        </nav>
        {user && (
          <div className="who">
            <button onClick={() => setMenu((m) => !m)} aria-haspopup="menu" aria-expanded={menu}>
              <span className="dot">{user.name.charAt(0).toUpperCase()}</span>{user.name}
            </button>
            {menu && (
              <div className="menu" role="menu">
                {users.map((u) => (
                  <button key={u.id} role="menuitem" onClick={() => switchTo(u)}>
                    <span className="dot" style={{ background: u.accent_color }}>{u.name.charAt(0).toUpperCase()}</span>
                    {u.name}{u.id === userId ? ' ✓' : ''}
                  </button>
                ))}
                <hr />
                <button role="menuitem" onClick={() => { setMenu(false); setAdding(true); }}>Add a profile…</button>
                <button role="menuitem" onClick={() => { setMenu(false); setEditing(true); }}>Rename or recolour {user.name}…</button>
              </div>
            )}
          </div>
        )}
      </header>

      <ErrorBanner error={error} />
      {/* Keyed on the profile so every page reloads when you switch. */}
      {user && (
        <main key={user.id}>
          {route.page === 'inbox' && <Inbox onCount={setWaiting} />}
          {route.page === 'webs' && (user.is_default ? <Webs /> : <ErrorBanner error="Webs belong to the main profile." />)}
          {route.page === 'projects' && <Projects />}
          {route.page === 'project' && <ProjectView id={route.id} />}
          {route.page === 'portfolios' && <Portfolios />}
          {route.page === 'portfolio' && <PortfolioView id={route.id} />}
          {route.page === 'library' && <Library />}
          {route.page === 'venues' && <Venues />}
          {route.page === 'lenses' && <Lenses />}
          {route.page === 'files' && <PortfolioFiles />}
          {route.page === 'appception' && (user.is_default ? <Appception /> : <ErrorBanner error="Appception's library belongs to the main profile." />)}
        </main>
      )}
      {adding && <AddProfile onClose={() => setAdding(false)} onCreated={async (u) => { setAdding(false); await loadUsers(); switchTo(u); }} />}
      {editing && user && <AddProfile existing={user} onClose={() => setEditing(false)} onCreated={async () => { setEditing(false); await loadUsers(); }} />}
    </div>
  );
}

const ACCENTS = ['#4f6d7a', '#8a6fb0', '#5f9a7a', '#c2703d', '#b5586a', '#c9a13f'];

function AddProfile({ existing, onClose, onCreated }: { existing?: User; onClose: () => void; onCreated: (u: User) => void }) {
  const [name, setName] = useState(existing?.name ?? '');
  const [accent, setAccent] = useState(existing?.accent_color ?? ACCENTS[0]);
  const [error, setError] = useState('');
  async function save() {
    try {
      onCreated(existing
        ? await api<User>(`/users/${existing.id}`, { method: 'PUT', body: { name, accent_color: accent } })
        : await api<User>('/users', { body: { name, accent_color: accent } }));
    }
    catch (e) { setError((e as Error).message); }
  }
  return (
    <Modal title={existing ? 'Edit profile' : 'Add a profile'} onClose={onClose}>
      <div className="stack">
        <ErrorBanner error={error} />
        {!existing && <p className="dim" style={{ margin: 0 }}>Each profile has its own projects, venues and files. Nothing is shared between them.</p>}
        <Field label="Name"><input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} /></Field>
        <Field label="Colour">
          <div className="row">
            {ACCENTS.map((c) => (
              <button key={c} onClick={() => setAccent(c)} aria-label={c} aria-pressed={accent === c}
                style={{ width: 30, height: 30, borderRadius: '50%', background: c, cursor: 'pointer',
                  border: accent === c ? '2px solid var(--text)' : '2px solid transparent' }} />
            ))}
          </div>
        </Field>
      </div>
      <div className="foot">
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!name.trim()} onClick={save}>{existing ? 'Save' : 'Add profile'}</button>
      </div>
    </Modal>
  );
}
