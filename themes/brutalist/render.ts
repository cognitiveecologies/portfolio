import type { DocEntry, DocMilestone, PortfolioDoc, RenderContext, Theme } from '../../shared/portfolio-doc.ts';
import { STATUS_TEXT, esc, imageTag, page, paragraphs, safeHref, themeCss, websHtml } from '../util.ts';

const CSS = new URL('./theme.css', import.meta.url);

function milestone(m: DocMilestone, ctx: RenderContext): string {
  const logo = m.venue?.logo_file_id != null ? imageTag(ctx, m.venue.logo_file_id, m.venue.name, 'class="logo"') : '';
  const href = safeHref(m.url);
  const what = [m.venue?.name, m.title].filter(Boolean).join(' / ');
  return `<tr><td class="lab">${esc(m.label)}</td><td class="lg">${logo}</td><td>${href ? `<a href="${esc(href)}">${esc(what)}</a>` : esc(what)}${m.note ? `<br>${esc(m.note)}` : ''}</td><td class="dt">${esc(m.date)}</td></tr>`;
}

function entry(e: DocEntry, n: number, ctx: RenderContext): string {
  const figs = e.images
    .map((i) => {
      const img = imageTag(ctx, i.file_id, i.alt || i.caption || e.title);
      return img ? `<figure>${img}${i.caption ? `<figcaption>${esc(i.caption)}</figcaption>` : ''}</figure>` : '';
    })
    .join('');
  return `<article class="entry" id="p${e.project_id}">
  <div class="num">${String(n).padStart(2, '0')}</div>
  <div class="main">
    <h3>${esc(e.title)}</h3>
    ${e.subtitle ? `<p class="sub">${esc(e.subtitle)}</p>` : ''}
    <div class="facts">${e.kind ? `<span>${esc(e.kind)}</span>` : ''}${e.dates ? `<span>${esc(e.dates)}</span>` : ''}<span class="st">${STATUS_TEXT[e.status]}</span></div>
    ${e.blurb ? `<div class="blurb">${paragraphs(e.blurb)}</div>` : ''}
    ${e.quotes.map((q) => `<blockquote>“${esc(q.text)}”${q.attribution ? `<footer>${esc(q.attribution)}</footer>` : ''}</blockquote>`).join('')}
    ${figs ? `<div class="figs">${figs}</div>` : ''}
    ${e.milestones.length ? `<table class="miles">${e.milestones.map((m) => milestone(m, ctx)).join('')}</table>` : ''}
  </div>
</article>`;
}

export const theme: Theme = {
  meta: { slug: 'brutalist', name: 'Index', description: 'Loud and structural: monospace, heavy rules, a numbered index, black and yellow.' },
  render(doc: PortfolioDoc, ctx: RenderContext) {
    const all = doc.sections.flatMap((s) => s.entries);
    let n = 0;
    const body = `<div class="wrap">
<header class="head"><span class="tag">${esc(doc.owner)}</span><h1>${esc(doc.title)}</h1>${doc.lens ? `<p class="lens">${esc(doc.lens)}</p>` : ''}</header>
${doc.intro ? `<div class="intro">${paragraphs(doc.intro)}</div>` : ''}
${all.length > 1 ? `<nav class="toc">${all.map((e) => `<a href="#p${e.project_id}">${esc(e.title)}<span>${esc(e.kind)}</span></a>`).join('')}</nav>` : ''}
${doc.sections.map((s) => `<section class="section">${s.heading ? `<h2>${esc(s.heading)}</h2>` : ''}${s.entries.map((e) => entry(e, ++n, ctx)).join('')}</section>`).join('\n')}
${websHtml(doc)}
<footer class="foot">${esc(doc.owner)}</footer>
</div>`;
    return page(doc, themeCss(CSS), body);
  },
};
