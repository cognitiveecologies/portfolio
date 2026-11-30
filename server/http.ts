import type { Request, Response, NextFunction } from 'express';

export const str = (v: unknown) => (typeof v === 'string' ? v : '');
export const trimmed = (v: unknown) => str(v).trim();

export const intOrNull = (v: unknown) => {
  const n = Number(v);
  return v === '' || v == null || !Number.isFinite(n) ? null : Math.round(n);
};

export function intOrThrow(v: unknown, what: string): number {
  const n = intOrNull(v);
  if (n == null) throw new HttpError(400, `${what} is required.`);
  return n;
}

/** One of `allowed`, or the first entry when the value isn't recognised. */
export function oneOf<T extends string>(v: unknown, allowed: readonly T[]): T {
  const s = str(v);
  return (allowed as readonly string[]).includes(s) ? (s as T) : allowed[0];
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Wraps a handler so a thrown error becomes a JSON error response rather than a hang. */
export function route(fn: (req: Request, res: Response) => unknown | Promise<unknown>) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const out = await fn(req, res);
      if (out !== undefined && !res.headersSent) res.json(out);
    } catch (e) {
      next(e);
    }
  };
}

export function slugify(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
}
