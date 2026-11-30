/**
 * The record of what you've made. Everything here is entered by hand or imported;
 * nothing in these tables is ever written by Claude. Generated material lives in
 * `entries` and `versions` as PortfolioDoc JSON (see shared/portfolio-doc.ts), so the
 * facts stay separable from the prose written about them.
 */

export interface User {
  id: number;
  name: string;
  slug: string;
  accent_color: string;
  is_default: number;
  created_at: string;
}

/** developing: still accruing material. complete: the work itself has ended. */
export type ProjectStatus = 'developing' | 'active' | 'complete' | 'archived';

export const PROJECT_STATUSES: ProjectStatus[] = ['developing', 'active', 'complete', 'archived'];

export interface Project {
  id: number;
  user_id: number;
  title: string;
  slug: string;
  /** A one-line positioning phrase, e.g. "a short story about the Burren". */
  subtitle: string;
  /** Free text: screenplay, short story, installation, research thread... */
  kind: string;
  status: ProjectStatus;
  started_at: string;
  completed_at: string;
  /** Your own description, in your words. Claude reads it; Claude never writes it. */
  summary: string;
  created_at: string;
}

/**
 * work: the piece itself. draft: an earlier version of it. image/moodboard: visual
 * material. document: pitch deck, treatment, description, research. note: a thought.
 * press: something someone else wrote about it. statement: your own account of the project (a project
 * description, artist statement, abstract, proposal or bio), as opposed to a letter written to someone.
 */
export type ItemType = 'work' | 'draft' | 'image' | 'moodboard' | 'document' | 'statement' | 'note' | 'press';

export const ITEM_TYPES: ItemType[] = ['work', 'draft', 'image', 'moodboard', 'document', 'statement', 'note', 'press'];

export interface Item {
  id: number;
  project_id: number;
  item_type: ItemType;
  title: string;
  /** Pasted or extracted text. Pull-quotes are verified against this exact string. */
  body: string;
  file_id: number | null;
  caption: string;
  credit: string;
  /** manual, or the app it was imported from. */
  source: string;
  /** The id this row had in its source app, so re-importing updates instead of duplicating. */
  source_ref: string;
  /** JSON about where an imported item came from. Empty for items entered by hand. */
  source_meta: string;
  position: number;
  created_at: string;
}

/** project: belongs to one project. portfolio: CV, headshot, bio — yours as a whole. */
export type FileScope = 'project' | 'portfolio';

export interface StoredFile {
  id: number;
  user_id: number;
  scope: FileScope;
  project_id: number | null;
  original_name: string;
  /** Relative to the uploads dir. Served at /files/<stored_path>. */
  stored_path: string;
  mime: string;
  bytes: number;
  /** Text pulled out of PDFs and .docx, so their contents are quotable and searchable. */
  extracted_text: string;
  /** What this file is, for portfolio-scope files: cv, bio, headshot, other. */
  label: string;
  created_at: string;
}

export interface Venue {
  id: number;
  user_id: number;
  name: string;
  url: string;
  logo_file_id: number | null;
  notes: string;
  created_at: string;
}

export type MilestoneType =
  | 'published' | 'screened' | 'exhibited' | 'performed' | 'shortlisted'
  | 'awarded' | 'commissioned' | 'funded' | 'press' | 'talk';

export const MILESTONE_TYPES: MilestoneType[] = [
  'published', 'screened', 'exhibited', 'performed', 'shortlisted',
  'awarded', 'commissioned', 'funded', 'press', 'talk',
];

export interface Milestone {
  id: number;
  project_id: number;
  venue_id: number | null;
  type: MilestoneType;
  title: string;
  date: string;
  url: string;
  note: string;
  position: number;
  created_at: string;
}

/** A project with its attached material, as the project page and Claude both see it. */
export interface ProjectDetail extends Project {
  items: Item[];
  files: StoredFile[];
  milestones: Milestone[];
}

/** One project name found in Appception, with what Portfolio knows about it. */
export interface AppceptionProject {
  name: string;
  doc_count: number;
  word_count: number;
  /** The Appception project this one grew out of, if Appception records one. Empty otherwise. */
  predecessor: string;
  links: { link_id: number; project_id: number; title: string; last_pulled_at: string; pending: number }[];
  suggestions: { project_id: number; title: string; score: number }[];
}

export interface AppceptionStatus {
  available: boolean;
  path: string;
  /** Includes a last entry named "(no project)" for writing Appception has no project for. */
  projects: AppceptionProject[];
}

