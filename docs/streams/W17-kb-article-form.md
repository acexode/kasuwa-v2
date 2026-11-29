# W17 — knowledge-base article form (Relay redesign)

Source: `docs/design/Knowlege-base-form.html`, a small plain-HTML design (copied to `C:\dev\ideas\kasuwa-design-src\kb-form\kb-form.html`). Render it with `node scripts/screenshot.mjs --design C:\dev\ideas\kasuwa-design-src\kb-form\kb-form.html --inject C:\dev\ideas\kasuwa-wt\w13a-scratch\fontinject.js --width 1440 --height 1040 --full`.

It **replaces** the article editor built in W15/W15b (`apps/web/src/features/knowledge/article-editor.tsx`, `body-editor.tsx`) for new and draft articles. Match the design exactly: layout, spacing, type, tokens, icons and copy.

## Header row
- The breadcrumb reads Service › Knowledge base › New article (or the article's title).
- On the right: a "Saved 10:42" autosave tick, a Draft status chip, Preview, Submit for review and an overflow menu.
- The overflow menu holds Archive, version history with Restore, and Delete draft.

## Writing card
- **AI-draft banner.** It shows when the draft came from tickets or searches, e.g. W13-B's "Write article" from "Searches with no good answer" or "Suggested from tickets". Its copy: "Drafted from N solved tickets and the search '…' (N searches, no good answer). Check the facts before you submit." Its "See sources" link opens the list of source tickets and searches.
  - Keep the source links on the draft: add a table or JSON column if needed, with tenant_id and RLS.
- **Title and summary.**
  - The title is a big inline field; the summary sits under it.
  - The hint reads "Title N of 70 characters · summary shows in search results and the help centre".
- **Toolbar.**
  - Paragraph/heading menu, bold, italic, link, bullet list, numbered list, callout, code, image, video and table.
  - "Ask AI" on the right rewrites or extends the selection through the AI gateway, disabled with a hint when no provider is set up.
- **Body: TipTap, as in W15b.**
  - It adds callout blocks (the champagne warning callout shown, plus info), images (upload through the files module), video embeds and tables.
  - Storage stays markdown-compatible:
    - callouts become `> [!WARNING]` / `> [!NOTE]` blocks;
    - tables become GFM;
    - images become markdown images;
    - video becomes a link line the portal renders as an embed.
  - The portal and answer bot renderers must handle these.

## Publishing side panel
- **Collection** select.
- **"Who can see it":** two radio cards.
  - Everyone: help centre, webchat bot and agents.
  - Agents only: inside Kasuwa, for internal how-tos.
- **Languages.**
  - One row per workspace language. The source shows a "Writing" chip.
  - Each other language has "Translate with AI", which creates a translation draft through the AI gateway, or shows its status if it exists.
  - Use the existing translations API, and fix its 2-letter locale limit so `pcm` works.
- **Search terms.**
  - Chips with "Add…", stored on the article and used by search.
  - Below them: "Answers N searches with no good result today, M in the last 30 days". This comes from W13-B's `kb_search_log`, matched on the terms.
- **Review.**
  - A reviewer select, plus a checklist: title and summary, collection chosen, at least one heading, facts checked against sources, and reviewer assigned.
  - "Facts checked" is a tick the writer sets.
  - Submit for review is enabled only when the required items are met.

## "After it's live" card
- For drafts it shows the placeholder copy from the design.
- For published articles it shows the W15 performance, linked tickets and version history content in this card style.

## Rules
- No NIN in seed or sample content (scope rule). The design's sample text mentions a NIN slip; use other wording in demo data.
- i18n in en, fr and pcm. Dark mode. Phone width.
