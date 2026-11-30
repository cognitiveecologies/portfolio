import type { PortfolioDoc, RenderContext } from '../shared/portfolio-doc.ts';
import { STATUS_TEXT, milestoneLine } from '../themes/util.ts';

/** The same document as plain Markdown — for pasting into an application, or handing to another tool. */
export function renderMarkdown(doc: PortfolioDoc, ctx: RenderContext): string {
  const out: string[] = [`# ${doc.title}`, ''];
  if (doc.lens) out.push(`*${doc.lens}*`, '');
  out.push(`**${doc.owner}**`, '');
  if (doc.intro) out.push(doc.intro, '');

  for (const s of doc.sections) {
    if (s.heading) out.push(`## ${s.heading}`, '');
    for (const e of s.entries) {
      out.push(`### ${e.title}`, '');
      const meta = [e.kind, e.dates, STATUS_TEXT[e.status]].filter(Boolean).join(' · ');
      out.push(`*${e.subtitle ? `${e.subtitle} — ` : ''}${meta}*`, '');
      if (e.blurb) out.push(e.blurb, '');
      for (const q of e.quotes) {
        out.push(...q.text.split('\n').map((l) => `> ${l}`));
        if (q.attribution) out.push(`> — ${q.attribution}`);
        out.push('');
      }
      for (const i of e.images) {
        const src = ctx.fileUrl(i.file_id);
        if (!src) continue;
        out.push(`![${i.alt.replace(/[\[\]]/g, '')}](${src})`);
        const cap = [i.caption, i.credit && `Credit: ${i.credit}`].filter(Boolean).join(' · ');
        if (cap) out.push(`*${cap}*`);
        out.push('');
      }
      if (e.milestones.length) {
        for (const m of e.milestones) out.push(`- ${milestoneLine(m)}${m.url ? ` — <${m.url}>` : ''}`);
        out.push('');
      }
    }
  }
  if (doc.webs?.length) {
    out.push('## Recurring ideas', '');
    for (const w of doc.webs) {
      out.push(`### ${w.name}`, '');
      if (w.projects.length) out.push(`*Runs through ${w.projects.map((p) => p.title).join(', ')}*`, '');
      for (const q of w.quotes) out.push(...q.text.split('\n').map((l) => `> ${l}`), '');
    }
  }
  return `${out.join('\n').trim()}\n`;
}
