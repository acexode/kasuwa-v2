# Kasuwa: Claude Design prompt pack (full visual and UX redesign)

## How to use this pack

1. **Delete the old Kasuwa Claude Design project and create a new one** named "Kasuwa". Paste **Prompt 0 (project brief)** first. In the same message, point Claude Design at the existing **Relay design system ("Obsidian & Jade")** in Claude Design, and attach the Relay theme sheet and the Relay dashboard screenshots.
2. **Run Prompt 1 next.** It extends the Relay system for a CRM; it does not redesign it. Review it and lock it before you continue.
3. **Run Prompt 2 (components) and Prompt 3 (shell and navigation)** next.
4. **Run Prompts 4–17 in any order.** Each one restates the context it needs and refers back to Prompts 1–3.
5. **Finish with Prompt 18 (consistency audit).** It checks every screen against the Relay family system.

Each prompt ends with a **Deliverables** list and an **Avoid** list. If a result drifts, paste that prompt's Avoid list back in and ask for a revision.

**Revision 2 (27 Nov 2026).** Two earlier directions in this pack were rejected: a cream, navy and serif "newspaper" look, and a "market colour" look with a saturated emerald sidebar and rainbow module colours. Kasuwa now joins the **Relay product family**. It reuses the design system the stakeholders approved for Relay, the contact-centre dialler: obsidian rail, porcelain canvas, white cards, Geist type, and a jade accent that Kasuwa shares. Prompts 0 and 1 set this up, and every later prompt follows it.

### Audit of the current application (summary of what the prompts respond to)

Kasuwa is an Africa-first CRM and contact-centre platform. It has more than 100 screens:
- **Records:** contacts, accounts, leads, opportunities, tasks, notes and custom objects, in table, Kanban, list and calendar views, plus the record page.
- **Communications:** a unified inbox (WhatsApp, SMS, email, webchat, USSD), calls, chatbots.
- **Service:** tickets, SLAs, knowledge base, surveys.
- **Sales:** pipelines, quotes/CPQ, catalogue, invoices, payments.
- **Marketing:** segments, journeys, broadcasts, sequences, forms, landing pages, events, A/B tests, attribution, scoring.
- **Contact centre:** QA scorecards, calibrations, disputes, wallboards, gamification TV mode.
- **Insights:** dashboards, reports, forecast, territories.
- **Operations:** workflows, approvals, blueprints, AI assistant, marketplace, about 45 settings pages.
- **External pages:** customer/partner/BPO-client portals, booking pages, e-signature, surveys, unsubscribe, webchat widget.

The problems the redesign must solve:

| Area | What exists | Why it fails |
|---|---|---|
| Identity | Inter at 13px, a warm off-white background, a stock forest green primary and an amber accent, a 6px radius on everything | Competent and anonymous. Nothing says *Kasuwa*: no typographic voice, no signature device, colour used without rules |
| Home | A greeting and a hint telling you to press ⌘K | The most valuable screen is empty. Nobody knows what needs their attention today |
| Navigation | One flat sidebar section of about 25 modules (Inbox, Calendar, Campaigns, Catalogue, Chatbots, Quotes, Invoices, Payments, QA, Wallboards …), then Objects, then Workspace | No mental model. A sales rep, a BPO agent and a marketer all see the same wall of links. Custom objects get lost |
| Two kinds of "inbox" | Customer conversations, plus approvals, tasks, mentions and notifications scattered across separate pages | Users cannot tell "customers waiting for me" from "colleagues waiting for me" |
| Record page | A header, a field list and tabs (timeline, tasks, notes, files, emails, calendar) | The activity a user cares about most is hidden behind a tab. Facts, history and context compete instead of sitting side by side |
| Index views | A table, a toolbar with filter and sort buttons, a dropdown view switcher | Filters are invisible once set, saved views are hidden in a menu, and numbers lack totals and alignment |
| Settings | About 45 pages in one long list | No grouping by intent, no search, inconsistent page chrome |
| BPO context | The "programme" (a client of the BPO) is a field | For a BPO the programme is the *frame of work*. It must be ambient and always visible, never a field you go looking for |
| Bandwidth | No performance stance in the visuals | The agents work on unreliable connections and mid-range Android phones. Heavy imagery and blur effects are a cost they pay |

---

## Prompt 0: Project brief (paste first; this is the context for everything)

```
You are the design lead for Kasuwa, a production CRM and contact-centre platform. This brief is the context for every design request in this project. Read it fully and treat it as binding.

PRODUCT
Kasuwa ("market" in Hausa) is an Africa-first, multi-tenant CRM with a built-in contact centre. It competes with Salesforce, Zoho and HubSpot by being WhatsApp-native, billing in Naira and other local currencies, and supporting Nigerian compliance (NDPA data protection, the NCC "Do Not Disturb" register, e-invoicing). It also supports BPO-grade isolation, where one BPO serves many client "programmes" and each programme's data is walled off. It is not a banking or KYC product.

Modules:
- Records: contacts, accounts, leads, opportunities, tasks, notes, plus admin-defined custom objects with custom fields.
- Conversations: one inbox for WhatsApp, SMS, email, webchat and USSD, plus calls.
- Service: tickets, SLAs, queues, macros, knowledge base, CSAT/NPS surveys.
- Sales: pipelines, quotes and CPQ, product catalogue, invoices, Paystack payment links.
- Marketing: segments, multi-step journeys, broadcasts, sequences, forms, landing pages, events, A/B tests, attribution, lead scoring.
- Contact centre: queues, agent states, call scripts, dispositions, QA scorecards and calibration, live wallboards, gamification.
- Insights: dashboards, report builder, forecasting, territories.
- Automation: a visual workflow builder, approvals, blueprints (stage-gated processes), an AI assistant.
- Platform: about 45 settings areas, an app marketplace, external portals for customers, partners and BPO clients, booking pages, e-signature, surveys.

PEOPLE (design for these specific people, not for "users")
- Chidinma, 24, BPO agent in Lagos. Eight-hour shifts on calls and WhatsApp for two client programmes. A mid-range laptop on unreliable bandwidth. Measured on contacts per hour, so every click costs her.
- Musa, contact-centre supervisor. Watches queues, SLAs and agent states live, often on a wall-mounted TV. Needs alerts before an SLA breaches, not after.
- Ngozi, QA analyst. Samples calls and chats, scores them against scorecards, runs calibration sessions.
- Tunde, field sales rep in Abuja. Lives in his pipeline and WhatsApp, sends quotes in Naira from his phone, often offline.
- Aisha, sales manager. Forecast, coaching, approvals, territories.
- Kwame, marketer in Accra. Segments, WhatsApp/SMS/email journeys, consent.
- Wanjiru, support agent in Nairobi. Tickets, SLAs, knowledge base, AI-suggested replies.
- Emeka, workspace admin. Configures objects, fields, roles, channels and workflows without code.
- A BPO client stakeholder (head of customer experience at a telecom). Sees only their programme's SLAs, recordings and QA results, through a portal.
- Mama Ada, SME owner in Onitsha. Runs her business on WhatsApp, uses Kasuwa on her phone, and needs it to feel simple and cheap.

The same product must feel dense and fast for Chidinma and Musa, calm and clear for Mama Ada, and trustworthy for the bank CX head looking at the portal. Density is a setting (compact, default, comfortable), not a separate product.

REALITIES THE DESIGN MUST RESPECT
- Names with diacritics and special letters. Yoruba: Ọláyínká Adébáyọ̀. Igbo: Chukwuemeka Ọkọ̀n̄kwọ. Hausa: Ɗahiru Ƙasimu. Twi: Ɛfua Mensah. Every typeface and every truncation rule must handle these.
- Currencies: ₦ (NGN), GH₵ (GHS), KSh (KES), $ for USD-billed clients. Compact large figures (₦48.2m, ₦1.3bn), with full values on hover and tabular numerals everywhere.
- Phone-first identity: +234 803 555 0142 style formatting. WhatsApp is the primary channel, not an add-on.
- Low bandwidth. No decorative raster imagery in the app, no background video, no blur effects, and illustrations as small inline SVGs. Every screen needs a designed loading state and an offline state.
- Languages: English, French and Nigerian Pidgin, with others coming. Layouts must tolerate text up to 35% longer.
- Accessibility: WCAG 2.2 AA contrast at minimum, full keyboard operation, and visible focus. Agents use the keyboard for hours.

VISUAL FOUNDATION: KASUWA JOINS THE RELAY FAMILY
Relay is Kasuwa's sister product: the contact-centre dialler our agents already use, designed earlier in Claude Design. The stakeholders approved its design system, "Obsidian & Jade". Kasuwa reuses that system as its foundation (the same tokens, type, components and layout patterns) and extends it only where a CRM needs something Relay doesn't have. Agents work in Relay and Kasuwa side by side all shift, so the two must look and feel like one product family. Kasuwa shares Relay's jade accent. The products differ by logo and product name, not by colour.

Use the Relay design system in Claude Design as the source of truth. For reference, its key values:
- Navigation: an obsidian rail (#0B0F17) with light text, uppercase group labels, monochrome icons, and a subtle filled row for the active item.
- Canvas: porcelain (#F4F5F7). Content sits in white cards with a 16px radius and a hairline ring (#E6E8EC).
- Text: ink #0B1220. Secondary text: slate #5D6679.
- Jade, used for primary actions, links and live signals: #0F766E. Hover and text: jade deep #0B5A54. On dark surfaces only: jade glow #2DD4BF. Fills: jade tint #E7F3F1.
- Champagne, reserved for attention, warnings and wrap-up so that it always means "look here": #C9962F (text #8A6420).
- Agent-status chips: on call jade, available #4F5BD5, wrap-up champagne, offline #C2C8D2, critical #D93B3F.
- Type: Geist and Geist Mono.
  - Page title 32/600, tracking -2.5%.
  - KPI 34/600, tabular.
  - Card heading 16/600.
  - Body and table text 14/400.
  - Eyebrow label 12/500, uppercase, tracking +6%.
  - Mono for timers, IDs and shortcuts.
- Components:
  - a jade primary button, a white secondary button and a dark button
  - a segmented control (Today / 7 days / 30 days)
  - surface cards
  - one dark "hero card" per row for the live metric
  - a LIVE chip with a mono timer

Why it works: the energy comes from contrast and focus, not from many colours. A dark rail sits against a crisp light canvas, there is one purposeful accent, and gold appears only when attention is needed.

TWO EARLIER KASUWA DIRECTIONS WERE REJECTED. DO NOT REPEAT EITHER.
1. "Newspaper": cream/beige background, navy primary, near-black ink, grey hairline rules, a serif display face. Verdict: "dull, like a newspaper, almost black and white".
2. "Market colour": a solid saturated emerald sidebar, six rainbow-coloured module icon tiles, saffron accents, a wide extra-bold display font, and many differently coloured tags. Verdict: "the sidebar is just plain ugly".

Banned:
- cream or paper backgrounds
- a navy primary
- serif type
- coloured or saturated sidebars
- rainbow icon tiles
- a separate colour scheme per module
- wide or extended display fonts
- colour used as decoration

DESIGN AMBITION
Premium, calm, crisp and alive: the Relay standard, carried into a CRM. A CRM needs things a dialler dashboard doesn't: dense tables, record pages, long forms, builders and settings. Design those in Relay's language so they feel as if Relay's team built them.

PRINCIPLES (apply to every decision)
1. One system, two products. Every choice should be one Relay would also make. Where Kasuwa needs something Relay lacks, extend Relay's language; never invent a parallel one.
2. Focus over decoration. Jade marks the primary action and what is live. Champagne marks what needs attention. Everything else is ink, slate and white.
3. One loud thing per screen. Every screen has one primary action and one focal number or list; a dark hero card can carry the focal live metric.
4. Information density with air. Show a lot, on a strict grid, with consistent rhythm and tabular alignment. CRM tables must be denser than Relay's dashboards.
5. The work comes to you. Surface what needs attention (SLA at risk, a deal gone quiet, an approval waiting) instead of making people hunt through modules.
6. Context is ambient. The current workspace, BPO programme, agent state and connectivity are always visible.
7. Keyboard-first, touch-friendly. Every action is reachable from the command menu and a shortcut, and every touch target is at least 40px on mobile.

GLOBAL AVOID LIST (applies to every prompt)
- Anything from the two rejected directions above.
- Departing from the Relay system without a CRM-specific reason.
- Purple-to-blue gradients, decorative gradients of any kind, glassmorphism, frosted blur, neon glows.
- Heavy drop shadows.
- Badges, icons or emoji added for decoration. An icon must help someone scan or recognise something.
- Generic dashboard templates: a row of identical KPI tiles, a donut chart and a line chart, with nothing that tells the user what to do.
- Stock illustrations of people at laptops, 3D blobs, abstract waves.
- Inconsistent spacing, centred body text, and walls of equally weighted buttons.
- Lorem ipsum. Use realistic Nigerian, Ghanaian and Kenyan business data.
```

