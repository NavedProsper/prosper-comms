import { createContext, useContext, useEffect, useState, type ComponentType } from 'react';
import { BrowserRouter, NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { api } from './lib/api';
import { ToastProvider } from './components/ui';
import { Overview } from './pages/Overview';
import { Consultants } from './pages/Consultants';
import { Drafts } from './pages/Drafts';
import { SentEmails } from './pages/SentEmails';
import { Replies } from './pages/Replies';
import { WhatsApp } from './pages/WhatsApp';
import { FollowUps } from './pages/FollowUps';
import { Team } from './pages/Team';
import { Reports } from './pages/Reports';
import { Settings } from './pages/Settings';
import { Login } from './pages/Login';

export interface User { id: number; email: string; name: string; role: 'Admin' | 'Manager' | 'Employee' }
const UserCtx = createContext<User | null>(null);
export const useUser = () => useContext(UserCtx)!;

/** Flat navigation map – routes are generated from it. */
const NAV: { path: string; label: string; icon: string; page: ComponentType }[] = [
  { path: '/', label: 'Dashboard Overview', icon: '◧', page: Overview },
  { path: '/consultants', label: 'Consultant Database', icon: '☰', page: Consultants },
  { path: '/drafts', label: 'AI Email Drafts', icon: '✎', page: Drafts },
  { path: '/sent', label: 'Gmail Sent Emails', icon: '➚', page: SentEmails },
  { path: '/replies', label: 'Gmail Replies', icon: '↩', page: Replies },
  { path: '/whatsapp', label: 'WhatsApp Messages', icon: '✆', page: WhatsApp },
  { path: '/followups', label: 'Follow-up Management', icon: '⏱', page: FollowUps },
  { path: '/team', label: 'Team Performance', icon: '◔', page: Team },
  { path: '/reports', label: 'Reports', icon: '▤', page: Reports },
  { path: '/settings', label: 'Settings / Integrations', icon: '⚙', page: Settings },
];

export default function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  useEffect(() => {
    api.get<User>('/auth/me').then(setUser).catch(() => setUser(null));
    const out = () => setUser(null);
    window.addEventListener('pc:unauthorized', out);
    return () => window.removeEventListener('pc:unauthorized', out);
  }, []);

  if (user === undefined) return null;
  if (!user) return <ToastProvider><Login onLogin={setUser} /></ToastProvider>;

  return (
    <UserCtx.Provider value={user}>
      <ToastProvider>
        <BrowserRouter>
          <div className="shell">
            <aside className="sidebar">
              <div className="brand"><b>Prosper Overseas</b><span>Communication Dashboard</span></div>
              <nav className="nav">
                {NAV.map((n) => (
                  <NavLink key={n.path} to={n.path} end={n.path === '/'}><span className="ico">{n.icon}</span>{n.label}</NavLink>
                ))}
              </nav>
              <div className="me">
                <b>{user.name}</b>{user.role} · {user.email}
                <div style={{ marginTop: 8 }}><button className="btn sm" onClick={() => api.post('/auth/logout').finally(() => setUser(null))}>Sign out</button></div>
              </div>
            </aside>
            <main className="main">
              <Routes>
                {NAV.map(({ path, page: Page }) => <Route key={path} path={path} element={<Page />} />)}
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </main>
          </div>
        </BrowserRouter>
      </ToastProvider>
    </UserCtx.Provider>
  );
}
