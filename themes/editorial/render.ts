import type { DocEntry, DocMilestone, PortfolioDoc, RenderContext, Theme } from '../../shared/portfolio-doc.ts';
import { STATUS_TEXT, esc, imageTag, page, paragraphs, safeHref, themeCss, websHtml } from '../util.ts';

const CSS = new URL('./theme.css', import.meta.url);

function milestone(m: DocMilestone, ctx: RenderContext): string {
  const logo = m.venue?.logo_file_id != null ? imageTag(ctx, m.venue.logo_file_id, m.venue.name, 'class="logo"') : '';
  const href = safeHref(m.url);
  const what = [m.venue?.name, m.title].filter(Boolean).join(' · ');
  const text = href ? `<a href="${esc(href)}">${esc(what)}</a>` : esc(what);
  return `<li><span>${logo}</span><span><span class="lab">${esc(m.label)}</span>${text}${m.date ? ` <span class="d">${esc(m.date)}</span>` : ''}${m.note ? `<br><span class="d">${esc(m.note)}</span>` : ''}</span></li>`;
}

function entry(e: DocEntry, ctx: RenderContext): string {
  const figs = e.images
    .map((i) => {
      const img = imageTag(ctx, i.file_id, i.alt || i.caption || e.title);
      if (!img) return '';
      const cap = [i.caption, i.credit && `Credit: ${i.credit}`].filter(Boolean).join(' · ');
      return `<figure>${img}${cap ? `<figcaption>${esc(cap)}</figcaption>` : ''}</figure>`;
    })
    .join('');
  return `<article class="entry">
  <div class="side">${e.kind ? `<span class="kind">${esc(e.kind)}</span>` : ''}${e.dates ? `<span>${esc(e.dates)}</span><br>` : ''}<span class="status">${STATUS_TEXT[e.status]}</span></div>
  <div>
    <h3>${esc(e.title)}</h3>
    ${e.subtitle ? `<p class="sub">${esc(e.subtitle)}</p>` : ''}
    ${e.blurb ? `<div class="blurb">${paragraphs(e.blurb)}</div>` : ''}
    ${e.quotes.map((q) => `<blockquote>${esc(q.text)}${q.attribution ? `<footer>${esc(q.attribution)}</footer>` : ''}</blockquote>`).join('')}
    ${figs ? `<div class="figs">${figs}</div>` : ''}
    ${e.milestones.length ? `<ul class="miles">${e.milestones.map((m) => milestone(m, ctx)).join('')}</ul>` : ''}
  </div>
</article>`;
}

export const theme: Theme = {
  meta: { slug: 'editorial', name: 'Editorial', description: 'Magazine-style: big serif type, a quiet side column, pull-quotes, logos in a ruled list.' },
  render(doc: PortfolioDoc, ctx: RenderContext) {
    const body = `<div class="wrap">
<header class="mast">
  <p class="owner">${esc(doc.owner)}</p>
  <h1>${esc(doc.title)}</h1>
  ${doc.lens ? `<p class="lens">${esc(doc.lens)}</p>` : ''}
  ${doc.intro ? `<div class="intro">${paragraphs(doc.intro)}</div>` : ''}
</header>
${doc.sections.map((s) => `<section class="section">${s.heading ? `<h2>${esc(s.heading)}</h2>` : ''}${s.entries.map((e) => entry(e, ctx)).join('')}</section>`).join('\n')}
${websHtml(doc)}
<footer class="foot">${esc(doc.owner)}</footer>
</div>`;
    return page(doc, themeCss(CSS), body);
  },
};
