import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

/** The library: portfolio.db, uploads/ and exports/. Defaults to ./data in the repo; PORTFOLIO_DATA moves it. */
export const DATA_DIR = process.env.PORTFOLIO_DATA || fileURLToPath(new URL('../data', import.meta.url));

export const UPLOADS_DIR = join(DATA_DIR, 'uploads');
export const EXPORTS_DIR = join(DATA_DIR, 'exports');

/*
 * Optional sources. Each is off unless its variable is set, and Portfolio only ever reads them.
 * An empty string means "not configured", so availability checks fail cleanly and no file is touched.
 */

/** An Appception library (appception.db) to pull past application writing from. */
export const APPCEPTION_DB = process.env.APPCEPTION_DB ?? '';

/**
 * A folder holding one subfolder per app you've built, and optionally a design-decisions catalog beside them.
 * Read to propose the software projects behind a Tech portfolio.
 */
export const PROJECTS_DIR = process.env.PROJECTS_DIR ?? '';

/**
 * A SQLite index of your own writing from other apps (see docs/notes-index.md for the tables it needs). Read to feed
 * projects from named collections and to find recurring ideas ("webs").
 */
export const NOTES_INDEX_DB = process.env.NOTES_INDEX_DB ?? '';
