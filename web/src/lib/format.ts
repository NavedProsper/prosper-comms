const TZ = 'Asia/Kolkata';

export const fmtDate = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: TZ }) : '—';
export const fmtDateTime = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: TZ }) : '—';
export const fmtTime = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: TZ }) : '—';

/** Date as YYYY-MM-DD in India time. */
export const istDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: TZ });

/** Start of an IST calendar day as a UTC ISO string. */
const istStart = (day: string) => new Date(`${day}T00:00:00+05:30`).toISOString();
const addDays = (day: string, n: number) => { const d = new Date(`${day}T12:00:00+05:30`); d.setDate(d.getDate() + n); return istDay(d); };

export type Preset = 'all' | 'today' | 'yesterday' | 'week' | 'month' | 'custom';
export interface DateRange { preset: Preset; fromDay?: string; toDay?: string }

/** Converts a preset/custom range to [from, to) ISO bounds in India time. */
export function rangeBounds(r: DateRange): { from?: string; to?: string } {
  const today = istDay(new Date());
  switch (r.preset) {
    case 'today': return { from: istStart(today), to: istStart(addDays(today, 1)) };
    case 'yesterday': return { from: istStart(addDays(today, -1)), to: istStart(today) };
    case 'week': {
      const dow = (new Date(`${today}T12:00:00+05:30`).getDay() + 6) % 7; // Monday = 0
      return { from: istStart(addDays(today, -dow)), to: istStart(addDays(today, 1)) };
    }
    case 'month': return { from: istStart(`${today.slice(0, 7)}-01`), to: istStart(addDays(today, 1)) };
    case 'custom': return { from: r.fromDay ? istStart(r.fromDay) : undefined, to: r.toDay ? istStart(addDays(r.toDay, 1)) : undefined };
    default: return {};
  }
}

export const qs = (o: Record<string, string | number | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const parseJson = <T,>(s: string | null | undefined, fallback: T): T => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };

export function statusTone(s?: string | null): string {
  switch (s) {
    case 'Positive response': case 'Partner': case 'Approved': case 'Sent': case 'Delivered': case 'Read': case 'Completed': return 'green';
    case 'Meeting requested': case 'Partnership discussion': case 'Information requested': case 'Replied': return 'violet';
    case 'Initial email sent': case 'Pending approval': case 'Queued': case 'Sending': return 'blue';
    case 'No response': case 'Pending': case 'Draft': return 'amber';
    case 'Not interested': case 'Rejected': case 'Failed': return 'red';
    default: return '';
  }
}
