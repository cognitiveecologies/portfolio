/**
 * PortfolioDoc: what a portfolio *says*, with no design in it. A theme turns one of these into a page.
 * Themes see only this shape — never the database — so a new look is a new theme and nothing else.
 *
 * Every fact (a venue, a date, an award) carries the id of the record it came from, and every quote the id
 * of the item it was lifted from, so they can be checked against what you actually entered.
 */

export const DOC_VERSION = 1;

export interface PortfolioDoc {
  version: typeof DOC_VERSION;
  title: string;
  /** Whose portfolio this is, as it should appear on the page. */
  owner: string;
  /** The angle it's written for, e.g. "Creative writing". Free text; shown as a subtitle if present. */
  lens: string;
  /** Written by the owner (or, later, drafted in their voice). Plain text; blank lines separate paragraphs. */
  intro: string;
  sections: DocSection[];
  /** Ideas that recur across the selected projects, each with only the passages the writer chose to show. Optional. */
  webs?: DocWeb[];
  generated_at: string;
}

export interface DocWeb {
  web_id: number;
  /** The writer's own name for the idea. */
  name: string;
  /** The selected projects it runs through. */
  projects: { project_id: number; title: string }[];
  /** The writer's own words, copied exactly, each one pinned by them. */
  quotes: { passage_id: number; text: string }[];
}

export interface DocSection {
  id: string;
  /** May be blank for a single unlabelled run of entries. */
  heading: string;
  entries: DocEntry[];
}

export interface DocEntry {
  project_id: number;
  title: string;
  subtitle: string;
  /** "short story", "screenplay"... */
  kind: string;
  status: 'developing' | 'active' | 'complete' | 'archived';
  /** Already formatted: "2023–2025", "since 2024", or "". */
  dates: string;
  /** The project in the owner's words. */
  blurb: string;
  quotes: DocQuote[];
  images: DocImage[];
  milestones: DocMilestone[];
}

export interface DocQuote {
  /** Must appear verbatim in the item it cites. */
  text: string;
  source_item_id: number;
  /** Optional line under the quote, e.g. the title of the piece it comes from. */
  attribution: string;
}

export interface DocImage {
  file_id: number;
  alt: string;
  caption: string;
  credit: string;
}

export interface DocVenue {
  venue_id: number;
  name: string;
  url: string;
  /** A file id, resolved to a URL by whoever renders. Null when no logo was uploaded. */
  logo_file_id: number | null;
}

export interface DocMilestone {
  milestone_id: number;
  /** "published", "screened"... */
  type: string;
  /** Ready to print: "Published", "Shortlisted". */
  label: string;
  title: string;
  date: string;
  /** Empty, or an http(s) link. */
  url: string;
  note: string;
  venue: DocVenue | null;
}

/** What a theme is handed besides the doc: how to turn a file id into a URL for the page being produced. */
export interface RenderContext {
  fileUrl: (fileId: number) => string | null;
}

export interface ThemeMeta {
  slug: string;
  name: string;
  /** One line for the picker. */
  description: string;
}

export interface Theme {
  meta: ThemeMeta;
  /** A complete HTML document. Must be self-contained apart from images fetched through ctx.fileUrl. */
  render: (doc: PortfolioDoc, ctx: RenderContext) => string;
}
