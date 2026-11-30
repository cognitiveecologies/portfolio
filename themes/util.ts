import { readFileSync } from 'node:fs';
import type { DocEntry, DocMilestone, PortfolioDoc } from '../shared/portfolio-doc.ts';

/** Escapes text for HTML content and attribute values. Every piece of user text goes through this. */
export function esc(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Only http(s) and mailto links survive; anything else (javascript:, data:) becomes no link at all. */
export function safeHref(url: string): string {
  const u = url.trim();
  return /^(https?:\/\/|mailto:)/i.test(u) ? u : '';
}

/** Blank-line-separated text as paragraphs. */
export function paragraphs(text: string, cls = ''): string {
  return text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p${cls ? ` class="${cls}"` : ''}>${esc(p).replace(/\n/g, '<br>')}</p>`)
    .join('\n');
}

export const STATUS_TEXT: Record<DocEntry['status'], string> = {
  developing: 'In development', active: 'Ongoing', complete: 'Complete', archived: 'Archived',
};

/** "Published — The Lamplight Review, Issue 52 (2025)". Plain text, for the academic list and Markdown. */
export function milestoneLine(m: DocMilestone): string {
  const where = [m.venue?.name, m.title].filter(Boolean).join(', ');
  return `${m.label}${where ? ` — ${where}` : ''}${m.date ? ` (${m.date})` : ''}`;
}

export function imageTag(
  ctx: { fileUrl: (id: number) => string | null },
  fileId: number,
  alt: string,
  attrs = '',
): string {
  const src = ctx.fileUrl(fileId);
  return src ? `<img src="${esc(src)}" alt="${esc(alt)}"${attrs ? ` ${attrs}` : ''}>` : '';
}

/** The "Recurring ideas" block every theme shares: the writer's own names for ideas and the words they chose to show under each. */
export function websHtml(doc: PortfolioDoc): string {
  const webs = doc.webs ?? [];
  if (webs.length === 0) return '';
  return `<section class="webs"><h2>Recurring ideas</h2>${webs.map((w) => `<div class="web">
<h3>${esc(w.name)}</h3>
${w.projects.length ? `<p class="runs">Runs through ${w.projects.map((p) => esc(p.title)).join(', ')}</p>` : ''}
${w.quotes.map((q) => `<blockquote>${esc(q.text)}</blockquote>`).join('')}
</div>`).join('')}</section>`;
}

export const allEntries = (doc: PortfolioDoc): DocEntry[] => doc.sections.flatMap((s) => s.entries);

/** The page shell every theme shares: charset, viewport, title, and the theme's CSS inlined. */
export function page(doc: PortfolioDoc, css: string, body: string, bodyClass = ''): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(doc.title)}</title>
<style>${css}</style>
</head>
<body${bodyClass ? ` class="${bodyClass}"` : ''}>
${body}
</body>
</html>
`;
}

const cssCache = new Map<string, string>();

/** A theme's stylesheet. Cached in production; re-read on every render otherwise, so edits show up on refresh. */
export function themeCss(url: URL): string {
  if (process.env.NODE_ENV !== 'production') return readFileSync(url, 'utf8');
  if (!cssCache.has(url.href)) cssCache.set(url.href, readFileSync(url, 'utf8'));
  return cssCache.get(url.href)!;
}