---

## Prompt 1: Extend the Relay design system for Kasuwa

```
Kasuwa project. Using the project brief, take the Relay design system ("Obsidian & Jade") as Kasuwa's foundation and extend it for a CRM. Do NOT redesign Relay: keep its tokens, type, components and layout patterns, and keep Kasuwa on Relay's jade. Produce "Relay family system: Kasuwa extensions", a set of specimen pages plus a token specification a developer can implement as CSS custom properties. In the token sheet, mark every token as either "Relay (unchanged)" or "Kasuwa extension", and justify each extension in one line.

1. TYPE: FIX GLYPH COVERAGE
Kasuwa shows customer names such as Ọláyínká Adébáyọ̀ (Yoruba), Chukwuemeka Ọkọ̀n̄kwọ (Igbo), Ɗahiru Ƙasimu (Hausa) and Ɛfua Mensah (Twi), and amounts in ₦ and GH₵. An earlier glyph test found that Geist is missing the Hausa hooked letters (ɓ ɗ ƙ ƴ) and some Twi letters.
- Re-test the current Geist and Geist Mono against: ẹ ọ ṣ ị ụ ṅ ɓ ɗ ƙ ƴ ɛ ɔ, combining tone marks, ₦ and ₵.
- If Geist fails, choose the closest-looking family that passes. Inter passed the same test. Keep Relay's sizes, weights and tracking exactly, so the swap is invisible apart from the letterforms.
- Recommend whether Relay should adopt the same family, so the two products stay identical.
- Show a specimen of the names above in every style.

2. DENSITY FOR CRM WORK
Relay is a dashboard product with spacious cards. A CRM lives in tables, record pages and forms. Keep Relay's 14px body and add three density modes:
- Compact: table rows 32px. For agents and power users.
- Default: rows 40px.
- Comfortable: rows 48px. For SMEs and mobile.
Show one table in all three. The table follows Relay's campaign-table pattern: inside a white card with a 16px radius, uppercase eyebrow-style column headers (12/500), hairline row dividers, numbers right-aligned in tabular figures, and status chips.

3. RESTRAINED CRM COLOUR EXTENSIONS
CRM data needs a few more colours than a dialler. Add them in Relay's chip style without breaking its calm:
- Select and tag palette: 8 options for user-defined fields (stages, priorities, categories). Each uses Relay's chip pattern (soft tint, strong text, small dot) in muted, desaturated tones that sit beside jade and champagne without competing. All must pass AA in both themes. Show a table row with 3 tags and prove it stays calm.
- Chart palette: jade first, then slate, Relay's available-indigo #4F5BD5 and champagne, plus up to 4 restrained additions, colour-blind-checked. Add a sequential jade ramp and a diverging ramp from critical red through neutral to jade.
- Money: positive values in jade deep. Negative or overdue values in critical red only where it truly is a problem.
There are no per-module colours. The navigation icons stay monochrome.

4. ACTIVE MARKER
- On the rail, the active item uses Relay's existing subtle filled row.
- In content, use one treatment everywhere: a 2px jade left edge plus the jade tint. This covers the focused table row, the open record in a list, the active conversation in the inbox, the current step in a builder and the current programme in the switcher.
- Specify its motion: it slides vertically over 180ms.

5. KASUWA IDENTITY INSIDE THE FAMILY
A Kasuwa logo mark and wordmark in the same construction as Relay's: a rounded jade tile with a simple glyph, the product name, and a small uppercase subtitle ("CRM"), to sit where Relay's "Relay · Contact center" sits. Show the two lockups side by side.

6. DARK THEME
Follow Relay's dark handling: jade glow on dark surfaces, the same obsidian family. Show the table, a record header and the at-a-glance board in dark.

7. EMPTY STATES AND ILLUSTRATION
Follow Relay's empty-state pattern (a neutral icon in a soft tile, one bold line, one helpful sentence, as in "No calls yet today"), plus one action where useful. No decorative illustrations.

8. MOTION
- Durations: 120ms for micro interactions, 180ms for components (menus, panels, the active marker), 240ms for page-level changes.
- One easing for enter (cubic-bezier(0.2, 0, 0, 1)) and one for exit. No bounce.
- Respect prefers-reduced-motion.
- Specify: row hover revealing actions, an inline cell becoming an input, a save confirming in place, the side panel sliding in, a toast entering and leaving, the active marker moving, the skeleton shimmer, and the LIVE timer ticking.

9. VOICE IN UI COPY
Plain, direct and warm. Sentence case. Verbs on buttons ("Send quote", not "Submit"). Numbers before nouns ("6 deals closing this week"). Show 10 before/after examples.

DELIVERABLES
1. The token sheet (Relay tokens plus Kasuwa extensions, clearly marked), named in a `--k-*` CSS-variable scheme.
2. Specimen pages: type (with the glyph test and the name specimens), density, the tag and chart palettes, the active marker, and the Kasuwa lockup.
3. An "at a glance" board: a Kasuwa Pipeline screen (the obsidian rail, a page title, a KPI card, a dark hero card, a deals table with tags) placed next to the Relay dashboard, so the family resemblance is obvious, in light and dark. Add a small "Not this" strip showing both rejected directions (the newspaper look, and the saturated emerald sidebar with rainbow tiles).

AVOID
Everything in the brief's global avoid list, plus:
- Changing any Relay token without a stated CRM reason.
- A coloured sidebar, coloured or rainbow nav icons, or per-module colour schemes.
- Bright, saturated tag colours.
- A second accent colour that competes with jade.
- Wide or extended display fonts.
- Serif type.
```

---

## Prompt 2: Core component library

