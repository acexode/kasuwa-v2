# Kasuwa: Claude Design prompt pack (full visual and UX redesign)

## How to use this pack

1. **Create one Claude Design project** named "Kasuwa". Paste **Prompt 0 (project brief)** first and let it settle as project context.
2. **Run Prompt 1 (design language) next.** Every later prompt depends on it. Review it, iterate until you love it, and lock it before you continue.
3. **Run Prompt 2 (components) and Prompt 3 (shell and navigation)** next. They set the parts and the frame that every screen uses.
4. **Run Prompts 4–17 in any order.** Each one is self-contained: it restates the context it needs and refers back to Prompts 1–3 by name.
5. **Finish with Prompt 18 (consistency audit).** It looks for drift across everything produced.

Each prompt ends with a **Deliverables** list and an **Avoid** list. If a result slides back towards generic SaaS (rounded cards in a grid, gradient heroes, badge confetti), paste that prompt's Avoid list back in and ask for a revision.

**Revision (27 Nov 2026).** The first version of this pack asked for a "paper and ink, broadsheet" look with a serif. That recreated the design the stakeholders had already rejected as dull and newspaper-like. Prompts 0 and 1 now set a colour-confident direction, "market colour", and every later prompt follows it. If a Claude Design project was started with the old version, paste the **Course correction** prompt below into it first. Otherwise start a fresh project with the revised Prompt 0.

## Course correction (paste into a project started with the old pack)

```
Stop and change direction. The stakeholders rejected an earlier Kasuwa design for being "dull, like a newspaper, almost black and white, no energy". The current work repeats that design's traits: a cream/paper background, near-black ink, grey hairline rules, a serif display face and a broadsheet feel. My earlier brief asked for that look. That was my mistake, and it is now withdrawn.

New, binding direction, "MARKET COLOUR": Kasuwa means "market". The product must feel as colourful and energetic as a West African market, with a world-class team's discipline.

1. BACKGROUNDS
   - Crisp, clean neutrals with a slight cool-green bias: canvas around #F4F7F5, white surfaces, borders around #DCE4DF.
   - No cream, beige, ivory or paper tones anywhere.
2. BRAND
   - Kasuwa Emerald, around #00875A (vivid, not dull forest green), for primary buttons (white text), links, focus and positive money.
   - The main sidebar is a SOLID deep-emerald block (around #0B3B2C) with white text.
   - Saffron (around #FFB020) is the signature accent: the selvedge marks on the sidebar, highlights, wins, progress.
3. HUB COLOURS
   - Each product hub owns one vivid colour, used for its nav icon tile, a 3px accent on its page headers, its illustrations and its first chart series:
     - Sales: emerald
     - Service: lagoon teal (#0B9AA8)
     - Marketing: hibiscus coral (#F0573E)
     - Contact centre: saffron (#E89B00)
     - Insights: cobalt (#2F6BEA), flat, never navy
     - Automation: magenta (#C2287A)
4. STATUS: success emerald, warning amber (#F59E0B), danger crimson (#E5383B), info teal. Keep them distinguishable from the hub colours.
5. TYPE
   - All sans, and remove the serif entirely.
   - Keep Inter for UI. Your glyph-coverage testing was excellent, so keep doing it.
   - Choose a characterful display sans for titles and big numbers (bold 700–800, tight tracking): test Bricolage Grotesque, Plus Jakarta Sans, Sora, Outfit, Manrope, Figtree, Onest against the Yoruba, Hausa, Igbo, Twi and ₦/₵ glyph set, and pick the most characterful one that passes.
   - Keep a passing mono (Noto Sans Mono).
6. SHAPE
   - 8px radius for controls and grouped panels, 6px for tags, 12px for floating layers.
   - Panels separate by tone (white on the tinted canvas) with soft, sparing elevation.
7. COLOUR COVERAGE
   - Every screen must show the brand colour and its hub colour clearly: sidebar, header accent, primary action, avatars on vivid tints, coloured tags, full-colour charts and full-colour flat illustrations.
   - A screen that reads as grey or black-and-white has failed.
8. STILL AVOID: gradients, glassmorphism, neon, navy/indigo as primary, pastel wash-outs, pill shapes everywhere, decorative African clichés (kente borders, maps, drums, tribal motifs), and all six hub colours crowding one small area.

Redo the design language specimens (colour, typography, tokens, the at-a-glance board) under this direction. Put a small "Not this" sketch of the rejected cream/navy/serif style beside the new board so the difference is obvious. Then continue with the remaining prompts using the new direction.
```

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

A PREVIOUS DESIGN WAS REJECTED. DO NOT REPEAT IT.
An earlier Kasuwa design was rejected by the stakeholders. Its traits:
- a cream/beige page background
- a navy/indigo primary colour
- near-black text on that paper ground
- thin grey rules
- a serif display face

The stakeholders' verdict: "dull, like a newspaper, almost black and white, no energy." Treat every one of those traits as banned. Specifically:
- No cream, beige, ivory or "paper" backgrounds.
- No navy or indigo as the brand or primary colour.
- No serif typefaces anywhere in the product UI.
- No monochrome, ink-on-paper, broadsheet or editorial-print aesthetic.
- No screen whose colour comes only from status badges.

DESIGN AMBITION
Premium, sophisticated and distinctive, as if a world-class product team designed it. It should be confident, colourful and alive.

