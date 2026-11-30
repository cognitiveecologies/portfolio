import type { DocEntry, DocMilestone, PortfolioDoc, RenderContext, Theme } from '../../shared/portfolio-doc.ts';
import { esc, imageTag, page, paragraphs, safeHref, themeCss, websHtml } from '../util.ts';

const CSS = new URL('./theme.css', import.meta.url);

// Logos are usually drawn dark on transparent, which vanishes on this background, so each sits on a light chip.
function milestone(m: DocMilestone, ctx: RenderContext): string {
  const logo = m.venue?.logo_file_id != null ? imageTag(ctx, m.venue.logo_file_id, m.venue.name, 'class="logo"') : '';
  const href = safeHref(m.url);
  const what = [m.venue?.name, m.title].filter(Boolean).join(' · ');
  const text = `<b>${esc(m.label)}</b> ${esc(what)}${m.date ? ` · ${esc(m.date)}` : ''}`;
  return `<li>${logo ? `<span class="chip">${logo}</span>` : ''}${href ? `<a href="${esc(href)}">${text}</a>` : `<span>${text}</span>`}</li>`;
}

function entry(e: DocEntry, ctx: RenderContext): string {
  const [first, ...rest] = e.images;
  const hero = first ? imageTag(ctx, first.file_id, first.alt || first.caption || e.title, 'class="hero-img"') : '';
  const meta = [e.kind, e.dates].filter(Boolean).join(' · ');
  const inner = `<div class="cap"><h3>${esc(e.title)}</h3><span class="meta">${esc(meta)}</span></div>
  <div class="text">
    ${e.subtitle ? `<p class="sub">${esc(e.subtitle)}</p>` : ''}
    ${e.blurb ? `<div class="blurb">${paragraphs(e.blurb)}</div>` : ''}
    ${e.quotes.map((q) => `<blockquote>${esc(q.text)}${q.attribution ? `<footer>${esc(q.attribution)}</footer>` : ''}</blockquote>`).join('')}
  </div>`;
  const grid = rest
    .map((i) => {
      const img = imageTag(ctx, i.file_id, i.alt || i.caption || e.title);
      return img ? `<figure>${img}${i.caption ? `<figcaption>${esc(i.caption)}</figcaption>` : ''}</figure>` : '';
    })
    .join('');
  const miles = e.milestones.length ? `<ul class="miles">${e.milestones.map((m) => milestone(m, ctx)).join('')}</ul>` : '';
  return hero
    ? `<article class="entry">${hero}${inner}${grid ? `<div class="grid">${grid}</div>` : ''}${miles}</article>`
    : `<article class="entry noimg">${inner}${miles}</article>`;
}

export const theme: Theme = {
  meta: { slug: 'gallery', name: 'Gallery', description: 'Dark and image-led: full-bleed pictures, light type, work shown before it is explained.' },
  render(doc: PortfolioDoc, ctx: RenderContext) {
    const body = `<div class="top"><b>${esc(doc.owner)}</b><span>Portfolio</span></div>
<header class="hero">
  <h1>${esc(doc.title)}</h1>
  ${doc.lens ? `<p class="lens">${esc(doc.lens)}</p>` : ''}
  ${doc.intro ? `<div class="intro">${paragraphs(doc.intro)}</div>` : ''}
</header>
${doc.sections.map((s) => `<section class="section">${s.heading ? `<h2>${esc(s.heading)}</h2>` : ''}${s.entries.map((e) => entry(e, ctx)).join('')}</section>`).join('\n')}
${websHtml(doc)}
<footer class="foot">${esc(doc.owner)}</footer>`;
    return page(doc, themeCss(CSS), body);
  },
};