```
Kasuwa project. Using the locked design language from Prompt 1 (the Relay family system: obsidian rail, porcelain canvas, white cards with a hairline ring, jade primary actions, champagne only for attention, the active marker, three density modes), design the core component library. Every component must be shown in both themes and in every state: default, hover, focus-visible, active/pressed, disabled, loading, error and read-only, at compact and comfortable density.

ACTIONS
- Buttons:
  - Primary: jade fill with white text (Relay's primary button).
  - Secondary: hairline border on surface.
  - Tertiary: text only, with an underline on hover.
  - Destructive: critical red text, then a critical red fill only inside the confirmation dialog.
  - Icon button: 28px compact and 32px default, tooltip with shortcut.
  - Split button: "Create ▾".
- Show where a keyboard hint sits inside a button (a mono "⌘↵" in the subtle text colour).
- Link styles (jade, underline on hover).

INPUTS
- Text, textarea (auto-grow), number (right-aligned, tabular), currency (currency code selector left, amount right, live compact preview), phone (country selector with dialling code, formatted as typed, a WhatsApp-reachable indicator), email.
- Date, date range, time, date-time (with time-zone hint), duration.
- Select, multi-select, combobox with search and "create new", relation picker (search records, recent, create), member picker (avatar + name + team), rating, toggle, checkbox, radio, colour, icon picker.
- Rich text editor (minimal toolbar on selection only), file upload (drop zone as a hairline dashed rule, not a card).
- Labels sit above fields. Help text sits below in subtle text. Errors use critical red with an icon and the message in plain language.

FIELD DISPLAY SYSTEM (the most important part: it is used in tables, Kanban cards, the record page and the side panel)
Design the read and edit state for every field type:
TEXT, NUMBER, CURRENCY, PERCENT, BOOLEAN, DATE, DATE_TIME, SELECT, MULTI_SELECT, RATING, ADDRESS, EMAILS (several, primary first, "+2"), PHONES (several, with WhatsApp availability), LINKS (domain shown, favicon optional), FULL_NAME (handles a single name, several given names and diacritics), ACTOR ("Created by Musa Bello via API" with a source glyph: person, API, import, workflow, email sync), RICH_TEXT (two-line preview), FILES (type glyph and count), ARRAY, JSON (collapsed key preview, never raw braces in a table), RELATION (a record chip: avatar or object glyph plus title, clickable), MULTI-RELATION ("Adebayo & Sons +3"), FORMULA (value plus a small ƒ marker on hover), SCORE (a 0–100 bar plus number), SLA TIMER (counting down; champagne under 25%, critical red when breached), CONSENT (channel glyphs: granted, denied, unknown), DND status.

Rules:
- The empty value is a quiet "—" in tables. On the record page it is a hover-revealed "Add phone" affordance.
- Truncation keeps the start of a name and shows the full value in a tooltip after 400ms.
- No raw IDs or JSON are ever shown to a user.

RECORD CHIP
The universal reference to a record: 20px avatar or object glyph plus title, hairline on hover, the active marker when it is the current record.

DATA DISPLAY
- Avatar: initials on a tone derived from the name, with photo; sizes 20/24/32/48.
- Avatar group, and Relay's agent-status chips (on call jade, available #4F5BD5, wrap-up champagne, offline grey, critical red).
- Tag (3px radius), key–value list, stat (label above, number below, delta in the right colour with an arrow, not a badge), progress bar (2px, ruled).
- Inline sparkline, timeline item, kbd key.

OVERLAYS
- Menu and dropdown: 8px radius, one shadow, items 28/32px, shortcuts right-aligned in mono.
- Context menu, popover, tooltip.
- Dialog: small for confirm, medium for forms; a title in the UI sans at 16/600. The destructive confirm dialog makes the user type the record name for permanent deletes.
- Side panel: attached to the right edge, no radius, a hairline left edge, an overlay variant and a docked variant.
- Toast: bottom-left, obsidian background, one action, auto-dismiss after 5s; errors persist until dismissed.

FEEDBACK
Banner (in-page, full width, a active marker in the state colour, not a coloured box), inline alert, skeletons that mirror the real layout, spinner (only inside buttons), progress for imports, offline bar.

NAVIGATION PIECES
Tabs (Relay's segmented control for view switches, and a 2px jade underline for page tabs), breadcrumbs, segmented control (hairline outline, jade fill for the selected segment), pagination (rarely used, because tables virtualise), stepper for builders.

TABLE PRIMITIVES (full table behaviour comes in Prompt 6)
Header cell (field-type glyph, label, sort indicator, resize handle), body cell (each field type at each density), the frozen first column with the record chip, the selection checkbox column, the aggregate footer cell, group header row.

DELIVERABLES
1. A component sheet per category, every state, both themes.
2. A "field matrix" page: rows are field types, columns are table cell / Kanban card / record page / input state.
3. Usage notes per component: when to use it, when not to, and its keyboard behaviour.

AVOID
- Radii that differ from Relay's between buttons, chips and cards.
- Shadows on cards and tables.
- Coloured icon circles or tiles.
- Green primary buttons.
- Badges for counts that don't need them. A count is plain tabular text unless it demands action, and then it is an champagne dot plus the number.
```

---

## Prompt 3: App shell, information architecture and navigation

```
Kasuwa project. Using the design language (Prompt 1) and components (Prompt 2), redesign the application shell and the information architecture. Do not reproduce the current structure. It is broken, and here is why:
- The sidebar holds about 25 modules in one flat "main" list (Inbox, Calendar, Campaigns, Catalogue, Chatbots, Quotes, Invoices, Payments, QA, Wallboards, Marketing, Reports, Dashboards, Workflows …).
- Then come Objects (Contacts, Accounts, Opportunities, Tasks, Notes, custom objects), then Workspace.
- A BPO agent, a sales rep and a marketer all see the same wall.

NEW INFORMATION ARCHITECTURE (refine it, but keep the intent)
Top of the sidebar, always present:
1. Workspace and programme switcher. The tenant logo and name, and for BPO workspaces the current client programme (for example "Crestline Telecom — Customer care"), marked with the active marker. Switching programme re-scopes every list in the app. This must feel like changing rooms, not changing a filter.
2. Search (opens the command menu, ⌘K), shown as a quiet field with the shortcut.
3. Today: the role-aware home (Prompt 5).
4. Conversations: customers waiting (WhatsApp, SMS, email, webchat, USSD, calls), with an unread count.
5. My work: colleagues waiting. Tasks, approvals, mentions, assignments and notifications in one queue.
6. Favourites: user-pinned records, views and dashboards.

Then hubs. Each is a collapsible group with its own items. The admin decides which roles see which hubs (Layout settings). Each user can reorder and collapse them.
- Sales: Leads, Opportunities (pipeline), Accounts, Contacts, Quotes, Invoices, Payments, Catalogue, Forecast, Territories.
- Service: Tickets, Knowledge base, Surveys.
- Marketing: Segments, Journeys, Broadcasts, Sequences, Forms and pages, Events, Experiments, Attribution.
- Contact centre: Calls, Queues, Scripts, QA (evaluations, calibrations, disputes), Wallboards, Leaderboard.
- Insights: Dashboards, Reports.
- Automation: Workflows, Approvals, Blueprints, Chatbots, AI assistant.
- Records: every object, including custom objects the admin hasn't assigned to a hub.

Bottom: Marketplace, Settings, help, and the user menu (avatar, agent state, theme, density, language, sign out).

Show three persona defaults: Chidinma (agent), with Contact centre and Conversations expanded and everything else hidden; Tunde (sales rep), with Sales expanded; Emeka (admin), with everything.

TOP BAR (one 44px line above the content)
- Left: breadcrumbs (Hub / Object / View or Record).
- Right, in order:
  - Agent state control. Only for contact-centre roles: a status dot plus label plus timer ("On call · 03:41"), with a dropdown for Available, Break or Wrap-up. It is always visible on every page, because state is the agent's lifeline.
  - Connectivity indicator. Hidden when online; champagne "Reconnecting…" or critical red "Offline: changes will sync".
  - Notifications bell (opens a My work popover).
  - AI assistant toggle (opens the right-hand assistant panel).

SIDEBAR DETAILS
- 248px. It collapses to a 56px icon rail (⌘\) with tooltips and flyout groups.
- Items are 30px in default density with the 16px icon, label and an optional count on the right. Counts are tabular in muted text, and become a champagne chip only when they need action.
- The active item uses Relay's subtle filled row (8px radius, white text, weight 600).
- Group headers are uppercase micro-labels with a chevron that rotates on collapse.
- Drag to reorder favourites and hubs, with a quiet 1px insertion rule.
- The sidebar is Relay's obsidian rail: monochrome icons, light text, uppercase group labels, and the user card at the bottom. Content sits on the porcelain canvas to its right.

CONTENT FRAME
The content area is one "sheet": the surface tone, edge to edge, no rounded card, no gutter around it. Page header pattern:
- an eyebrow line (date or hub, 12/500 uppercase) and a page title in Relay's page-title style (32/600)
- an optional one-line description
- the view tabs or toolbar below it
- the primary action at the top-right (jade button)
- secondary actions as a "⋯" menu beside it

MOBILE (PWA, 360–430px)
- The bottom bar holds 5 slots: Today, Conversations, Search, My work, and More (which opens the hub list as a full-height sheet).
- The programme switcher sits in the header.
- Record pages become a single column with sticky actions at the bottom (Call, WhatsApp, Log, More).

DELIVERABLES
1. A sitemap diagram of the new IA, mapping every existing route to its new home. Existing routes include: inbox, calendar, calls, campaigns, catalog, chatbots, dashboards, invoices, knowledge, marketing/*, marketplace, objects/*, payments, pipelines, qa/*, quotes, reports, revenue/forecast|gamification|insights|territories, service, surveys, tasks, wallboards, workflows, approvals, ai, and settings/*.
2. The desktop shell in both themes for the three persona defaults.
3. The collapsed rail, the programme switcher open, the agent state dropdown open, and the offline state.
4. The mobile shell: Today, the More sheet, and the programme switcher.
5. Annotated interaction specs for collapse, reorder, the active marker moving and the programme switch transition.

AVOID
- A flat list of modules.
- Coloured icons in the rail.
- Coloured, saturated or rainbow-iconed sidebars (the rejected "market colour" look).
- A second horizontal nav bar of modules.
- Hamburger-only navigation on desktop.
- Putting the programme context inside a filter.
```

---

## Prompt 4: Command menu and keyboard layer