Kasuwa means "market", and a West African market is one of the most colourful, energetic places on earth. The product should carry that energy: bold, flat colour used with intent, a confident sans-serif voice, and visible colour on every screen. The craft keeps it premium: disciplined layout, restraint in how many colours meet at once, and colour that always means something.

Think of the confidence of wax-print and Ankara colour, translated into modern product design through colour blocking and a vivid, well-tuned palette. Use the colour, never the patterns as decoration. No kente borders, no map-of-Africa graphics, no drums, no tribal motifs.

PRINCIPLES (apply to every decision)
1. Colour with purpose, and plenty of it. Every screen shows the brand colour and its hub colour clearly: in the navigation, the page header, key actions, avatars, charts and illustrations. Colour signals identity (brand and module), state and attention. A screen that looks grey has failed.
2. Structure without clutter. Group content with clear sections and light, tinted surfaces where grouping helps. Avoid both walls of identical cards and endless grey hairlines.
3. One loud thing per screen. Every screen has one primary action and one focal number or list. Everything else steps back.
4. Information density with air. Show a lot, but on a strict grid, with consistent rhythm and tabular alignment.
5. The work comes to you. Surface what needs attention (SLA at risk, a deal gone quiet, an approval waiting) instead of making people hunt through modules.
6. Context is ambient. The current workspace, BPO programme, agent state and connectivity are always visible.
7. Keyboard-first, touch-friendly. Every action is reachable from the command menu and a shortcut, and every touch target is at least 40px on mobile.

GLOBAL AVOID LIST (applies to every prompt)
- Everything in the rejected-design list above: cream or paper backgrounds, navy/indigo primary, serif type, the newspaper look, colourless screens.
- Purple-to-blue gradients, decorative gradients of any kind, glassmorphism, frosted blur, and neon glows.
- Rounded cards as the only layout idea, card grids for everything, and pill shapes everywhere.
- Heavy drop shadows.
- Badges, icons or emoji added for decoration. An icon must help someone scan or recognise something.
- Generic dashboard templates: four KPI tiles in a row, a donut chart and a line chart.
- Stock illustrations of people at laptops, 3D blobs, abstract waves.
- Inconsistent spacing, centred body text, and walls of equally weighted buttons.
- Lorem ipsum. Use realistic Nigerian, Ghanaian and Kenyan business data.
```

---

## Prompt 1: Design language and tokens

```
Kasuwa project. Using the project brief, create Kasuwa's complete design language as a living style guide: a set of specimen pages I can review, plus a token specification a developer can implement as CSS custom properties. This is the foundation for every later screen, so be precise and opinionated, and justify each decision in one line.

REMEMBER THE REJECTION (see the brief): no cream or paper backgrounds, no navy/indigo primary, no serif, no newspaper look. The stakeholders asked for energy and colour.

CONCEPT: "MARKET COLOUR"
- A West African market's energy: confident, saturated, flat colour, organised with a designer's discipline.
- Colour does three jobs:
  - Identity: the Kasuwa brand colour, plus one colour per product hub.
  - Wayfinding: you always know which hub you're in from its colour.
  - Meaning: state and attention.
- The craft (grid, type, restraint in how many colours meet at once) keeps it premium rather than loud.
- Reference points for the level of colour confidence: Stripe's product pages, Linear's coloured project system, Monzo's app, Duolingo's brand discipline, and contemporary Lagos fintech and fashion brands. Do not copy any of them.

SIGNATURE DEVICE: "THE SELVEDGE"
A selvedge is the woven, finished edge of a cloth. In Kasuwa it is a 3px vertical bar in a vivid accent colour (saffron on the dark brand sidebar, the hub colour on light surfaces) that marks *where you are*:
- the active navigation item
- the focused table row
- the open record in a list
- the current programme in the switcher
- the selected step in a builder
- the active conversation in the inbox

It replaces grey filled "active" backgrounds. Pair it with a soft tint of the same colour behind the active item. Specify its exact behaviour: width, colour per surface and theme, inset, and how it animates between items (slides vertically over 180ms, never fades).

COLOUR
Build two themes, Light ("Day market") and Dark ("Night market"), from these starting points. Refine the values, but keep the roles and the energy. Every colour must be vivid enough to feel alive, and every text pairing must still pass WCAG AA.

Neutrals: clean and crisp, with a very slight cool-green bias. NEVER cream, beige or warm paper.
- canvas (app background): around #F4F7F5
- surface (tables, panels, cards): #FFFFFF
- subtle (hover, inset areas): around #EAF0EC
- border: around #DCE4DF
- text: around #0F1A15 (deep green-black, not pure black)
- text-muted: around #4A5751
- text-subtle: around #7A8781

