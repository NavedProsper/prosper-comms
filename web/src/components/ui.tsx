import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { statusTone, type DateRange, type Preset } from '../lib/format';

// ---------- Toasts ----------
interface Toast { id: number; text: string; error?: boolean }
const ToastCtx = createContext<(text: string, error?: boolean) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((text: string, error?: boolean) => {
    const id = Date.now() + Math.random();
    setItems((t) => [...t, { id, text, error }]);
    setTimeout(() => setItems((t) => t.filter((x) => x.id !== id)), error ? 7000 : 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts">{items.map((t) => <div key={t.id} className={`toast ${t.error ? 'error' : ''}`}>{t.text}</div>)}</div>
    </ToastCtx.Provider>
  );
}

// ---------- Data loading ----------
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    fn().then((d) => { if (alive) { setData(d); setError(null); } })
      .catch((e) => { if (alive) setError(e.message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { data, error, loading, reload: () => setTick((t) => t + 1), setData };
}

// ---------- Small pieces ----------
export const Badge = ({ children, tone }: { children: ReactNode; tone?: string }) => (
  <span className={`badge ${tone ?? statusTone(String(children))}`}>{children}</span>
);

export function Kpi({ label, value, hint, tone = 'accent' }: { label: string; value: ReactNode; hint?: string; tone?: string }) {
  return <div className={`card kpi ${tone}`}><div className="label">{label}</div><div className="value">{value}</div>{hint && <div className="hint">{hint}</div>}</div>;
}

export function PageHeader({ title, sub, children }: { title: string; sub?: string; children?: ReactNode }) {
  return <div className="topbar"><div><h1>{title}</h1>{sub && <div className="sub">{sub}</div>}</div><div className="spacer" />{children}</div>;
}

export function Modal({ title, onClose, children, footer, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog">
        <div className="modal-h"><h3 style={{ fontSize: 15 }}>{title}</h3><div className="spacer" /><button className="btn ghost sm" onClick={onClose}>✕</button></div>
        <div className="modal-b">{children}</div>
        {footer && <div className="modal-f">{footer}</div>}
      </div>
    </div>
  );
}

export function Drawer({ title, sub, onClose, children, actions }: { title: ReactNode; sub?: ReactNode; onClose: () => void; children: ReactNode; actions?: ReactNode }) {
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="drawer">
        <div className="drawer-h"><div><h2 style={{ fontSize: 17 }}>{title}</h2>{sub && <div className="muted small" style={{ marginTop: 2 }}>{sub}</div>}</div>
          <div className="spacer" />{actions}<button className="btn ghost" onClick={onClose}>✕</button></div>
        <div className="drawer-b">{children}</div>
      </div>
    </div>
  );
}

export const Alert = ({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'error' | 'ok'; children: ReactNode }) => <div className={`alert ${tone}`}>{children}</div>;
export const Loading = () => <div className="empty">Loading…</div>;
export const ErrorBox = ({ error }: { error: string }) => <Alert tone="error">{error}</Alert>;

const PRESETS: [Preset, string][] = [['all', 'All time'], ['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'This week'], ['month', 'This month'], ['custom', 'Custom']];
export function DateFilter({ value, onChange }: { value: DateRange; onChange: (r: DateRange) => void }) {
  return (
    <div className="row wrap">
      <div className="seg">{PRESETS.map(([p, l]) => <button key={p} className={value.preset === p ? 'on' : ''} onClick={() => onChange({ ...value, preset: p })}>{l}</button>)}</div>
      {value.preset === 'custom' && <>
        <input className="input" type="date" value={value.fromDay ?? ''} onChange={(e) => onChange({ ...value, fromDay: e.target.value })} />
        <span className="muted">to</span>
        <input className="input" type="date" value={value.toDay ?? ''} onChange={(e) => onChange({ ...value, toDay: e.target.value })} />
      </>}
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div className="field"><label>{label}</label>{children}</div>;
}