```
Kasuwa project. Using the design language and shell, design the command menu (⌘K / Ctrl+K, also opened from the sidebar search). It is how power users move through Kasuwa without the mouse. It must feel instant and precise: closer to a well-made instrument than to a search box.

STRUCTURE
- A floating panel, 640px wide, top third of the screen, 8px radius, one shadow, over a dimmed canvas (a flat overlay, no blur).
- An input row: a context chip on the left when scoped (for example "Adebayo & Sons ×"), a placeholder that adapts ("Search or type a command…").
- Results in sections, each with uppercase micro-label headers:
  - Contextual: actions for the current record or selection, shown first when a record is open or rows are selected. Examples: "Send WhatsApp to Ọláyínká", "Log call", "Change stage", "Assign owner", "Merge 3 records", "Run workflow on 12 records", "Delete", "Restore".
  - Create: "New opportunity", "New ticket", "New lead" and so on, for every object and module the user can create in.
  - Go to: every hub page, object, saved view, dashboard and settings page.
  - Records: live search across objects, with object glyph, title, secondary line (company, phone, stage) and a right-aligned object name.
  - Recent: the last 8 records and pages visited.
  - Ask AI: when the query reads like a question, the final row offers "Ask Kasuwa AI: '…'" with the sparkle glyph.
  - Preferences: toggle theme, change density, switch language, switch programme, set agent state.
  - Help: keyboard shortcuts, what's new.
- Each row: 32px, icon, label with the matched characters in weight 600 (no yellow highlight), and the shortcut right-aligned in mono.
- The selected row gets the active marker plus a sunken tint.
- Prefixes: ">" for commands only, "#" for records only, "/" for go-to only, "?" for help. Show them in an empty-state hint row.
- Nested pages: choosing "Change stage" pushes a second page listing the stages, with a breadcrumb in the input ("Change stage ›"). Backspace on an empty input goes back.
- Commands the user lacks permission for are not shown. Never show disabled noise.

KEYBOARD LAYER
- A shortcuts help overlay (opened with "?"): a two-column ruled table of shortcuts grouped by context (global, tables, record, inbox, agent), not a grid of cards.
- Global shortcuts include: G then T for Today, G then C for Conversations, G then W for My work, C to create in context, ⌘↵ to save or create, E to edit the focused cell, J/K to move between rows and records, X to select, ⇧X to select a range, ⌘⇧A for the AI assistant.
- Agent shortcuts: A for Available, B for Break, W for Wrap-up, D for Disposition, ⌘↵ to send a message.
- A subtle, dismissible hint the first time a user does something slowly that has a shortcut ("Tip: press C to create").

DELIVERABLES
- Six states:
  - empty (recent plus suggestions)
  - typing a record search
  - a record open (contextual actions first)
  - several rows selected
  - a nested page
  - the Ask AI row
- The shortcuts overlay.
- The first-time tip.
- Light and dark themes.
- Annotated motion: open (120ms fade plus a 4px rise), section results arriving without layout jump, nested page push.

AVOID
- Blur behind the menu.
- Coloured icon tiles.
- Pill tags for record types.
- Showing a disabled command.
- Results that reflow while typing.
```

---

## Prompt 5: Today, the role-aware home

```
Kasuwa project. Using the design language and shell, design "Today", the home screen. Today it is literally a greeting and a hint to press ⌘K. Replace it with the most useful screen in the product: a briefing of what needs this person's attention now, written like an editor would, not assembled like a dashboard.

CONCEPT: "THE MORNING BRIEFING"
- Top: a headline sentence in Relay's page-title style, with key figures in tabular KPI style, generated from data, that summarises the day.
  Examples:
  - "Six deals worth ₦48.2m close this week. Two still need a quote."
  - "Three tickets breach SLA before noon. Queue is 40% above normal."
  The date and greeting sit above it in small subtle text ("Thursday 27 November · Good morning, Tunde").
- Below it: a ruled, two-column editorial layout, not tiles:
  - Left column (about 8/12): "Needs you". A prioritised list of items requiring action, mixed across modules, ranked by urgency. Each row:
    - urgency marker (critical red breach, champagne at risk, none for normal)
    - what it is
    - the record chip
    - why it is here, in plain language ("No reply in 3 days", "SLA breaches in 42m", "Approval requested by Aisha")
    - one inline action button (Reply, Send quote, Approve)
    Rows can be snoozed or completed inline with a satisfying, quiet strike-and-collapse.
  - Right column (about 4/12): "Your numbers". 3–4 stats relevant to the role, as label above a large tabular number with a delta, separated by hairlines and stacked vertically. Below them, "Today's schedule": a compact agenda of meetings, calls and tasks with times.
- Footer band: "Recently viewed" as a single row of record chips.

ROLE VARIANTS (design all four)
1. Tunde, sales rep:
   - Needs you: deals gone quiet, quotes awaiting approval, follow-ups due, a hot lead just assigned.
   - Numbers: pipeline this month, won to date versus target (a 2px ruled progress), average days to close, quotes sent.
2. Chidinma, BPO agent (contact-centre roles replace the briefing with a "shift" layout):
   - The headline is her shift: "Shift 08:00–16:00 · 3h 12m in · Crestline Telecom".
   - A large agent-state control.
   - Her queue position and waiting contacts.
   - Personal stats for the shift: handled, average handle time, CSAT, adherence.
   - Today's coaching note from QA.
   - A "Start taking contacts" primary action.
3. Musa, supervisor: the headline about live SLA risk; Needs you lists queues at risk, agents in long wrap-up, escalations; Numbers are service level, waiting, longest wait, agents available.
4. Mama Ada, SME owner (comfortable density, mobile-first):
   - "4 customers messaged you on WhatsApp. ₦186,000 in payment links is still unpaid."
   - Large, simple actions: Reply, Send payment link, Add customer.

EMPTY AND FIRST-RUN
A new workspace shows a setup checklist in the Needs-you column:
- connect WhatsApp
- import contacts
- invite your team
- set up your pipeline

Each is a ruled row with progress. Add one small illustration from the Prompt 1 set.

DELIVERABLES
- The four role variants, desktop.
- Tunde and Mama Ada on mobile.
- The first-run state.
- Dark theme for Musa (supervisors often run dark).
- An interaction spec for complete/snooze, and for how the headline is composed (a template with rules for which fact leads).

AVOID
- A KPI tile row.
- Donut charts.
- "Welcome back!" hero banners.
- Equal-weight cards in a grid.
- Charts that need a legend to understand.
- Any decorative illustration once real data exists.
```

---

## Prompt 6: Record index (tables, boards, lists, calendar)

```
Kasuwa project. Using the design language, components and shell, design the record index: the screen every user spends most time in. It covers Contacts, Accounts, Leads, Opportunities, Tickets, Quotes and every custom object. The current version is a generic table with a toolbar of buttons and a dropdown view switcher. Rethink it as a fast, precise and colourful workspace.

HEADER
- A page-title-style object title ("Opportunities") with the record count in subtle tabular text.
- To its right:
  - the primary "New opportunity" split button (jade); the dropdown offers "Create with form" and "Import"
  - a "⋯" menu: Import, Export view, Export selection, Deleted records, View settings (fields shown and order), Group by, Density, Copy view link, Add view to favourites.
- Saved views as underline tabs directly beneath the title ("All · My open deals · Closing this month · Lagos region · +"), each with a count. Overflowing views go into a "More ▾" tab. Unsaved changes to a view show a quiet champagne dot on the tab, with "Save" and "Reset" appearing at the right of the filter line.

FILTER SENTENCE (replaces the filter, sort and group buttons)
- A single line that reads as a sentence, built from editable tokens: "Showing open opportunities where Stage is Negotiation or Proposal and Owner is me, sorted by Close date, grouped by Stage".
- Each token is clickable. It opens a popover to edit the field, the operator or the value.
- "+ filter" sits at the end of the line.
- Advanced filters (nested AND/OR groups) open as a structured builder in a popover.
- A "Search in view" field sits at the right.

THE TABLE
- Edge to edge on the surface sheet. Hairline row rules. No vertical rules except after the frozen column.
- Header row: sticky, a sunken tone, and per column the field-type glyph (subtle text colour), the label, the sort indicator and a resize handle. Clicking a header opens a column menu (sort, filter by this field, hide, move, freeze, field settings).
- First column (frozen): a selection checkbox (it appears on hover or once anything is selected), then the record chip (avatar or glyph plus title). Clicking the title opens the side panel.
- Cells use the field display system. Numbers and money are right-aligned and tabular. Relations are record chips. Owners are avatar plus name. Stages are tags. SLA timers count down.
- Hovering a row reveals quiet row actions at its end: open, call, WhatsApp, "⋯".
- Keyboard focus is a cell outline (jade 1.5px). The focused row gets the active marker.
- Inline edit: Enter or a double-click turns the cell into its input in place. Escape cancels. Enter saves, and the save confirms with the tick animation.
- An aggregate footer (sticky): per column, sum, average, count, empty and so on, chosen per column, shown in small tabular text, for example "Sum ₦312.4m".
- Grouped mode: group header rows show the group value (tag), count and aggregates. They are collapsible.
- Create: "New opportunity" inserts a new row at the top, focused on the title cell (the placeholder text "Opportunity name"). Tab moves through the next cells. ⌘↵ saves and opens the record in the side panel.
- Empty view: the illustration "no records yet", a 20/600 line ("No opportunities yet"), one sentence, and two actions: "New opportunity" and "Import from CSV".
- No results: "No opportunities match these filters", with "Clear filters".

SELECTION ACTION BAR
- When rows are selected, a floating obsidian bar rises from the bottom centre: "12 selected · Assign owner · Change stage · Add to favourites · Export · Run workflow · Merge (2–5 selected) · Delete · ×".
- "Select all 340 matching" appears as a link inside the bar.
- The same actions appear in the right-click context menu.

KANBAN (Opportunities by stage, Tickets by status)
- Columns are separated by hairline rules, not set in boxes. Each column header: the stage name, the count, and the stage total in tabular money.
- Cards are minimal, ruled rectangles with a 4px radius, a hairline border and NO shadow. A card shows the title, account chip, amount, close date and owner avatar; up to 4 fields are configurable.
- An at-risk card gets a 2px champagne left edge, and an overdue card a critical red one: the active marker idea reused for state.
- Dragging lifts the card (shadow level 1 only while dragging), with a dashed hairline placeholder. Dropping onto a stage that requires fields (a blueprint) opens a compact inline form.
- "+ New" at the top of each column creates a card in place, with a focused title.
- A column total bar sits at the top: a thin, proportional 2px rule showing each stage's share of pipeline value.

LIST VIEW (mobile and narrow panels)
Two-line rows: title plus the key value on the right; the secondary line holds 2–3 fields.

CALENDAR VIEW
Month and week. Events are small ruled blocks in the record's colour field; clicking opens the side panel.

DELETED RECORDS
The same table in a "trash" mode: a critical red active marker on the header, columns for deleted by and deleted at, and Restore and Delete permanently actions.

DELIVERABLES
- The Opportunities table, default density, with 25 realistic rows of Nigerian B2B deals (₦ values, Lagos, Abuja and Kano accounts, diacritic names).
- The same at compact density in the dark theme.
- The filter sentence with a token popover open.
- The selection bar with a merge action.
- The new-row create state.
- Kanban by stage with a drag in progress and a blueprint-required form.
- The grouped table with aggregates.
- The deleted-records mode.
- Empty and no-results states.
- The mobile list view.

AVOID
- A toolbar of equally weighted buttons.
- Zebra stripes.
- Kanban cards with shadows and avatars-heavy footers.
- Pill tags.
- Raw IDs in cells.
- Truncated money.
- Centred numbers.
```