Brand:
- Kasuwa Emerald (around #00875A): vivid and confident, not a dull forest green.
  - Primary buttons, links on light surfaces, focus rings, selected states, positive money (won, paid).
  - Primary buttons are emerald with white text.
- Deep Emerald (around #0B3B2C): the brand surface. The main sidebar is a solid deep-emerald block with white text and saffron selvedge marks. This single colour block gives every screen instant identity and energy.
- Saffron (around #FFB020): the signature accent.
  - The selvedge on dark surfaces, highlights, key moments (a deal won, a target hit, onboarding progress), and the notification dot.
  - On light surfaces, use a deeper saffron (around #B97800) for text so it passes contrast.

Hub colours: each product hub owns one vivid colour, used for its icon tile in the navigation, a 3px top accent on its page headers, its empty-state illustrations and its charts' first series. Start from:
- Sales: emerald (#00875A)
- Service: lagoon teal (#0B9AA8)
- Marketing: hibiscus coral (#F0573E)
- Contact centre: saffron (#E89B00)
- Insights: cobalt (#2F6BEA). It is flat cobalt, clearly blue rather than navy, and it is not the brand.
- Automation: magenta (#C2287A)
Each hub colour has a tint (for backgrounds, avatars and tags) and an on-tint text colour that passes AA.

Status (vivid, unmistakable):
- Success uses brand emerald.
- Warning and at risk use amber (around #F59E0B, with darker text around #92400E).
- Danger and breach use crimson (around #E5383B).
- Info uses lagoon teal.
Status colours must stay distinguishable from the hub colours where they sit together; say how you handle coral versus crimson.

Dark theme: deep green-charcoal (around #0C1411 canvas, #131D19 surface, #1B2722 raised), never blue-black or brown. The sidebar goes even deeper emerald (around #06261C). All accents are lifted so they glow without neon (emerald around #2BD49A, saffron #FFC24D, coral #FF7A63, teal #3CC8D4, cobalt #6E9BFF, magenta #F06AAE).

Tags and selects: specify 10 vivid option colours for user-defined select fields (emerald, teal, cobalt, coral, saffron, magenta, violet, lime, rose, slate). Each has a tint background and a strong text colour that pass AA in both themes. Tags have a 6px radius, not full pills.

Avatars: initials on vivid hub-palette tints, derived from the name, so lists of people look lively rather than grey.

Data-visualisation palette:
- 8 vivid categorical colours drawn from the hub palette, colour-blind-checked and ordered for maximum adjacent contrast.
- A sequential ramp in emerald.
- A diverging ramp from crimson through a light neutral to emerald.
- Status rules: breach is always crimson, at risk always amber.
Show charts on light and dark surfaces. Charts should look rich and colourful, not grey with one accent.

COLOUR COVERAGE RULE: on any screen, brand and hub colour should be clearly visible: the sidebar block, the hub accent in the header, primary actions, avatars, tags and charts. Neutral grounds keep data readable, but no screen should read as grey or black-and-white.

Produce a contrast table for every text-on-background pair you define.

TYPOGRAPHY
All sans. No serif anywhere. Three voices:
- Display sans for page titles, record titles, the home briefing headline, empty-state headlines and big numbers.
  - Bold (700–800), tight tracking, with real personality: confident, modern, a little warm.
  - Candidates to test: Bricolage Grotesque, Plus Jakarta Sans, Sora, Outfit, Manrope, Figtree, Onest. Pick the most characterful one that passes the glyph test below. If none passes, use the UI sans at 700–800 with tightened tracking.
- UI sans for everything operational. Inter is acceptable (it passes the glyph test). Weights 400/500/600, with tabular figures.
- Mono for IDs, codes, API keys, keyboard shortcuts and formula expressions (Noto Sans Mono passes the glyph test).

Hard requirements: verify glyph coverage for:
- Yoruba under-dots and tone marks (ẹ ọ ṣ and combining accents)
- Hausa hooked letters (ɓ ɗ ƙ ƴ)
- Igbo (ị ọ ụ ṅ)
- Twi (ɛ ɔ)
- currency symbols ₦ ₵

Define a fallback stack, for example Noto Sans, that matches metrics. Show a specimen line of real names in every style.

Type scale (adjust if you have a better rationale):
- 11/16 caption
- 12/16 small and table meta
- 13/20 UI base (compact and default density)
- 14/20 body (comfortable density and long text)
- 16/24 section headings (UI sans, 600)
- 22/28 display page title (700)
- 30/36 display record title (700–800)
- 44/48 display hero numbers (800)

Letter-spacing: tight on display sizes (-0.02em), +0.04em on uppercase micro-labels. Uppercase micro-labels are allowed only for table group headers and section eyebrows.

Numbers: tabular figures in every table, list, KPI and money value. Right-align numeric columns. Compact formats (₦48.2m) show the full value on hover.

SPACE, GRID, SHAPE
- 4px base unit. Spacing scale 4, 8, 12, 16, 24, 32, 48, 64.
- Three density modes:
  - Compact: table row 28px, 13px base. Agents and power users.
  - Default: row 32px.
  - Comfortable: row 40px, 14px base. SMEs and mobile.
  Show one table in all three.
- Layout grid: a 12-column fluid grid for the content area, a fixed 248px sidebar (collapsible to a 56px rail), and side panels in 3 widths (420 / 560 / 720px).
- Radius: 8px for controls (buttons, inputs) and grouped content panels; 6px for tags; 12px for floating layers (menus, popovers, dialogs). Full circles only for avatars and status dots. Edge-attached structures (sidebar, table body) are square. No full pills except the segmented control.
- Elevation: soft and sparing. Content panels separate by tone (white on the tinted canvas), not heavy shadows. Floating layers get one soft shadow. Define three levels at most.

ICONOGRAPHY
- Lucide-compatible line icons, 1.5px stroke on a 16px and a 20px grid.
- Rules: icons in navigation, field-type indicators and toolbar actions; NO icons in front of every label in a form or list, and NO icon-only buttons without a tooltip and shortcut.
- Design 12 custom Kasuwa glyphs in the same style where Lucide is weak: WhatsApp-style chat (generic, not the logo), USSD, programme/BPO client, SLA timer, disposition, scorecard, consent, DND, Naira payment, journey, blueprint, and the Kasuwa mark.

ILLUSTRATION
- Bold, flat, full-colour illustrations in the hub palette, with confident shapes and no outlines or only thin dark outlines, drawn from contemporary everyday commerce: a phone buzzing with chats, a market stall's striped awning, stacked parcels, a shopfront, a handshake, coins and a receipt.
- Each illustration leans on its hub colour, so an empty Marketing page feels coral and an empty Service page feels teal.
- Contemporary, joyful and observational, never folkloric or stereotyped.
- Used only for empty states, onboarding, errors and offline. Each is under 8KB as SVG.
- Produce 6: no records yet, no results, inbox zero, offline, permission denied, first workspace.

MOTION
- Durations: 120ms for micro (hover, press, toggle), 180ms for components (menus, panels, the selvedge), 240ms for page-level transitions.
- One easing curve for entering (cubic-bezier(0.2, 0, 0, 1)) and one for exiting. No springs, no bounce.
- Respect prefers-reduced-motion by swapping movement for opacity.
- Specify: button press, row hover revealing actions, inline cell becoming an input, a save confirming in place (a tick that replaces the value's trailing edge for 800ms), the side panel sliding in over content, toast enter and exit, the selvedge moving, the skeleton shimmer (subtle, 1.6s, slow), a number counting up on KPI change (wallboards only).

VOICE IN UI COPY
Plain, direct and warm. Sentence case everywhere. Verbs on buttons ("Send quote", not "Submit"). Numbers before nouns ("6 deals closing this week"). No exclamation marks except success in onboarding. Show 10 before/after copy examples.

DELIVERABLES
1. A token sheet: colour (both themes), type, space, radius, elevation, motion, z-index and density, with names in a `--k-*` CSS-variable naming scheme.
2. Specimen pages: colour (with contrast table), typography (with multilingual name specimens and money formatting), data-vis palette, iconography (with the 12 custom glyphs), illustration set, motion spec (annotated frames), and the selvedge device.
3. A one-page "Kasuwa at a glance" board: the deep-emerald sidebar, a page header with its hub accent, a contact record row, a KPI with a chart, tags, avatars and buttons, rendered in Light and Dark, so the energy is visible in one look. Put it next to a small sketch of the rejected style (cream, navy, serif, grey rules) labelled "Not this", to show the difference.

AVOID
Everything in the brief's global avoid list, plus:
- Cream, beige or paper backgrounds; navy or indigo as the primary; any serif.
- Near-black primary buttons, or a mostly black-and-white palette.
- Pale, washed-out pastels standing in for colour.
- All six hub colours crowding one small area. A screen leads with its own hub colour plus the brand.
- Grey-blue "enterprise" neutrals.
- Gradients.
```

---

## Prompt 2: Core component library

```
Kasuwa project. Using the locked design language from Prompt 1 (market colour, the deep-emerald sidebar, hub colours, emerald primary actions, the selvedge, three density modes), design the core component library. Every component must be shown in both themes and in every state: default, hover, focus-visible, active/pressed, disabled, loading, error and read-only, at compact and comfortable density.

ACTIONS
- Buttons:
  - Primary: emerald fill with white text.
  - Secondary: hairline border on surface.
  - Tertiary: text only, with an underline on hover.
  - Destructive: crimson text, then a crimson fill only inside the confirmation dialog.
  - Icon button: 28px compact and 32px default, tooltip with shortcut.
  - Split button: "Create ▾".
- Show where a keyboard hint sits inside a button (a mono "⌘↵" in the subtle text colour).
- Link styles (cobalt, underline offset 3px).

INPUTS
- Text, textarea (auto-grow), number (right-aligned, tabular), currency (currency code selector left, amount right, live compact preview), phone (country selector with dialling code, formatted as typed, a WhatsApp-reachable indicator), email.
- Date, date range, time, date-time (with time-zone hint), duration.
- Select, multi-select, combobox with search and "create new", relation picker (search records, recent, create), member picker (avatar + name + team), rating, toggle, checkbox, radio, colour, icon picker.
- Rich text editor (minimal toolbar on selection only), file upload (drop zone as a hairline dashed rule, not a card).
- Labels sit above fields. Help text sits below in subtle text. Errors use crimson with an icon and the message in plain language.

FIELD DISPLAY SYSTEM (the most important part: it is used in tables, Kanban cards, the record page and the side panel)
Design the read and edit state for every field type:
TEXT, NUMBER, CURRENCY, PERCENT, BOOLEAN, DATE, DATE_TIME, SELECT, MULTI_SELECT, RATING, ADDRESS, EMAILS (several, primary first, "+2"), PHONES (several, with WhatsApp availability), LINKS (domain shown, favicon optional), FULL_NAME (handles a single name, several given names and diacritics), ACTOR ("Created by Musa Bello via API" with a source glyph: person, API, import, workflow, email sync), RICH_TEXT (two-line preview), FILES (type glyph and count), ARRAY, JSON (collapsed key preview, never raw braces in a table), RELATION (a record chip: avatar or object glyph plus title, clickable), MULTI-RELATION ("Adebayo & Sons +3"), FORMULA (value plus a small ƒ marker on hover), SCORE (a 0–100 bar plus number), SLA TIMER (counting down; amber under 25%, crimson when breached), CONSENT (channel glyphs: granted, denied, unknown), DND status.

Rules:
- The empty value is a quiet "—" in tables. On the record page it is a hover-revealed "Add phone" affordance.
- Truncation keeps the start of a name and shows the full value in a tooltip after 400ms.
- No raw IDs or JSON are ever shown to a user.

RECORD CHIP
The universal reference to a record: 20px avatar or object glyph plus title, hairline on hover, the selvedge when it is the current record.

DATA DISPLAY
- Avatar: initials on a tone derived from the name, with photo; sizes 20/24/32/48.
- Avatar group, status dot (agent states: available emerald, on call cobalt, wrap-up amber, break slate, offline hollow).
- Tag (3px radius), key–value list, stat (label above, number below, delta in the right colour with an arrow, not a badge), progress bar (2px, ruled).
- Inline sparkline, timeline item, kbd key.

OVERLAYS
- Menu and dropdown: 8px radius, one shadow, items 28/32px, shortcuts right-aligned in mono.
- Context menu, popover, tooltip.
- Dialog: small for confirm, medium for forms; a title in the UI sans at 16/600. The destructive confirm dialog makes the user type the record name for permanent deletes.
- Side panel: attached to the right edge, no radius, a hairline left edge, an overlay variant and a docked variant.
- Toast: bottom-left, deep-emerald background, one action, auto-dismiss after 5s; errors persist until dismissed.

FEEDBACK
Banner (in-page, full width, a selvedge in the state colour, not a coloured box), inline alert, skeletons that mirror the real layout, spinner (only inside buttons), progress for imports, offline bar.

NAVIGATION PIECES
Tabs (a 3px underline in the hub colour, no pills), breadcrumbs, segmented control (hairline outline, emerald fill for the selected segment), pagination (rarely used, because tables virtualise), stepper for builders.

TABLE PRIMITIVES (full table behaviour comes in Prompt 6)
Header cell (field-type glyph, label, sort indicator, resize handle), body cell (each field type at each density), the frozen first column with the record chip, the selection checkbox column, the aggregate footer cell, group header row.

DELIVERABLES
1. A component sheet per category, every state, both themes.
2. A "field matrix" page: rows are field types, columns are table cell / Kanban card / record page / input state.
3. Usage notes per component: when to use it, when not to, and its keyboard behaviour.

AVOID
- Pill buttons and pill tags.
- Shadows on cards and tables.
- Coloured icon circles.
- Green primary buttons.
- Badges for counts that don't need them. A count is plain tabular text unless it demands action, and then it is an amber dot plus the number.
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
1. Workspace and programme switcher. The tenant logo and name, and for BPO workspaces the current client programme (for example "Crestline Telecom — Customer care"), marked with the selvedge. Switching programme re-scopes every list in the app. This must feel like changing rooms, not changing a filter.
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
  - Connectivity indicator. Hidden when online; amber "Reconnecting…" or crimson "Offline: changes will sync".
  - Notifications bell (opens a My work popover).
  - AI assistant toggle (opens the right-hand assistant panel).

SIDEBAR DETAILS
- 248px. It collapses to a 56px icon rail (⌘\) with tooltips and flyout groups.
- Items are 30px in default density with the 16px icon, label and an optional count on the right. Counts are tabular in a soft tint, and become saffron only when they need action.
- The active item has the saffron selvedge on its left edge, a soft lighter-emerald tint behind it and a weight change to 600. No pill.
- Group headers are uppercase micro-labels with a chevron that rotates on collapse.
- Drag to reorder favourites and hubs, with a quiet 1px insertion rule.
- The sidebar is a solid deep-emerald block with white text, hub icon tiles in their hub colours, and saffron selvedge marks. Content sits on the light canvas to its right.

CONTENT FRAME
The content area is one "sheet": the surface tone, edge to edge, no rounded card, no gutter around it. Page header pattern:
- a bold display page title (22/28), with the hub's colour as a 3px accent along the top of the header
- an optional one-line description
- the view tabs or toolbar below it
- the primary action at the top-right (emerald button)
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
5. Annotated interaction specs for collapse, reorder, the selvedge moving and the programme switch transition.

AVOID
- A flat list of modules.
- Coloured icons in the sidebar.
- Filled active-item pills.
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
  - Ask AI: when the query reads like a question, the final row offers "Ask Kasuwa AI: '…'" in cobalt.
  - Preferences: toggle theme, change density, switch language, switch programme, set agent state.
  - Help: keyboard shortcuts, what's new.
- Each row: 32px, icon, label with the matched characters in weight 600 (no yellow highlight), and the shortcut right-aligned in mono.
- The selected row gets the selvedge plus a sunken tint.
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
- Top: a bold display headline sentence (30/36), with key figures picked out in the hub or saffron colour, generated from data, that summarises the day.
  Examples:
  - "Six deals worth ₦48.2m close this week. Two still need a quote."
  - "Three tickets breach SLA before noon. Queue is 40% above normal."
  The date and greeting sit above it in small subtle text ("Thursday 27 November · Good morning, Tunde").
- Below it: a ruled, two-column editorial layout, not tiles:
  - Left column (about 8/12): "Needs you". A prioritised list of items requiring action, mixed across modules, ranked by urgency. Each row:
    - urgency marker (crimson breach, amber at risk, none for normal)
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
- A bold display object title ("Opportunities") with the record count in subtle tabular text.
- To its right:
  - the primary "New opportunity" split button (emerald); the dropdown offers "Create with form" and "Import"
  - a "⋯" menu: Import, Export view, Export selection, Deleted records, View settings (fields shown and order), Group by, Density, Copy view link, Add view to favourites.
- Saved views as underline tabs directly beneath the title ("All · My open deals · Closing this month · Lagos region · +"), each with a count. Overflowing views go into a "More ▾" tab. Unsaved changes to a view show a quiet amber dot on the tab, with "Save" and "Reset" appearing at the right of the filter line.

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
- Keyboard focus is a cell outline (emerald 1.5px). The focused row gets the selvedge.
- Inline edit: Enter or a double-click turns the cell into its input in place. Escape cancels. Enter saves, and the save confirms with the tick animation.
- An aggregate footer (sticky): per column, sum, average, count, empty and so on, chosen per column, shown in small tabular text, for example "Sum ₦312.4m".
- Grouped mode: group header rows show the group value (tag), count and aggregates. They are collapsible.
- Create: "New opportunity" inserts a new row at the top, focused on the title cell (the placeholder text "Opportunity name"). Tab moves through the next cells. ⌘↵ saves and opens the record in the side panel.
- Empty view: the illustration "no records yet", a bold display line ("No opportunities yet"), one sentence, and two actions: "New opportunity" and "Import from CSV".
- No results: "No opportunities match these filters", with "Clear filters".

SELECTION ACTION BAR
- When rows are selected, a floating deep-emerald bar rises from the bottom centre: "12 selected · Assign owner · Change stage · Add to favourites · Export · Run workflow · Merge (2–5 selected) · Delete · ×".
- "Select all 340 matching" appears as a link inside the bar.
- The same actions appear in the right-click context menu.

KANBAN (Opportunities by stage, Tickets by status)
- Columns are separated by hairline rules, not set in boxes. Each column header: the stage name, the count, and the stage total in tabular money.
- Cards are minimal, ruled rectangles with a 4px radius, a hairline border and NO shadow. A card shows the title, account chip, amount, close date and owner avatar; up to 4 fields are configurable.
- An at-risk card gets a 2px amber left edge, and an overdue card a crimson one: the selvedge idea reused for state.
- Dragging lifts the card (shadow level 1 only while dragging), with a dashed hairline placeholder. Dropping onto a stage that requires fields (a blueprint) opens a compact inline form.
- "+ New" at the top of each column creates a card in place, with a focused title.
- A column total bar sits at the top: a thin, proportional 2px rule showing each stage's share of pipeline value.

LIST VIEW (mobile and narrow panels)
Two-line rows: title plus the key value on the right; the secondary line holds 2–3 fields.

CALENDAR VIEW
Month and week. Events are small ruled blocks in the record's colour field; clicking opens the side panel.

DELETED RECORDS
The same table in a "trash" mode: a crimson selvedge on the header, columns for deleted by and deleted at, and Restore and Delete permanently actions.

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
   - The record title in the display face (30/36), inline-editable.
   - Beneath it, the key facts as quiet inline text, separated by middots, for example for an opportunity: "Adebayo & Sons Distribution · ₦18,500,000 · Closes 12 Dec · Owner Tunde Bakare".
   - Right side: the primary action for this object type, as an emerald button (Contact: "Send WhatsApp"; Opportunity: "Create quote"; Ticket: "Reply"), secondary quick actions as icon buttons (call, email, log activity, task), and "⋯" (favourite, merge, run workflow, export, copy link, delete).
   - Below: a stage or blueprint progress line for objects with stages, drawn as a segmented ruled line (not chevron pills). The current stage is marked with the selvedge colour. Clicking a stage moves the record (with a required-fields popover if a blueprint demands it).
   - Next and previous: "3 of 120 in My open deals" with ↑ ↓ controls at the far right (shortcuts J and K).
2. Left column, "Facts" (about 320px): fields grouped into named sections (About, Contact, Commercial, System). Each row is label (subtle text, 12px) above value, or label left and value right at compact density. Empty fields show a hover-revealed "Add …" prompt. System fields (id, position, deleted at) are never shown; created by and updated by are humanised ("Created by Musa Bello via import · 3 Nov"). Relations appear as record chips, editable through the relation picker. The section order is admin-configurable.
3. Centre column, "Activity": the hero zone.
   - At the top, a composer with tabs: Note, WhatsApp, Email, SMS, Log call, Task. It is one input area that changes mode, with channel-appropriate controls (templates for WhatsApp, a subject for email).
   - Below it, the timeline: a vertical hairline with entries grouped by day (sticky day labels). Entries: messages (rendered as compact conversation excerpts, not big bubbles), calls (duration, disposition, a play control for the recording), emails (subject plus first line), field changes (a quiet single line: "Stage changed Proposal → Negotiation by Tunde"), tasks, notes, workflow runs, e-signature events.
   - A filter line above the timeline: All · Conversations · Calls · Notes · Changes.
4. Right column, "Context" (about 300px): related records as compact ruled lists with counts and "+ Add" (Contacts at this account, Open tickets, Quotes, Invoices), plus Kasuwa-specific context blocks: consent and DND per channel, lead score with its top 3 reasons, SLA status for tickets, territory, and the programme for BPO records. Each block can be collapsed. Admins can configure the order and visibility.

Objects with heavy domain content keep dedicated tabs, placed as underline tabs under the header band: Quote (line items), Invoice (lines and payments), Ticket (conversation thread), Journey (canvas). The default tab is always "Overview" (the three-zone layout).

SIDE PANEL (preview from tables, Kanban, inbox)
- 560px, attached to the right edge, overlaying the content with a hairline edge and shadow level 2.
- A compact header: avatar, display title (20px), the key facts line, actions, "Open full page" (⤢) and close.
- Below it, one scrolling column: Facts (top fields only, with "Show all fields"), then the composer, then the timeline.
- J and K move to the next or previous record in the underlying list without closing the panel, and the selvedge follows in the table behind it.
- The panel can be pinned to dock it beside the table and narrow the table.

STATES
Loading (skeleton mirroring the layout), a deleted record (a crimson banner with Restore), read-only fields (lock glyph on hover with the reason), field-level restrictions (value masked "••••" with "Restricted"), and a merge preview.

DELIVERABLES
- The full page for a Contact (Ọláyínká Adébáyọ̀ at Adebayo & Sons, a WhatsApp-heavy timeline).
- The full page for an Opportunity (blueprint stages, quote related).
- The full page for a Ticket (SLA timer, conversation thread tab).
- The side panel over the Opportunities table, docked and overlay.
- The composer in WhatsApp-template mode and Log-call mode.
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
     - right-aligned, the time waiting as a live, tabular timer that turns amber at the SLA warning threshold and crimson at breach
     - an unread dot
   - The active conversation has the selvedge.
   - Waiting-time sorting by default.
2. Conversation pane (fluid):
   - A header: contact chip, channel and number (+234 803 555 0142), the WhatsApp 24-hour service window as a small countdown ("Window closes in 6h 12m": after it, only templates can be sent), assign, snooze, resolve.
   - The thread: message blocks aligned left (customer) and right (agent). They are not bubbles but blocks with a hairline left rule: customer with a neutral rule, agent with the emerald selvedge. Bot messages are marked in cobalt. Internal notes sit on an amber tint, labelled "Internal". Attachments are shown as compact file rows with lazy previews (bandwidth!).
   - The composer: a channel switcher, a template picker (WhatsApp templates with variable slots), canned responses on "/", AI-suggested replies above the composer (cobalt, 2–3 options, Tab to accept), an emoji picker, attachments. ⌘↵ sends.
3. Context pane (about 320px):
   - the customer 360: key facts, open tickets and deals, last 3 interactions across channels, consent and DND status per channel
   - the knowledge base search, with suggested articles
   - for BPO, the programme's script for this contact reason

CALL MODE (the same screen, switched by an incoming or outgoing call)
- The conversation pane becomes the call workspace. A call header band shows the contact, the number, a large tabular call timer, and the mute, hold, transfer, record and end controls (end in crimson).
- Below it: the call script as a guided, step-by-step panel (the current step highlighted with the selvedge, branching answers as large keyboard-selectable options).
- Beneath that: live notes.
- After hang-up, a wrap-up state: the disposition picker (required, keyboard-searchable), a notes summary (AI-drafted in cobalt, editable), a follow-up task, and a wrap-up timer counting against the target. "Done (D)" returns the agent to Available.

AGENT STATE
The state lives in the top bar (from Prompt 3). Show how it reacts: incoming contact toast (with accept/decline shortcuts), state auto-change to "On call", and the wrap-up countdown.

LOW-BANDWIDTH AND FAILURE
- Messages that are sending (clock glyph), sent (single tick), delivered (double tick) and failed (crimson, with "Retry").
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
- A slim "queue health" line above the table: per queue, waiting, at risk and breached as tabular numbers with amber and crimson only when nonzero.
2. TICKET RECORD
- The Prompt 7 layout with the conversation thread as the default tab.
- Under the title, an SLA band: first-response and resolution targets as two ruled progress lines with time left, paused state ("Paused: awaiting customer"), and business-hours context ("Counts Mon–Fri 08:00–17:00 WAT").
- Macros in the composer ("/" menu), merge tickets, and linked tickets.
3. KNOWLEDGE BASE
- An editorial article list: title, collection, views, helpfulness score, last updated.
- An article editor with the display title, a clean writing canvas (content max 720px), a right rail for status (draft, review, published), audience (internal, portal), language versions (en, fr, pcm) and related tickets.
- The article reader matches the portal styling.
4. SURVEYS (CSAT/NPS)
- Results as a distribution chart (NPS: a diverging crimson–neutral–emerald bar, with detractors, passives and promoters) and verbatim responses in a ruled list with sentiment marks.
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
3. QUOTE PDF and E-SIGN PAGE: a premium, restrained document template (tenant logo, bold sans headings in the tenant's colour, clean tables). Show the signer's view on mobile.
4. INVOICES
- An index with status tags (Draft, Sent, Part-paid, Paid, Overdue: crimson), amount, balance, due date.
- An invoice record with a payments table.
- A "Payment link" action that generates a Paystack link and shares it on WhatsApp.
- An e-invoicing compliance status line (submitted, validated, IRN shown in mono).
5. PAYMENTS: a reconciliation-style table of incoming payments matched to invoices, with unmatched items flagged in amber.
6. CATALOGUE: products with variants, price books per currency, stock indication, and bundles.
7. FORECAST (Aisha):
- A forecast grid by rep and month: commit, best case, pipeline and closed, with target, editable overrides marked by a small amber corner, and a roll-up row.
- Beside it, one chart: a cumulative closed-versus-target line with the forecast range as a shaded band (green ramp).
- A coaching column with deal-risk notes.
8. TERRITORIES: a hierarchical list (region › state › LGA) with assigned reps and account counts. Map optional, as a light, softly tinted map with an emerald ramp.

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
- Live journey mode shows counts on each step and connector. The selected node has the selvedge.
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
- A header holds the name, status (draft, active, paused), a "Test run" button and Publish (emerald).
- Version history sits in a menu.
2. WORKFLOW RUNS: a ruled table of runs (status, trigger record chip, duration, started). A run detail view shows the flow with each step's status and its input and output (formatted key–values, with raw JSON behind a "View raw" toggle in mono).
3. APPROVALS: approval requests live in My work. An approval row shows the requester, the record, the reason ("Discount 22% exceeds 15% limit") and Approve or Reject with a comment. The approval process editor is a ruled step list.
4. BLUEPRINTS: a stage-transition designer: stages as columns, allowed transitions as connectors, and per transition the required fields, checklist and approver. It shows how the record page's stage line enforces it.
5. AI ASSISTANT
- A right-hand panel (420px) available everywhere, in the cobalt voice (cobalt marks, not cobalt backgrounds).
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
- Widget types: number (display 44px hero number with a delta and sparkline), bar, line, stacked bar, funnel, table, pivot, map, record list.
- Edit mode shows resize handles and a widget library side panel.
- Filters live in the dashboard's filter sentence at the top.
2. REPORT BUILDER: the object and fields on the left, the filter sentence at the top, the result table in the centre, and the chart toggle. It supports grouping rows and columns into a pivot (summary report) and joined reports across objects.
3. WALLBOARDS (Musa, wall TVs)
- A dedicated TV mode at 1920×1080 and 3840×2160, dark theme, no chrome.
- Massive display numbers for service level, waiting, longest wait and agents available.
- Per-queue rows with live sparklines.
- Agents by state as a dense grid of name plus status dot plus time in state.
- Threshold states change the number colour (amber, crimson), with no flashing except a single slow pulse on a fresh breach.
- Legible from 5 metres.
4. LEADERBOARD and GAMIFICATION (TV and desktop)
- A ranked ruled table with movement arrows, points and the metric.
- Restrained celebration: a fresh #1 gets a brief green selvedge sweep. No confetti, trophies or cartoon badges.
5. QA
- Evaluation view: the recording or transcript on the left with a waveform and a time-linked transcript; the scorecard on the right as sections and questions with scoring controls, a running score, auto-fail rules and coaching notes.
- Calibration: several evaluators' scores side by side, with variance highlighted.
- Disputes: a two-party thread.
- Sampling rules: a rule editor.
- The BPO client sees a read-only portal version.

DELIVERABLES
A sales dashboard (view and edit), the report builder (pivot), a wallboard in TV mode (light is not needed), the leaderboard TV, a QA evaluation, a calibration comparison, plus one dashboard in dark.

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
- A breadcrumb, then a bold display page title, then a one-line description.
- Content in a 720px column for forms. Data-heavy pages (members, audit, data model) use the full width.
- Sections are separated by hairlines, each with a sans 16/600 heading and a short description on the left (a 1/3 column) and controls on the right (2/3): the classic, calm settings layout.
- A sticky save bar appears from the bottom when a form is dirty: "Unsaved changes · Discard · Save (emerald)".
- Danger zone at the bottom: a crimson selvedge plus a hairline-ruled section, with type-to-confirm dialogs.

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
- A split layout on desktop. The left 5/12 holds the form on the surface. The right 7/12 is a bold, solid deep-emerald brand panel: the Kasuwa wordmark, a single bold statement in large display type with one phrase in saffron ("Every customer, every channel, one ledger."), and one monoline illustration. There are no screenshots or fake testimonials.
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
2. TODAY: the Prompt 5 briefing as a single column, with the headline at 24px display and "Needs you" rows swipeable (right to complete, left to snooze).
3. RECORD: the single-column record with a sticky bottom action bar (Call, WhatsApp, Log, More). The facts are collapsible, then the timeline.
4. QUICK CAPTURE: a floating "+" offers New lead, New contact (from phone contacts), Log visit (with location check-in), Photo of business card (scanned into fields), Voice note to task.
5. QUOTES ON THE GO: pick a template, add products by search, totals in Naira, send via WhatsApp: in under 60 seconds.
6. OFFLINE
- A persistent, quiet status line when offline ("Offline · 3 changes waiting to sync").
- Records created or edited offline carry a small sync glyph.
- Conflict resolution screen: two versions side by side, field by field, choose per field.
- A sync-complete toast.
7. MAP: nearby accounts on a light, softly tinted map with emerald pins, a list toggle and a route for today's visits.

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
2. Empty: first-use (full-colour illustration plus a display line plus 1–2 actions), no results (no illustration, a clear-filters action), inbox zero (a quiet satisfaction moment: the "inbox zero" illustration plus "All caught up").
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
- colour roles (is brand and hub colour clearly present on every screen? emerald for primary actions? amber only for warnings? has any cream background, navy primary or serif crept back in?)
- the selvedge used consistently for "where you are"
- the display face only at 20px and above, and no serif anywhere
- tabular, right-aligned numbers everywhere
- radius discipline (0/4/8, no pills)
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
