export class ApiError extends Error {
  constructor(public status: number, message: string, public details?: any) { super(message); }
}

async function request<T>(method: string, url: string, body?: unknown, raw?: boolean): Promise<T> {
  const res = await fetch(`/api${url}`, {
    method,
    credentials: 'same-origin',
    headers: { 'x-requested-with': 'prosper-comms', ...(body !== undefined && !raw ? { 'Content-Type': 'application/json' } : {}) },
    body: body === undefined ? undefined : raw ? (body as BodyInit) : JSON.stringify(body),
  });
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    if (res.status === 401 && !url.startsWith('/auth/')) window.dispatchEvent(new Event('pc:unauthorized'));
    throw new ApiError(res.status, j.error ?? `Request failed (${res.status})`, j.details);
  }
  const ct = res.headers.get('content-type') ?? '';
  return (ct.includes('application/json') ? res.json() : res.blob()) as Promise<T>;
}

export const api = {
  get: <T = any>(url: string) => request<T>('GET', url),
  post: <T = any>(url: string, body: unknown = {}) => request<T>('POST', url, body),
  put: <T = any>(url: string, body: unknown) => request<T>('PUT', url, body),
  patch: <T = any>(url: string, body: unknown) => request<T>('PATCH', url, body),
  del: <T = any>(url: string) => request<T>('DELETE', url),
  upload: <T = any>(url: string, file: File) => request<T>('POST', url, file, true),
};

export async function exportTable(filename: string, format: 'csv' | 'xlsx', columns: { key: string; label: string }[], rows: Record<string, unknown>[]) {
  const blob = await request<Blob>('POST', '/export', { filename, format, columns, rows });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${filename}.${format}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