---

## Prompt 7: Record page and side panel

```
Kasuwa project. Using the design language, components and shell, design the record page (full page) and the record side panel (preview). The current version is a header, a long field list and tabs, with the activity timeline hidden behind a tab. Redesign it around what people actually do on a record: understand who this is, see what happened, and act.

FULL-PAGE LAYOUT: THREE ZONES ON ONE SHEET, DIVIDED BY HAIRLINES
1. Header band (full width):
   - Avatar or object glyph (48px).
   - The record title in Relay's page-title style (32/600), inline-editable.
   - Beneath it, the key facts as quiet inline text, separated by middots, for example for an opportunity: "Adebayo & Sons Distribution · ₦18,500,000 · Closes 12 Dec · Owner Tunde Bakare".
   - Right side: the primary action for this object type, as a jade button (Contact: "Send WhatsApp"; Opportunity: "Create quote"; Ticket: "Reply"), secondary quick actions as icon buttons (call, email, log activity, task), and "⋯" (favourite, merge, run workflow, export, copy link, delete).
   - Below: a stage or blueprint progress line for objects with stages, drawn as a segmented ruled line (not chevron pills). The current stage is marked with the active marker colour. Clicking a stage moves the record (with a required-fields popover if a blueprint demands it).
   - Next and previous: "3 of 120 in My open deals" with ↑ ↓ controls at the far right (shortcuts J and K).
2. Left column, "Facts" (about 320px): fields grouped into named sections (About, Contact, Commercial, System). Each row is label (subtle text, 12px) above value, or label left and value right at compact density. Empty fields show a hover-revealed "Add …" prompt. System fields (id, position, deleted at) are never shown; created by and updated by are humanised ("Created by Musa Bello via import · 3 Nov"). Relations appear as record chips, editable through the relation picker. The section order is admin-configurable.
3. Centre column, "Activity": the hero zone.
   - At the top, a composer with tabs: Note, WhatsApp, Email, SMS, Log call, Task. It is one input area that changes mode, with channel-appropriate controls (templates for WhatsApp, a subject for email).
   - Below it, the timeline: a vertical hairline with entries grouped by day (sticky day labels). Entries: messages (rendered as compact conversation excerpts, not big bubbles), calls (duration, disposition, a play control for the recording), emails (subject plus first line), field changes (a quiet single line: "Stage changed Proposal → Negotiation by Tunde"), tasks, notes, workflow runs, e-signature events.
   - Above the activity, a view switch (Relay's segmented control) with counts: Timeline · Tasks · Notes · Files · Emails · Calendar. Each item is a full view, not just a filter:
     - Timeline: everything, newest first, with a filter line (All · Conversations · Calls · Notes · Changes).
     - Tasks: open tasks grouped by due (Overdue in critical red, Today, Upcoming, No date), with a checkbox, title, assignee avatar and due date. Completed tasks are collapsed at the bottom. There is an inline "+ Add task" row.
     - Notes: a list of notes with title, a two-line excerpt, author and date. Clicking one opens it in the side panel, in a rich-text editor.
     - Files: a list (with a grid toggle) of attachments showing file-type glyph, name, size, uploader and date, with preview on click. A drop zone fills the view when you drag a file over the page. On slow connections, large files show an upload progress bar.
     - Emails: threads (not single messages), with subject, participants as avatars, the last-message excerpt, a message count and the date. On an account, threads from the account's people are included, and a toggle shows "Only this account's own threads".
     - Calendar: past and upcoming meetings linked to the record, with time, title, attendees as avatars and the location or call link, split into Upcoming and Past.
   - Linking model, to show explicitly: notes, tasks, emails and meetings can each be linked to SEVERAL records at once, through join tables. For example, a note about a deal can be linked to the opportunity, the account and two contacts.
     - Every note, task, email and meeting shows its other links as small record chips ("Also on: Adebayo & Sons, Ọláyínká Adébáyọ̀ +1").
     - The composer has a "Linked to" row, pre-filled with the current record, where the user can add or remove records with the relation picker.
     - Removing a link from one record doesn't delete the note, and the UI says so ("Unlink from this record" versus "Delete note").
4. Right column, "Context" (about 300px): related records as compact ruled lists with counts and "+ Add" (Contacts at this account, Open tickets, Quotes, Invoices), plus Kasuwa-specific context blocks: consent and DND per channel, lead score with its top 3 reasons, SLA status for tickets, territory, and the programme for BPO records. Each block can be collapsed. Admins can configure the order and visibility.

Objects with heavy domain content keep dedicated tabs, placed as underline tabs under the header band: Quote (line items), Invoice (lines and payments), Ticket (conversation thread), Journey (canvas). The default tab is always "Overview" (the three-zone layout).

SIDE PANEL (preview from tables, Kanban, inbox)
- 560px, attached to the right edge, overlaying the content with a hairline edge and shadow level 2.
- A compact header: avatar, title (20/600), the key facts line, actions, "Open full page" (⤢) and close.
- Below it, one scrolling column: Facts (top fields only, with "Show all fields"), then the composer, then the same activity view switch (Timeline · Tasks · Notes · Files · Emails · Calendar) in compact form.
- J and K move to the next or previous record in the underlying list without closing the panel, and the active marker follows in the table behind it.
- The panel can be pinned to dock it beside the table and narrow the table.

STATES
Loading (skeleton mirroring the layout), a deleted record (a critical red banner with Restore), read-only fields (lock glyph on hover with the reason), field-level restrictions (value masked "••••" with "Restricted"), and a merge preview.

DELIVERABLES
- The full page for a Contact (Ọláyínká Adébáyọ̀ at Adebayo & Sons, a WhatsApp-heavy timeline).
- The full page for an Opportunity (blueprint stages, quote related).
- The full page for a Ticket (SLA timer, conversation thread tab).
- The side panel over the Opportunities table, docked and overlay.
- The composer in WhatsApp-template mode and Log-call mode, including its "Linked to" row.
- Each activity view on the Account page for Adebayo & Sons: Tasks, Notes, Files (with a drag-over state), Emails (with the people-rollup toggle) and Calendar. Include their empty states, following Relay's empty-state pattern.
- A note linked to four records, showing its "Also on" chips, and the unlink-versus-delete choice.
- The mobile single-column record with a sticky bottom action bar.
- Dark theme for one page.

AVOID
- A long single field list.
- Activity hidden behind a tab.
- Chevron pills for stages.
- Chat bubbles in candy colours.
- Raw JSON or IDs.
- Every section in its own card.
- More than one primary button.
```

---

## Prompt 7b: Ask AI side panel (add-on to Prompts 6 and 7)

```
Kasuwa project. Using the Relay family system and the record index (Prompt 6) and record page (Prompt 7) you have designed, add the "Ask AI" side panel. It was missed in those prompts. Update the Prompt 6 and Prompt 7 screens to include its entry point, and design the panel itself.

ENTRY POINT
- In the page header of every record index and record page, an icon button sits immediately to the right of the primary "+ New …" button: a chat-bubble-with-sparkle glyph, 34px square, the secondary button style, tooltip "Ask AI (G then A)".
- When the panel is open the button shows its pressed state.
- The same panel opens from the command menu ("Ask AI") and with the shortcut G then A.

PANEL
- A 420px panel attached to the right edge, docked by default: the page content narrows, and the panel does not cover the table.
- On screens narrower than 1280px it overlays instead, with Relay's overlay shadow. It must coexist with the record side panel (Prompt 7): opening one replaces the other, with a back arrow to return.
- Header: the sparkle glyph, the title "Ask AI", and three icon buttons: New chat (pencil), Open full page (expand) and Close.

CONTEXT
The panel always knows where the user is, and shows it as a removable chip above the composer:
- "Looking at: Opportunities · My open deals (24)" on an index view.
- "Looking at: Adebayo & Sons Distribution" on a record page.
- "Looking at: 12 selected deals" when rows are selected.

EMPTY STATE
A heading, "What can I help you with?", followed by 3–4 suggestion rows that depend on that context. Each has an icon and a short verb phrase.
- Index view:
  - Summarise this view
  - Filter this view (for example "Show deals closing this month over ₦5m")
  - Create a record
  - Find duplicates
- Record page:
  - Summarise this account
  - Draft a WhatsApp follow-up
  - What changed this week?
  - Create a task
- Selection:
  - Summarise these 12
  - Update them in bulk
Clicking a suggestion sends it.

CONVERSATION
- The user's messages are right-aligned blocks on the jade tint, and the AI's are left-aligned on white. Neither has candy bubbles.
- AI answers can contain record chips, small Relay-style tables, and action cards with "Apply":
  - "Apply filter" changes the current view in place, with an Undo toast.
  - "Create 3 tasks" shows a preview list first.
  - Anything that writes data shows a confirmation with a diff before it runs.
- Show tool activity as quiet one-line steps ("Searched 340 opportunities", "Read Adebayo & Sons"), collapsible.
- Streaming text has a subtle cursor. A Stop button replaces Send while the answer streams.

COMPOSER
- A multi-line input with the placeholder "Ask, search or make anything…".
- Below it, a row with:
  - "+" to attach a file or a record
  - "@" mention for records and skills
  - a microphone for voice input (hidden when the browser has no speech support)
  - a small context-usage meter
  - the Send button (jade, disabled when empty)
- Enter sends. Shift+Enter adds a new line.

STATES TO DESIGN
- No AI provider configured. An admin sees an inline champagne banner, "AI isn't set up for this workspace", with "Set up in Settings › AI". A non-admin sees "Ask your admin to turn on AI".
- AI credits used up, with the Naira usage shown.
- A network error, with Retry.
- Thinking and streaming.
- A long conversation, with the composer stuck to the bottom.

CONVERSATION HISTORY
In the full-page view (/ai), a left list of past chats grouped by Today, Yesterday and Earlier, with a search field.

DELIVERABLES
- The Opportunities index (Prompt 6) with the panel docked, in its empty state, with the view context and suggestions.
- The same with an answer containing an "Apply filter" action card, and the view filtered behind it.
- The Adebayo & Sons account page (Prompt 7) with the panel showing a record summary and a "Create task" confirmation.
- The no-provider state for an admin.
- The overlay mode at 1024px.
- Dark theme for one of the above.
- The updated page headers of Prompts 6 and 7, showing the new button next to "+ New …".

AVOID
- A floating chat bubble in a corner.
- A purple or gradient AI colour. AI is marked only by the sparkle glyph and the jade tint.
- Robot avatars.
- A panel that covers the table it is talking about.
```

