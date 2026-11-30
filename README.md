# Portfolio

Portfolio is a local library of your projects and everything attached to them (statements,
images, notes, where the work has appeared) that renders itself into portfolio websites. You
pick projects, an angle and a look; it builds a page from your own records, and can draft a
short entry for each project under rules that keep it to what your material says. Nothing
is hosted and there are no accounts.

![A portfolio rendered with the Editorial theme](docs/screenshots/site-editorial.png)

## Features

- **Projects** with their material: statements, documents, notes, images and mood boards
  (drop files in; text is pulled out of PDFs and Word files), plus milestones and the
  venues where the work appeared, with logos.
- **Lenses**: reusable angles (Creative writing, Academic, Art & science, General, Tech, or
  your own), each with notes on what that reader wants to see.
- **Entries**: for any project and lens, an AI model proposes a blurb and up to three
  pull-quotes. Facts such as images, dates, milestones and status always come straight from
  your records. Every quote is checked character for character against the item it cites,
  and anything in the blurb that doesn't trace back to a record (a name, a year, promotional
  language) is flagged for you to check. **Freeze** an entry once it's right.
- **Portfolios**: choose projects, a lens and a theme. Export as a self-contained website
  folder (.zip, works offline), a PDF (needs Chrome, Chromium, Brave or Edge; set `CHROME_BIN` if it isn't found) or Markdown with images.
  `npm run publish:sites` renders several portfolios as separate static sites.
- **What's new**: proposals, never changes. Summaries assembled only from sentences you
  already wrote, start dates from your earliest dated writing, milestones read from your CV
  (each line checked against it). Nothing on a project changes until you accept.
- **Two profiles** (switch top-right), each with its own library.
- **Optional sources**, all off by default and read-only: an Appception library, a folder
  of apps you've built, and a notes index of your writing from other apps. See below.

![A project and its material](docs/screenshots/project.png)

![Building a portfolio: theme, words, projects, live preview](docs/screenshots/portfolio-editor.png)

## How it works

- **Records first, prose second.** A portfolio page is a `PortfolioDoc` built from the
  database. The model only ever fills the blurb and quotes, and both are verified against the
  project's own items before they are saved.
- **Themes are folders.** A theme in `themes/` turns a `PortfolioDoc` into one
  self-contained HTML page, with no scripts and nothing fetched from the internet. Adding a
  look is adding a folder; changing a portfolio's look never changes its words. See
  [themes/CONTRACT.md](themes/CONTRACT.md).
- **Your edits win.** Anything pulled from a source is tracked by a hash of what came in.
  Edit an item and later pulls report a conflict instead of overwriting it; delete one and
  it stays deleted.
- **Written by you vs. written about you.** Items an AI assistant wrote (a README, a
  condensed summary) are marked *condensed*: usable as facts, never quotable as your words,
  never used to assemble a summary.
- **An optional voice skill.** `skills/example-voice/SKILL.md` is a template for describing
  how you present your work. Copy it to `skills/voice/SKILL.md` (gitignored) or set
  `PORTFOLIO_VOICE_SKILL`, and it is added to every entry prompt.

Stack: Express and `node:sqlite` on the server, React and Vite in the browser, TypeScript
throughout.

## Optional sources

Each is enabled by one variable in `.env`. Unset, the feature is off: no page for it, no
file read, no request made. Their pages appear only on the main profile.

| Variable | What it adds |
|---|---|
| `APPCEPTION_DB` | Pulls writing from an [Appception](https://github.com/cognitiveecologies/appception) library into projects (each read works on a copy), and proposes milestones from applications marked accepted. |
| `PROJECTS_DIR` | Proposes one software project per app folder, from its README and CLAUDE.md, and from its section of a `Design-Decisions-Catalog.md` beside the folders if you keep one. Quoted spans in the catalog are treated as your words. `portfolio-folders.json` in that folder can mark folders as personal (never proposed) and give aliases. |
| `NOTES_INDEX_DB` | Feeds projects from named collections in a SQLite index of your writing from other apps, and adds the **Webs** page for recurring ideas. The tables it expects are in [docs/notes-index.md](docs/notes-index.md). |

## Run it

Needs Node 22.13 or later (24 recommended).

```bash
npm install
cp .env.example .env
npm run seed      # an invented printmaker: three projects, images, entries, two portfolios
npm run dev       # web on port 5174, API on port 4480
```

`npm start` builds and serves the production app on port 4479. `API_PORT` and `WEB_PORT`
change the dev ports. The library lives in `./data` (gitignored); set `PORTFOLIO_DATA` to
keep it elsewhere. `npm run seed` only runs on an empty library.

### Publishing static sites

Copy `publish.config.example.json` to `publish.config.json` and list which portfolio feeds
which site slug. `npm run publish:sites` renders each into `./sites-out/<slug>/`
(`PORTFOLIO_SITES_DIR` changes this), commits the result there as its own git repo, and
pushes if that repo has an `origin` remote. Each slug folder is a static site you can deploy
as is (for example to GitHub Pages or Cloudflare Pages with no build step).

## AI features

Entries, introductions, summaries and reading a CV for milestones call the
[Claude Code](https://docs.claude.com/en/docs/claude-code) CLI, only when you ask. You need
either:

- Claude Code installed and signed in (it uses that subscription), or
- `ANTHROPIC_API_KEY` set in `.env`, which the CLI then uses instead.

Portfolio looks for `claude` on `PATH` and in the usual install locations; set `CLAUDE_BIN`
if it isn't found. Everything else, including the seeded entries, works without it.

## Tests

```bash
npm run typecheck
npm test
```

The tests use throwaway databases and stand-ins for the AI model and the optional sources. They
cover quote and fact verification, summaries, the pulls from each source (including that
sources are never modified), milestones, portfolios and themes.

## License

MIT
