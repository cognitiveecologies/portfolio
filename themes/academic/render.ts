import type { DocEntry, DocMilestone, PortfolioDoc, RenderContext, Theme } from '../../shared/portfolio-doc.ts';
import { STATUS_TEXT, esc, imageTag, page, paragraphs, safeHref, themeCss, websHtml } from '../util.ts';

const CSS = new URL('./theme.css', import.meta.url);

/** A citation-style line: Label. Venue, Title (date). */
function cite(m: DocMilestone, ctx: RenderContext): string {
  const logo = m.venue?.logo_file_id != null ? imageTag(ctx, m.venue.logo_file_id, '', 'class="lg"') : '';
  const href = safeHref(m.url);
  const where = [m.venue?.name, m.title].filter(Boolean).join(', ');
  const core = href ? `<a href="${esc(href)}">${esc(where)}</a>` : esc(where);
  return `<li>${logo}<i>${esc(m.label)}.</i> ${core}${m.date ? ` (${esc(m.date)})` : ''}${m.note ? `. ${esc(m.note)}` : ''}</li>`;
}

function entry(e: DocEntry, ctx: RenderContext): string {
  const meta = [e.kind, e.dates, STATUS_TEXT[e.status]].filter(Boolean).join(' · ');
  const figs = e.images
    .slice(0, 2) // a CV-like page shows the work, not a gallery
    .map((i) => {
      const img = imageTag(ctx, i.file_id, i.alt || i.caption || e.title);
      const cap = [i.caption, i.credit && `Credit: ${i.credit}`].filter(Boolean).join('. ');
      return img ? `<figure>${img}${cap ? `<figcaption>${esc(cap)}</figcaption>` : ''}</figure>` : '';
    })
    .join('');
  return `<div class="entry">
  <h3>${esc(e.title)}${e.subtitle ? ` <em>— ${esc(e.subtitle)}</em>` : ''}</h3>
  <p class="meta">${esc(meta)}</p>
  ${e.blurb ? `<div class="blurb">${paragraphs(e.blurb)}</div>` : ''}
  ${e.quotes.map((q) => `<blockquote>“${esc(q.text)}”${q.attribution ? `<footer>${esc(q.attribution)}</footer>` : ''}</blockquote>`).join('')}
  ${figs}
  ${e.milestones.length ? `<ol class="cites">${e.milestones.map((m) => cite(m, ctx)).join('')}</ol>` : ''}
</div>`;
}

export const theme: Theme = {
  meta: { slug: 'academic', name: 'Academic', description: 'A restrained CV-style page: serif text, citation-formatted publications, no decoration.' },
  render(doc: PortfolioDoc, ctx: RenderContext) {
    const body = `<div class="wrap">
<header><p class="owner">${esc(doc.owner)}</p><h1>${esc(doc.title)}</h1>${doc.lens ? `<p class="lens">${esc(doc.lens)}</p>` : ''}</header>
${doc.intro ? `<div class="intro">${paragraphs(doc.intro)}</div>` : ''}
${doc.sections.map((s) => `<section>${s.heading ? `<h2>${esc(s.heading)}</h2>` : ''}${s.entries.map((e) => entry(e, ctx)).join('')}</section>`).join('\n')}
${websHtml(doc)}
<footer class="end">${esc(doc.owner)}</footer>
</div>`;
    return page(doc, themeCss(CSS), body);
  },
};