---

## Prompt 8: Conversations and the agent workspace

```
Kasuwa project. Using the design language, components and shell, design Conversations: the unified inbox for WhatsApp, SMS, email, webchat and USSD, and the agent's call workspace. This is the hero screen for Chidinma (BPO agent) and Wanjiru (support agent), who live here for an eight-hour shift. Optimise ruthlessly for speed, low bandwidth and keyboard use.

LAYOUT: THREE PANES ON ONE SHEET
1. Queue pane (about 340px):
   - Segmented tabs: Mine · Unassigned · Team · All. Channel filters as glyph toggles.
   - The programme scope is shown at the top for BPO agents.
   - Each conversation row (two lines, 64px):
     - channel glyph
     - contact name (diacritics!)
     - the last message excerpt
     - right-aligned, the time waiting as a live, tabular timer that turns champagne at the SLA warning threshold and critical red at breach
     - an unread dot
   - The active conversation has the active marker.
   - Waiting-time sorting by default.
2. Conversation pane (fluid):
   - A header: contact chip, channel and number (+234 803 555 0142), the WhatsApp 24-hour service window as a small countdown ("Window closes in 6h 12m": after it, only templates can be sent), assign, snooze, resolve.
   - The thread: message blocks aligned left (customer) and right (agent). They are not bubbles but blocks with a hairline left rule: customer with a neutral rule, agent with the jade active marker. Bot messages carry a small bot glyph. Internal notes sit on an champagne tint, labelled "Internal". Attachments are shown as compact file rows with lazy previews (bandwidth!).
   - The composer: a channel switcher, a template picker (WhatsApp templates with variable slots), canned responses on "/", AI-suggested replies above the composer (marked with the sparkle glyph, 2–3 options, Tab to accept), an emoji picker, attachments. ⌘↵ sends.
3. Context pane (about 320px):
   - the customer 360: key facts, open tickets and deals, last 3 interactions across channels, consent and DND status per channel
   - the knowledge base search, with suggested articles
   - for BPO, the programme's script for this contact reason

CALL MODE (the same screen, switched by an incoming or outgoing call)
- The conversation pane becomes the call workspace. A call header band shows the contact, the number, a large tabular call timer, and the mute, hold, transfer, record and end controls (end in critical red).
- Below it: the call script as a guided, step-by-step panel (the current step highlighted with the active marker, branching answers as large keyboard-selectable options).
- Beneath that: live notes.
- After hang-up, a wrap-up state: the disposition picker (required, keyboard-searchable), a notes summary (AI-drafted, marked with the sparkle glyph, editable), a follow-up task, and a wrap-up timer counting against the target. "Done (D)" returns the agent to Available.

AGENT STATE
The state lives in the top bar (from Prompt 3). Show how it reacts: incoming contact toast (with accept/decline shortcuts), state auto-change to "On call", and the wrap-up countdown.

LOW-BANDWIDTH AND FAILURE
- Messages that are sending (clock glyph), sent (single tick), delivered (double tick) and failed (critical red, with "Retry").
- An offline banner. The queue is cached, with a "last synced 2m ago" note.
- Images are click-to-load when on a slow connection.

USSD AND SMS
- USSD sessions are shown as a structured menu trail ("1 → Check balance → 2 → Mini statement"), not as chat.
- SMS shows a segment count and a character counter as you type.

DELIVERABLES
- The inbox with a WhatsApp conversation open (Mine tab, 9 waiting, 2 at risk).
- An outside-window state where only templates are allowed.
- Call mode mid-script.
- Wrap-up with a disposition.
- A USSD trail.
- Internal note and AI suggestions.
- The offline state.
- A supervisor "Team" tab with agent assignments.
- The mobile inbox (list, then thread).
- Dark theme for call mode.

AVOID
- Bright chat bubbles.
- Avatars on every message.
- Heavy media previews by default.
- A disposition as an afterthought.
- Modal dialogs during calls.
- Any layout that needs a mouse to complete a contact.
```

---

## Prompt 9: Service desk (tickets, SLAs, knowledge base, surveys)

```
Kasuwa project. Using the design language, components, shell, the record index (Prompt 6) and the record page (Prompt 7), design the service-desk-specific screens.

1. TICKETS INDEX
- The record index pattern with service defaults. Views: My open · Unassigned · Breaching soon · Awaiting customer · Solved.
- Columns: priority (a quiet glyph scale, not coloured badges), subject, requester chip, queue, assignee, SLA timer (live), status tag, channel glyph, last update.
- A slim "queue health" line above the table: per queue, waiting, at risk and breached as tabular numbers with champagne and critical red only when nonzero.
2. TICKET RECORD
- The Prompt 7 layout with the conversation thread as the default tab.
- Under the title, an SLA band: first-response and resolution targets as two ruled progress lines with time left, paused state ("Paused: awaiting customer"), and business-hours context ("Counts Mon–Fri 08:00–17:00 WAT").
- Macros in the composer ("/" menu), merge tickets, and linked tickets.
3. KNOWLEDGE BASE
- An editorial article list: title, collection, views, helpfulness score, last updated.
- An article editor with a page-title-style title, a clean writing canvas (content max 720px), a right rail for status (draft, review, published), audience (internal, portal), language versions (en, fr, pcm) and related tickets.
- The article reader matches the portal styling.
4. SURVEYS (CSAT/NPS)
- Results as a distribution chart (NPS: a diverging critical-red–neutral–jade bar, with detractors, passives and promoters) and verbatim responses in a ruled list with sentiment marks.
- A survey designer previews WhatsApp, email and web renderings side by side.
5. SERVICE ADMIN
Queues, SLA policies (a readable rule table: "Priority High · First response 1h · Resolution 8h · Business hours: Lagos office"), business-hours calendars with Nigerian public holidays, and entitlements.

DELIVERABLES
The tickets index, a ticket record, the KB list, the article editor, the survey results, the SLA policy editor and the business-hours calendar, in light theme, plus the tickets index in dark.

AVOID
Traffic-light badge soup, SLA shown as just a date, a KB that looks like a file browser.
```

---

## Prompt 10: Sales (pipeline, quotes, CPQ, invoices, payments, forecast)

```
Kasuwa project. Using the design language and the prior patterns, design the sales-specific screens for Tunde (rep) and Aisha (manager). Money must look trustworthy: precise, tabular and unambiguous about currency and tax.

1. PIPELINE
- The Opportunities Kanban from Prompt 6, plus a pipeline selector (several pipelines per workspace).
- A header summary line: "₦312.4m open · ₦96.0m weighted · 41 deals". Stage conversion rates appear between columns as small tabular percentages on the column rules.
2. QUOTE BUILDER (CPQ)
- A document-like composition on the sheet. The quote header (account, contact, currency, price book, validity) sits at the top.
- Line items in a clean line-item table: product chip, description, quantity, unit price, discount (% or amount), tax (VAT 7.5%), line total.
- A product search row at the bottom of the table ("+ Add product" with catalogue search, bundles expanding into children).
- A right-aligned totals block in tabular figures: subtotal, discount, VAT, total in a larger weight. Approval-required rules shown inline ("Discount above 15% needs Aisha's approval").
- A preview toggle shows the branded PDF beside the editor.
- Actions: Save draft, Submit for approval, Send via WhatsApp or Email, Send for e-signature.
3. QUOTE PDF and E-SIGN PAGE: a premium, restrained document template (tenant logo, headings in the tenant's colour, clean tables). Show the signer's view on mobile.
4. INVOICES
- An index with status tags (Draft, Sent, Part-paid, Paid, Overdue: critical red), amount, balance, due date.
- An invoice record with a payments table.
- A "Payment link" action that generates a Paystack link and shares it on WhatsApp.
- An e-invoicing compliance status line (submitted, validated, IRN shown in mono).
5. PAYMENTS: a reconciliation-style table of incoming payments matched to invoices, with unmatched items flagged in champagne.
6. CATALOGUE: products with variants, price books per currency, stock indication, and bundles.
7. FORECAST (Aisha):
- A forecast grid by rep and month: commit, best case, pipeline and closed, with target, editable overrides marked by a small champagne corner, and a roll-up row.
- Beside it, one chart: a cumulative closed-versus-target line with the forecast range as a shaded band (green ramp).
- A coaching column with deal-risk notes.
8. TERRITORIES: a hierarchical list (region › state › LGA) with assigned reps and account counts. Map optional, as a light, neutral map with a jade ramp.

DELIVERABLES
The pipeline board, the quote builder (edit and preview), the quote PDF, the e-sign mobile signer, the invoice record with a payment link, payments reconciliation, the forecast grid, and the mobile quote send flow.

AVOID
Floating money without a currency, misaligned decimals, cartoon "deal won" confetti, gauges and speedometers, coloured KPI tiles.
```

