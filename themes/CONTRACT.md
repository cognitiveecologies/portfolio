# Writing a theme

A theme turns a `PortfolioDoc` (see `shared/portfolio-doc.ts`) into a page. It never sees the database, so a new
look — this year's, or next year's — is a new folder here and nothing else. Nothing in the app needs to change.

## Adding one

Make `themes/<slug>/` with:

- `render.ts` exporting `theme: Theme` — `{ meta: { slug, name, description }, render(doc, ctx) => html }`
- `theme.css` — loaded with `themeCss()` and inlined into the page. While developing, edits show on the next refresh; no restart.

The app finds every folder in `themes/` that has a `render.ts`. Restart it after adding one. A theme that fails to
load is skipped with a message in the log; the others keep working.

## Rules

1. **Output one self-contained HTML document.** Inline the CSS; no scripts; no web fonts or anything else fetched
   from the internet, so an exported folder works offline and forever. Use system font stacks.
2. **Escape everything.** Every string from the doc goes through `esc()`; every link through `safeHref()`
   (both in `themes/util.ts`). The live preview also runs under a no-scripts content policy, but don't lean on it.
3. **Get image URLs from `ctx.fileUrl(fileId)`** and never build paths yourself. It returns `null` if a file is
   missing — skip the image. The same theme works for the live page (`/files/...`) and the export (`assets/...`).
4. **Logos are usually dark on transparent.** Never put one straight on a dark background; give it a light chip.
5. **Handle absence.** Any entry may have no blurb, no images, no milestones, no quotes. A quiet page is better
   than a broken one. Test with a doc that has one entry and a doc that has forty.
6. **Print.** Add `@media print` rules (page margins). PDF export prints this same page. Keep images, quotes and
   list rows whole (`break-inside: avoid`) and headings with what follows (`break-after: avoid`), but let entries
   themselves flow across pages — forbidding a long entry from splitting leaves half-empty pages. Use
   `print-color-adjust: exact` if the design relies on background colour.
7. **Recurring ideas.** If `doc.webs` has entries, call `websHtml(doc)` (in `themes/util.ts`) once, after the sections, and style `.webs`, `.web`, `.runs` and the `blockquote`s inside it. Don't reword, merge or drop them.
8. **Don't invent.** A theme lays out what the doc says. It doesn't add text about the work, drop entries, or
   reorder them. Fixed UI text (a section label, "Portfolio") is fine.

## Testing

`npm test` renders every theme against a sparse doc and a full doc and checks the rules above that a machine can.
