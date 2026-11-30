const USER_KEY = 'portfolio.userId';

export function getStoredUserId(): number | null {
  try {
    const n = Number(localStorage.getItem(USER_KEY));
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

let currentUserId: number | null = getStoredUserId();

export function setCurrentUserId(id: number) {
  currentUserId = id;
  try {
    localStorage.setItem(USER_KEY, String(id));
  } catch {
    /* storage blocked: the switcher just won't be remembered */
  }
}

function headers(json: boolean): Record<string, string> {
  const h: Record<string, string> = {};
  if (json) h['content-type'] = 'application/json';
  if (currentUserId != null) h['x-user-id'] = String(currentUserId);
  return h;
}

async function parse<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data as T;
}

export async function api<T>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
    headers: headers(opts.body !== undefined),
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  return parse<T>(res);
}

/** Multipart upload. `fields` ride along as form fields next to the file. */
export async function upload<T>(path: string, file: File, fields: Record<string, string> = {}): Promise<T> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append('file', file); // file last so multer sees the fields first
  const res = await fetch(`/api${path}`, { method: 'POST', headers: headers(false), body: form });
  return parse<T>(res);
}

export const fileUrl = (storedPath: string) => `/files/${encodeURIComponent(storedPath)}`;

export const countWords = (t: string) => (t.trim().match(/\S+/g) ?? []).length;

export function humanBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export const getCurrentUserId = () => currentUserId;

/** Fetches a file the server builds on demand and saves it, so a failure shows as a message, not a JSON page. */
export async function download(path: string): Promise<string> {
  const res = await fetch(`/api${path}`, { headers: headers(false) });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error ?? `Request failed (${res.status})`);
  }
  const disposition = res.headers.get('content-disposition') ?? '';
  const filename = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition)?.[1] ?? 'portfolio';
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = decodeURIComponent(filename);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return decodeURIComponent(filename);
}