---

## Prompt 11: Marketing (segments, journeys, broadcasts, forms, attribution)

```
Kasuwa project. Using the design language and prior patterns, design the marketing screens for Kwame. Consent and cost are first-class: every send shows who will be excluded and what it will cost in local currency.

1. SEGMENTS
- The segment builder uses the filter sentence (Prompt 6) at larger scale, with a live audience count and a channel reachability breakdown: "8,412 contacts · 6,930 reachable on WhatsApp · 1,204 excluded (no consent / DND)".
- Exclusion reasons can be expanded.
2. JOURNEY BUILDER
- A canvas on a subtle dot grid on the light canvas. Steps are ruled nodes (not rounded blobs) with a step glyph and a summary ("Wait 2 days", "Send WhatsApp template: welcome_v2", "If clicked → …").
- Connectors are 1.5px neutral lines with right-angle routing. The step being configured opens a right side panel.
- Live journey mode shows counts on each step and connector. The selected node has the active marker.
- Quiet hours and frequency caps are visible at journey level.
3. BROADCASTS
- A send composer: channel; template, with a WhatsApp template preview rendered as it will appear on a phone (neutral phone frame, no brand logos); audience; schedule.
- A pre-send summary: audience, excluded with reasons, estimated cost (for example "≈ ₦412,600 at current Meta rates"), quiet-hours check.
- Post-send results: delivered, read, replied, clicked, opted out, as a ruled funnel.
4. SEQUENCES: step lists for sales outreach with a task queue view ("Today's sequence tasks").
5. FORMS AND LANDING PAGES: a form builder with a live preview, and a minimal landing-page block editor that uses tenant branding.
6. A/B TESTS AND ATTRIBUTION: variant comparison with confidence stated in words ("B wins with 94% confidence"), and an attribution table by channel and campaign with model switching (first touch, last touch, linear).

DELIVERABLES
The segment builder, the journey canvas (edit and live), the broadcast composer with the cost and consent summary, the broadcast results, the form builder, an A/B result and an attribution table, plus the journey canvas in dark theme.

AVOID
Rounded node blobs, rainbow-coloured flows, hiding exclusions, marketing-dashboard clichés (hero charts with gradients).
```

---

## Prompt 12: Automation (workflows, approvals, blueprints, AI assistant)

```
Kasuwa project. Using the design language and prior patterns, design the automation and AI surfaces for Emeka (admin) and everyday users.

1. WORKFLOW BUILDER
- A vertical flow (top to bottom), not a free canvas: a trigger card at the top (record created or updated, scheduled, webhook, manual, form submitted), then the steps (update record, create record, send WhatsApp/email, wait, branch, call AI, HTTP, run code).
- Steps are ruled blocks connected by a centre line, with "+" insertion points on the line. Branches split into side-by-side columns.
- The step editor sits in a right side panel. Variables from earlier steps can be inserted as mono tokens.
- A header holds the name, status (draft, active, paused), a "Test run" button and Publish (jade).
- Version history sits in a menu.
2. WORKFLOW RUNS: a ruled table of runs (status, trigger record chip, duration, started). A run detail view shows the flow with each step's status and its input and output (formatted key–values, with raw JSON behind a "View raw" toggle in mono).
3. APPROVALS: approval requests live in My work. An approval row shows the requester, the record, the reason ("Discount 22% exceeds 15% limit") and Approve or Reject with a comment. The approval process editor is a ruled step list.
4. BLUEPRINTS: a stage-transition designer: stages as columns, allowed transitions as connectors, and per transition the required fields, checklist and approver. It shows how the record page's stage line enforces it.
5. AI ASSISTANT
- A right-hand panel (420px) available everywhere, marked by a single AI sparkle glyph and the jade tint, never a separate AI colour. Reuse the panel already designed in Prompt 7b: the same entry button, context chip, suggestions, action cards and states. Here, show how it behaves inside the workflow builder and on dashboards.
- It is context-aware: a chip shows "Looking at: Adebayo & Sons". Suggested prompts relate to the context. Answers include record chips, small tables and "Apply" actions (for example "Create 3 follow-up tasks"), which show a confirmation diff before writing.
- A cost and usage line in Naira shows in the footer for admins.
- The full-page AI view (/ai) holds conversation history in a left list.
6. CHATBOTS: a bot designer reusing the workflow builder grammar, with a live WhatsApp preview.

DELIVERABLES
The workflow builder with a branch and the step panel open, a run detail, an approval in My work, the blueprint designer, the AI assistant panel over a record (with an Apply confirmation), and the chatbot designer.

AVOID
Free-form spaghetti canvases, robot or sparkle iconography everywhere (one restrained AI glyph only), AI shown as purple gradients, raw JSON as the default.
```

---

## Prompt 13: Insights and the contact centre (dashboards, reports, wallboards, QA, leaderboard)

```
Kasuwa project. Using the design language (including the data-visualisation palette) and prior patterns, design analytics and contact-centre oversight. Charts must be honest, labelled directly, and readable without a legend wherever possible.

1. DASHBOARDS
- An editorial grid, not a tile wall. Widgets sit on the sheet separated by hairlines, each with a sans title, a one-line takeaway in muted text ("Win rate up 4 pts since October"), and the chart.
- Widget types: number (KPI-style hero number, 34/600 tabular with a delta and sparkline), bar, line, stacked bar, funnel, table, pivot, map, record list.
- Edit mode shows resize handles and a widget library side panel.
- Filters live in the dashboard's filter sentence at the top.
2. REPORT BUILDER: the object and fields on the left, the filter sentence at the top, the result table in the centre, and the chart toggle. It supports grouping rows and columns into a pivot (summary report) and joined reports across objects.
3. WALLBOARDS (Musa, wall TVs)
- A dedicated TV mode at 1920×1080 and 3840×2160, dark theme, no chrome.
- Massive KPI-style numbers for service level, waiting, longest wait and agents available.
- Per-queue rows with live sparklines.
- Agents by state as a dense grid of name plus status dot plus time in state.
- Threshold states change the number colour (champagne, critical red), with no flashing except a single slow pulse on a fresh breach.
- Legible from 5 metres.
4. LEADERBOARD and GAMIFICATION (TV and desktop)
- A ranked ruled table with movement arrows, points and the metric.
- Restrained celebration: a fresh #1 gets a brief jade active-marker sweep. No confetti, trophies or cartoon badges.
5. QA
- Evaluation view: the recording or transcript on the left with a waveform and a time-linked transcript; the scorecard on the right as sections and questions with scoring controls, a running score, auto-fail rules and coaching notes.
- Calibration: several evaluators' scores side by side, with variance highlighted.
- Disputes: a two-party thread.
- Sampling rules: a rule editor.
- The BPO client sees a read-only portal version.

6. DARK CHART PALETTE (required)
The Prompt 1 chart palette was tuned for porcelain. Produce a dark-theme version of every chart ramp (categorical, sequential, diverging, and the status colours used in charts) tuned for the dark sheet, not just the light hexes reused. Each series must hold at least 3:1 against the dark sheet and stay distinguishable from its neighbours, including for common colour-vision deficiencies. Show the light and dark ramps side by side as a token table (token name, light hex, dark hex), so the values can be copied into code.

DELIVERABLES
A sales dashboard (view and edit), the report builder (pivot), a wallboard in TV mode (light is not needed), the leaderboard TV, a QA evaluation, a calibration comparison, one dashboard in dark, and the light/dark chart ramp token table.

AVOID
Gauges, 3D charts, donut overload, legends where direct labels fit, gradients in charts, the generic "4 KPI tiles + line chart" template, rainbow categorical misuse.
```

---

## Prompt 14: Settings

```
Kasuwa project. Using the design language and shell, redesign Settings: about 45 pages currently in one long list. Make it a calm, coherent "settings mode" with consistent page chrome, and challenge the grouping.

SETTINGS MODE
Entering Settings swaps the sidebar for the settings navigation. It has a "← Back to app" control, a settings search at the top (searches page names AND individual setting labels, and jumps to and highlights the setting), and these groups:
- You: Profile, Experience (theme, density, language, date/time/number formats, time zone, first day of week), Notifications, Connected accounts (email, calendar), Security (password, 2FA, passkeys, sessions), API keys.
- Workspace: General (name, logo, domain, default currency, locale), Members, Teams, Roles and permissions, Security policy (2FA enforcement, SSO, IP allowlist, approved domains), Usage and billing (Naira), Lab.
- Data: Data model (objects and fields), Pipelines, Blueprints, Lead assignment, Dispositions, Translations, Import history.
- Channels: Email and sending domains, WhatsApp, SMS, Webchat, USSD, Telephony, Routing, with one Communication overview page listing every channel with its status.
- Experience: Navigation and layout, Portals, Booking pages, Page layouts.
- AI: models, agents, prompts, tools, usage in Naira.
- Integrations: Marketplace apps, Chat integrations (Slack/Teams), Webhooks, Partners.
- Compliance and privacy: Consent and DND, Data-subject requests, Retention, Legal hold, Audit log, Sandboxes, Legal.
- Instance admin (only for instance admins): Health, Queues, Config, Feature flags, App monitoring.

PAGE CHROME (identical on every settings page)
- A breadcrumb, then a page title in Relay's page-title style, then a one-line description.
- Content in a 720px column for forms. Data-heavy pages (members, audit, data model) use the full width.
- Sections are separated by hairlines, each with a sans 16/600 heading and a short description on the left (a 1/3 column) and controls on the right (2/3): the classic, calm settings layout.
- A sticky save bar appears from the bottom when a form is dirty: "Unsaved changes · Discard · Save (jade)".
- Danger zone at the bottom: a critical red active marker plus a hairline-ruled section, with type-to-confirm dialogs.

KEY PAGES TO DESIGN
1. Experience: a live preview of theme and density beside the controls (a mini rendering of a table row and a date), with format examples updated live ("27 Nov 2026 · 14:05 · ₦1,250,000.00").
2. Members: a table with invites pending, roles, last active, status; a member detail page; the invite dialog (several emails, role, team).
3. Roles: a role list, then role detail with underline tabs: Permissions (an object × action matrix as a dense ruled grid with column and row toggles, plus field-level overrides in a drawer), Assignment, Settings.
4. Data model: an objects table (name, type standard or custom, fields count, records count, hub), then the object detail: a fields table (glyph, label, API name in mono, type, required, unique, indexed), the field editor in a side panel, relationships, indexes, and an optional relationship diagram (ruled boxes and orthogonal lines).
5. Communication overview: every channel as a ruled row with status (connected, needs attention, not set up), the sender identity, volume this month and cost.
6. Usage and billing: a usage meter per metered item (AI credits, WhatsApp conversations, SMS, storage) as ruled progress lines in Naira, plus invoices.
7. Audit log: a dense filterable table, with event detail in the side panel.

DELIVERABLES
The settings home (search plus groups), Experience, Members, Role permissions matrix, Data model object detail with the field editor open, Communication overview, Usage, Audit log, the dirty save bar, a danger-zone confirm, and the settings search with results.

AVOID
A settings home made of cards with icons, inconsistent page layouts, toggles without descriptions, save buttons at random positions.
```