export interface PullResult {
  added: number;
  updated: number;
  unchanged: number;
  /** Changed in both places since the last pull; left alone rather than overwritten. */
  conflicts: string[];
  /** Deleted here earlier, so not brought back. */
  skipped: number;
}

export const MILESTONE_LABELS: Record<MilestoneType, string> = {
  published: 'Published', screened: 'Screened', exhibited: 'Exhibited', performed: 'Performed',
  shortlisted: 'Shortlisted', awarded: 'Awarded', commissioned: 'Commissioned', funded: 'Funded',
  press: 'Press', talk: 'Talk',
};

export interface Portfolio {
  id: number;
  user_id: number;
  title: string;
  lens: string;
  intro: string;
  theme: string;
  /** The projects included, in order. The document is built from these. */
  project_ids: number[];
  created_at: string;
  updated_at: string;
}

export interface Lens {
  id: number;
  user_id: number;
  name: string;
  /** Who it is for, in a line. */
  description: string;
  /** What to lead with and how to frame things for that reader. Read by Claude when writing an entry. */
  audience_notes: string;
  position: number;
  created_at: string;
}

/** Something a check found in a generated entry. Shown to the person; never silently fixed or hidden. */
export interface EntryFlag {
  kind: 'quote_removed' | 'name' | 'achievement' | 'voice';
  /** The words concerned. */
  text: string;
  detail: string;
}

export interface Entry {
  id: number;
  project_id: number;
  lens_id: number;
  status: 'draft' | 'frozen';
  instruction: string;
  notes: string;
  created_at: string;
  updated_at: string;
}

/** What an automatic sync did, across every fed project. */
export interface SyncReport extends PullResult {
  at: string;
  projects: number;
  /** Only the projects where something arrived or changed. */
  changed: { project_id: number; title: string; added: number; updated: number; source?: 'appception' | 'index' | 'folder' }[];
}

export type InboxKind = 'new_project' | 'feed' | 'web' | 'milestone' | 'cv' | 'tech' | 'blanks' | 'dates' | 'stale_entry';

/** A summary, subtitle and kind put together from sentences the writer already wrote. Nothing in it is new text. */
export interface BlanksDraft {
  summary: string;
  /** Each sentence of the summary and the item it was copied from. */
  parts: { text: string; item_id: number; item_title: string }[];
  subtitle: string;
  kind: string;
  notes: string;
  /** Sentences Claude offered that were not found word for word in the project, and so were left out. */
  dropped: number;
  flags: EntryFlag[];
}

export interface InboxItem {
  key: string;
  kind: InboxKind;
  project_id: number | null;
  title: string;
  detail: string;
  /** new_project */
  appception?: { name: string; doc_count: number; word_count: number; predecessor: string;
    candidates: { project_id: number; title: string; why: string }[] };
  /** feed: a collection in another app that looks like it belongs to this project. */
  feed?: { app: string; label: string; ref: string; name: string; count: number };
  /** web: an idea of the writer's that looks like it runs through this project. */
  web?: { id: number; name: string; passages: number };
  /** milestone: a claim a portfolio would state as fact, to be filled in and confirmed. */
  milestone?: MilestoneProposal;
  /** cv: an uploaded CV not yet read for milestones. */
  cv?: { file_id: number; name: string };
  /** tech: an app folder that could become a project in a Tech portfolio. */
  tech?: { folder: string; name: string; candidates: { project_id: number; title: string }[] };
  /** dates */
  started_at?: string;
  /** blanks: present once drafted. */
  draft?: BlanksDraft;
  /** blanks: which of the three are still empty on the project. */
  empty?: { summary: boolean; subtitle: boolean; kind: boolean };
  /** stale_entry */
  lens?: { id: number; name: string };
}

export interface MilestoneProposal {
  type: MilestoneType;
  venue: string;
  title: string;
  date: string;
  note: string;
  source: 'appception' | 'cv';
  /** From a CV: the CV's own line the proposal was read from. */
  evidence: string;
  /** The CV line wasn't tied to a project, so one has to be picked. */
  needs_project: boolean;
  /** The writer already has a venue by this name, so accepting reuses it. */
  existing_venue: boolean;
}

export interface Inbox {
  items: InboxItem[];
  dismissed: number;
  sync: { available: boolean; checked_at: string; last_change: SyncReport | null };
  claude: boolean;
}