---

## Prompt 15: Sign-in, workspace creation and onboarding

```
Kasuwa project. Using the design language, design the authentication and first-run journey. This is the first impression, so it should feel like a premium product, with restraint.

1. SIGN IN and SIGN UP
- A split layout on desktop. The left 5/12 holds the form on the surface. The right 7/12 is an obsidian brand panel matching Relay's rail: the Kasuwa lockup, a single statement in large page-title type with one phrase in jade glow ("Every customer, every channel, one ledger."), and one monoline illustration. There are no screenshots or fake testimonials.
- The form: email, then password or a magic link; SSO when configured (with workspace domain detection); a passkey option; 2FA step.
- Errors are inline and plain. Rate-limit messaging is humane ("Too many attempts. Try again in 2 minutes.").
- Mobile: the form only, with the wordmark on top.
2. CREATE WORKSPACE: name, URL slug (live availability), country (sets currency, time zone and compliance defaults: Nigeria → NGN, WAT, NDPA), business type (BPO, B2B sales, service, SME), team size. The business type shapes the default hubs.
3. INVITE and JOIN pages: who invited you, the workspace logo, your role, and Accept.
4. ONBOARDING (after creation)
- A focused, skippable setup flow inside the app shell, not a wizard modal. It is the Today page's first-run checklist (Prompt 5) expanded: connect WhatsApp (a QR or embedded signup state), import contacts (CSV with column mapping), set up a pipeline or queues depending on business type, invite the team.
- Each step is a full sheet page with a progress line at the top.
- The CSV import mapping: source columns on the left, Kasuwa fields on the right, auto-matched with confidence, sample values shown, and the dedup strategy chosen explicitly.

DELIVERABLES
Sign in (desktop and mobile), 2FA, create workspace, invite accept, the onboarding checklist, the WhatsApp connect step and the CSV mapping step.

AVOID
Gradient brand panels, floating product screenshots, carousels, confetti on completion (a quiet "You're set up" with the next best action is better).
```

---

## Prompt 16: External surfaces (portals, booking, e-sign, surveys, unsubscribe, webchat)

```
Kasuwa project. Design the pages Kasuwa's customers' customers see. These carry the tenant's brand (logo plus one brand colour), so build a restrained, themeable variant of the Kasuwa language: the same type and rules, with the tenant's colour in place of Kasuwa Green and a tiny "Powered by Kasuwa" footer. They must work perfectly on low-end Android phones over slow networks.

1. CUSTOMER PORTAL: sign in (magic link or WhatsApp OTP), my tickets (list and thread), new request form, knowledge base search and articles, my invoices with "Pay now" (Paystack).
2. BPO CLIENT PORTAL, for the bank or telecom CX head:
- An executive, trustworthy, read-only view of only their programme.
- An SLA summary (service level, answered, abandoned, average handle time) with trend lines.
- QA results by scorecard.
- Call recordings with a player and transcript.
- Downloadable reports.
- The client's own logo is primary, and the BPO's logo is secondary.
3. PARTNER PORTAL: deal registration, leads shared, co-marketing assets, commissions.
4. BOOKING PAGE: a host card (avatar, name, meeting type, duration), a date picker and time slots in the visitor's time zone, a details form, and a confirmation (with an add-to-calendar and a WhatsApp reminder opt-in).
5. E-SIGNATURE SIGNER: the document view with fields to sign highlighted in sequence ("Next field →"), draw, type or upload signature, and the completion state with a download.
6. SURVEY (CSAT/NPS): one question per screen, large tap targets (0–10 as a ruled scale, not circles), an optional comment, and thank-you. Also its WhatsApp rendering.
7. UNSUBSCRIBE and preferences: per-topic and per-channel toggles with clear consequences, and confirmation.
8. WEBCHAT WIDGET: a launcher (a compact square with a 4px radius, not a bubble), an open widget (380×600) with a greeting, pre-chat form, conversation (the same block style as the inbox), bot handoff to human ("Wanjiru joined"), offline-hours message with an email capture, and a mobile full-screen widget.

DELIVERABLES
Each surface on mobile (360px) first, plus desktop for the portals and booking. Show two tenant brand themes (a deep teal telecom, a burgundy insurer) to prove the theming works.

AVOID
Heavy hero images, chat-bubble launchers with bounce, stock photography, anything that needs more than 300KB to first paint.
```

---

## Prompt 17: Mobile and offline (PWA)

```
Kasuwa project. Design the mobile experience (installed PWA, 360–430px Android-first) for Tunde (field sales), Mama Ada (SME owner) and supervisors on the move. Mobile is not a squeezed desktop. Choose what matters and make it excellent.

1. NAVIGATION: the bottom bar (Today, Conversations, Search, My work, More) from Prompt 3. "More" opens a full-height sheet with hubs and favourites.
2. TODAY: the Prompt 5 briefing as a single column, with the headline at 24px page-title style and "Needs you" rows swipeable (right to complete, left to snooze).
3. RECORD: the single-column record with a sticky bottom action bar (Call, WhatsApp, Log, More). The facts are collapsible, then the timeline.
4. QUICK CAPTURE: a floating "+" offers New lead, New contact (from phone contacts), Log visit (with location check-in), Photo of business card (scanned into fields), Voice note to task.
5. QUOTES ON THE GO: pick a template, add products by search, totals in Naira, send via WhatsApp: in under 60 seconds.
6. OFFLINE
- A persistent, quiet status line when offline ("Offline · 3 changes waiting to sync").
- Records created or edited offline carry a small sync glyph.
- Conflict resolution screen: two versions side by side, field by field, choose per field.
- A sync-complete toast.
7. MAP: nearby accounts on a light, neutral map with jade pins, a list toggle and a route for today's visits.

DELIVERABLES
Today, the record, the quick-capture sheet, the quote-on-the-go flow (3 screens), the offline status and a conflict resolution, the map, and the More sheet, in light and dark.

AVOID
Hamburger menus, tiny tap targets, desktop tables on mobile, decorative headers that push content below the fold.
```

---

## Prompt 18: Interaction patterns, states and the final consistency audit

```
Kasuwa project. Two tasks. First, document Kasuwa's cross-cutting interaction patterns and system states as a single reference. Second, audit everything designed in this project for consistency and fix the drift.

PART A: PATTERNS AND STATES REFERENCE
For each of the following, show the canonical design and annotate its behaviour:
1. Loading: skeletons that mirror the layout, never full-page spinners; optimistic updates on edit, with a quiet rollback and a toast on failure.
2. Empty: first-use (Relay's empty-state pattern: a neutral icon tile, a bold line and 1–2 actions), no results (no illustration, a clear-filters action), inbox zero (a quiet satisfaction moment: the "inbox zero" illustration plus "All caught up").
3. Error: inline field errors, page-level errors (what happened, what to do, retry), a 404 and a permission-denied page (with "Request access", which notifies an admin).
4. Offline and degraded: the top-bar indicator, the cached-data note, queued actions.
5. Confirmation and undo: prefer undo toasts ("Deal deleted · Undo") over confirm dialogs, except for permanent or bulk destructive actions, which use type-to-confirm.
6. Inline editing: hover, focus, edit, save and the error cycle for a table cell and a record field.
7. Drag and drop: lift, placeholder, auto-scroll, drop and the invalid-drop cycle.
8. Selection: single, range (⇧), all, cross-page "select all matching".
9. Notifications: toast versus My work item versus banner versus email/WhatsApp. A decision table for which to use when.
10. Real-time: live updates when someone else edits (a subtle highlight of the changed cell for 2s, then fade; a presence avatar on a record someone else is viewing).
11. Permissions: hidden versus read-only versus masked, and when each applies.
12. Focus and accessibility: the focus ring spec, skip links, screen-reader labels for icon buttons, minimum targets, the reduced-motion swaps.
13. Motion catalogue: every animation in the system with duration and easing, on one page.

PART B: CONSISTENCY AUDIT
Review every screen produced in this project against Prompt 1 (tokens) and Prompt 2 (components). Produce a table of deviations (screen, element, what differs, the fix) covering:
- colour roles (does every screen match the Relay family (obsidian rail, porcelain canvas, white cards, jade primary, champagne only for attention)? has a cream background, navy primary, serif, coloured sidebar or rainbow icon crept back in?)
- the active marker used consistently for "where you are"
- Relay's type scale used consistently, and no serif anywhere
- tabular, right-aligned numbers everywhere
- radius discipline (Relay's radii)
- shadows only on floating layers
- spacing on the 4px scale
- one primary action per screen
- density modes
- dark-theme parity
- diacritics rendering
- currency formatting

Then show the corrected versions of the five worst offenders.

DELIVERABLES
The patterns reference board, the deviations table, and the corrected screens.
```
