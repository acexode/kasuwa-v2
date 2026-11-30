"""Generates src/styles/tokens.css and theme.css from the Relay-family spec (docs/design/relay-kasuwa-tokens.json).
Edit palettes here, then run from packages/ui: python scripts/gen-tokens.py
Never hand-edit the generated CSS. Legacy semantic names (--k-bg, --k-fg, ...) are aliases onto the Relay tokens."""
import json
import os
import re

NL = chr(10)
Q = chr(34)

# Relay raw colour tokens: name -> (light, dark). JSON gaps ("-") are filled and flagged in comments.
RAW = {
    # surfaces and rail (rail is obsidian in both themes)
    "rail": ("#0B0F17", "#0B0F17"),
    "rail-border": ("#161C27", "#161C27"),
    "rail-text": ("#A7B0C0", "#A7B0C0"),
    "rail-text-strong": ("#E8EBF0", "#E8EBF0"),
    "rail-label": ("#7D8699", "#7D8699"),
    "rail-active-bg": ("#161D29", "#161D29"),
    "rail-active-ring": ("#222B3A", "#222B3A"),
    "rail-card": ("#121823", "#121823"),
    "rail-card-ring": ("#1E2633", "#1E2633"),
    "rail-disc": ("#1F2937", "#1F2937"),  # initials disc on the obsidian podium card (call centre leaderboard)
    # undo/confirmation toast: obsidian bar, pale text, jade action link (patterns 05, same in both themes)
    "toast-bg": ("#0B0F17", "#0B0F17"),
    "toast-fg": ("#E8EBF0", "#E8EBF0"),
    "toast-action": ("#5FD3C2", "#5FD3C2"),
    "rail-kbd-fg": ("#8E98AB", "#8E98AB"),
    "rail-kbd-ring": ("#2A3342", "#2A3342"),
    "rail-scope-bg": ("#0F2A2A", "#0F2A2A"),
    "rail-attention-bg": ("#2A2416", "#2A2416"),
    "rail-attention-fg": ("#E0B45C", "#E0B45C"),
    "canvas": ("#F4F5F7", "#0A0E15"),
    "surface": ("#FFFFFF", "#121823"),
    "surface-sunken": ("#F7F8FA", "#141B26"),
    "field": ("#F4F5F7", "#171F2B"),
    "ring": ("#E6E8EC", "#232C3A"),
    "ring-control": ("#E1E4E9", "#2A3342"),
    "divider": ("#EEF0F3", "#1D2532"),
    "seg-track": ("#EBEDF1", "#0B0F17"),
    # text
    "ink": ("#0B1220", "#E8EBF0"),
    "slate": ("#5D6679", "#8E98AB"),
    "slate-strong": ("#4A5468", "#B4BCCB"),
    "text-disabled": ("#8D95A5", "#6B7385"),
    # jade and champagne
    "jade": ("#0F766E", "#0F766E"),
    "jade-deep": ("#0B5A54", "#0B5A54"),
    "jade-text": ("#0B5A54", "#5FD3C2"),
    "jade-link": ("#0F766E", "#5FD3C2"),  # inline links on cards: jade on light, jade text on dark (Home and record-page designs)
    "jade-glow": ("#2DD4BF", "#2DD4BF"),  # JSON has no light value; the rail is dark in the light theme too, so reuse the dark one
    "jade-tint": ("#E7F3F1", "#0F2A2A"),
    "live": ("#14B8A6", "#14B8A6"),
    "champagne": ("#C9962F", "#E0B45C"),
    "champagne-text": ("#8A6420", "#E0B45C"),
    "champagne-tint": ("#FBF4E6", "#2A2416"),
    "focus": ("#0F766E", "#14B8A6"),
    # status chips: dot colour, tint, text
    "status-oncall": ("#0F766E", "#2DD4BF"),
    "status-oncall-tint": ("#E7F3F1", "#0F2A2A"),
    "status-oncall-text": ("#0B5A54", "#5FD3C2"),
    "status-available": ("#4F5BD5", "#8B94F0"),
    "status-available-tint": ("#EEF0FD", "#1B1F3A"),
    "status-available-text": ("#3B45B0", "#B9BEF7"),
    "status-wrap": ("#C9962F", "#E0B45C"),
    "status-wrap-tint": ("#FBF4E6", "#2A2416"),
    "status-wrap-text": ("#8A6420", "#E0B45C"),
    # JSON has no dark offline values; derived from the slate scale
    "status-offline": ("#C2C8D2", "#6B7385"),
    "status-offline-tint": ("#F1F2F5", "#1D2532"),
    "status-offline-text": ("#4A5468", "#B4BCCB"),
    "status-offline-dot": ("#A5ADBA", "#6B7385"),
    "status-critical": ("#D93B3F", "#F2878A"),
    "status-critical-tint": ("#FDECEC", "#3A1A1C"),
    "status-critical-text": ("#A3262A", "#F2878A"),
    # charts (analytics-qa "Chart colour tokens": each dark value is tuned for the dark sheet)
    "chart-1": ("#0D9488", "#0FA192"),
    "chart-2": ("#4F5BD5", "#8B94F0"),
    "chart-3": ("#B4583A", "#D9785A"),
    "chart-4": ("#3E8FC2", "#4A98CF"),
    "chart-5": ("#8E4E8A", "#C86A9E"),
    "chart-6": ("#6E8B1F", "#86A23A"),
    "chart-other": ("#8A93A3", "#6B7486"),
    "chart-good": ("#0D9488", "#0FA192"),
    "chart-warn": ("#A8761E", "#B8902A"),
    "chart-crit": ("#B42318", "#E8607C"),
    "chart-grid": ("#EEF0F3", "#1D2532"),
    "chart-axis": ("#6B7486", "#8E98AB"),
    "chart-ref": ("#5B6476", "#A7B0C0"),
    "chart-label": ("#0B1220", "#E8EBF0"),
    "chart-ring": ("#FFFFFF", "#121823"),
    # money
    "money-pos": ("#0B5A54", "#5FD3C2"),
    "money-neg": ("#A3262A", "#F2878A"),
    "money-neutral": ("#0B1220", "#E8EBF0"),
    # active marker
    "marker-edge": ("#0F766E", "#2DD4BF"),
    "marker-fill": ("#E7F3F1", "#0F2A2A"),
    # WhatsApp message preview (marketing composer and journey step): chat wallpaper and the button link colour
    "wa-wallpaper": ("#EFEAE2", "#1A2230"),
    "wa-link": ("#027EB5", "#5BB8E0"),
    # Channel marks (settings, channels): each channel's own brand colour, the same in both themes
    "ch-whatsapp": ("#1DA851", "#1DA851"),
    "ch-sms": ("#3E6FB0", "#3E6FB0"),
    "ch-voice": ("#7A3E1D", "#7A3E1D"),
    "ch-facebook": ("#1877F2", "#1877F2"),
    "ch-instagram": ("#C13584", "#C13584"),
    "ch-ussd": ("#5B6472", "#5B6472"),
    # AI provider marks (settings, AI): each provider's own colour, plus the dark initial disc of a connected MCP server
    "ai-anthropic": ("#C96442", "#C96442"),
    "ai-openai": ("#10A37F", "#10A37F"),
    "ai-google": ("#4285F4", "#4285F4"),
    "ai-server-disc": ("#111111", "#2A3342"),
    # skeleton shimmer
    "skeleton-from": ("#EEF0F3", "#1D2532"),
    "skeleton-to": ("#F7F8FA", "#232C3A"),
}

# Ramps from the chart token page. Dark values are their own set, not the light ones brightened.
SEQ = [("#86C2B9", "#1F7067"), ("#4FA89D", "#1E8C7F"), ("#2A8C80", "#2BAE9F"), ("#0F766E", "#5CCDBE"), ("#0B5A54", "#9BE5DA")]
DIV = [("#B4433A", "#F08A80"), ("#D4685C", "#C8655B"), ("#E89A90", "#9A4F48"), ("#B9BFC8", "#3E4757"), ("#7CC2B8", "#217A6F"), ("#2A8C80", "#21A090"), ("#0F766E", "#3CCFBC")]
for i, v in enumerate(SEQ, 1):
    RAW["seq-%d" % i] = v
RAW["seq-empty"] = ("#EEF0F3", "#1D2532")
for i, v in enumerate(DIV, 1):
    RAW["div-%d" % i] = v

# Muted tags: (light bg, light fg, dark bg, dark fg)
TAGS = {
    "stone": ("#EBEDF2", "#414752", "#26282C", "#C5CAD3"),
    "sky": ("#E6F0F7", "#2F5065", "#202B32", "#B7D1E1"),
    "denim": ("#E7EBF6", "#343E60", "#212530", "#BBC3DD"),
    "iris": ("#ECE8F5", "#42365E", "#262230", "#C6BCDC"),
    "plum": ("#F4E9F2", "#5B3954", "#2F232C", "#D9BFD4"),
    "rose": ("#F7E6E9", "#633039", "#312023", "#E0B8BF"),
    "clay": ("#F7EBE5", "#673E2D", "#33251F", "#E3C3B5"),
    "moss": ("#F1F6E7", "#536034", "#2C3021", "#D3DDBB"),
}
for n, (lb, lf, db, df) in TAGS.items():
    RAW["tag-%s-bg" % n] = (lb, db)
    RAW["tag-%s-fg" % n] = (lf, df)
# Tag dots (stage chips on the pipeline board): light value from the sales design; dark reuses the tag text colour
for n, lv in {"stone": "#6B758A", "sky": "#4986AB", "iris": "#6C569F", "clay": "#AE6646", "moss": "#8AA253"}.items():
    RAW["tag-%s-dot" % n] = (lv, TAGS[n][3])
# Funnel rules under pipeline stage headers, light to deep jade (sales design); dark steps brighten as depth grows
for i, (lv, dv) in enumerate([("#C3E3DE", "#1F5B55"), ("#8FCBC2", "#1E7A70"), ("#4FA89D", "#2A9C8E"), ("#0F766E", "#2DD4BF")], 1):
    RAW["funnel-%d" % i] = (lv, dv)
# jade and champagne tints join the tag family
RAW["tag-jade-bg"] = RAW["jade-tint"]
RAW["tag-jade-fg"] = RAW["jade-text"]
RAW["tag-champagne-bg"] = RAW["champagne-tint"]
RAW["tag-champagne-fg"] = RAW["champagne-text"]

# Legacy select-field colour names (stored in tenant data) -> Relay tag
LEGACY_TAGS = {
    "gray": "stone", "green": "moss", "amber": "champagne", "red": "rose", "blue": "sky",
    "purple": "iris", "pink": "plum", "teal": "jade", "orange": "clay", "brown": "clay",
}


def raw_block(idx):
    return "".join("  --k-%s: %s;" % (n, v[idx]) + NL for n, v in RAW.items())


def semantic(theme):
    """Legacy names as aliases. Emitted inside each theme block so a nested [data-theme] island resolves its own values."""
    dark = theme == "dark"
    rows = [
        ("bg", "var(--k-canvas)"), ("bg-subtle", "var(--k-surface-sunken)"),
        ("surface-hover", "var(--k-surface-sunken)"), ("surface-active", "var(--k-field)"),
        ("overlay", "rgb(0 0 0 / 0.6)" if dark else "rgb(11 15 23 / 0.42)"),
        ("border", "var(--k-ring)"), ("border-strong", "var(--k-ring-control)"),
        ("fg", "var(--k-ink)"), ("fg-muted", "var(--k-slate)"), ("fg-subtle", "var(--k-text-disabled)"),
        ("fg-on-primary", "#ffffff"),
        ("primary", "var(--k-jade)"), ("primary-hover", "var(--k-jade-deep)"), ("primary-subtle", "var(--k-jade-tint)"), ("primary-fg", "var(--k-jade-text)"),
        ("accent", "var(--k-champagne)"),
        ("accent-hover", "color-mix(in oklab, var(--k-champagne) 85%, " + ("white" if dark else "black") + ")"),
        ("accent-subtle", "var(--k-champagne-tint)"), ("accent-fg", "var(--k-champagne-text)"), ("fg-on-accent", "var(--k-rail)"),
        ("danger", "var(--k-status-critical)"), ("danger-subtle", "var(--k-status-critical-tint)"),
        ("warning", "var(--k-champagne)"), ("warning-subtle", "var(--k-champagne-tint)"),
        # plain jade is only ~3:1 on the dark surface, so dark success uses the text jade
        ("success", "var(--k-jade-text)" if dark else "var(--k-jade)"), ("success-subtle", "var(--k-jade-tint)"),
        ("info", "var(--k-status-available)"), ("info-subtle", "var(--k-status-available-tint)"),
        ("shadow-color", "0 0 0" if dark else "11 15 23"),
        ("shadow-overlay", "0 0 0 1px var(--k-ring), 0 12px 32px rgb(var(--k-shadow-color) / " + ("0.4" if dark else "0.1") + ")"),
    ]
    for old, new in LEGACY_TAGS.items():
        rows.append(("tag-%s-bg" % old, "var(--k-tag-%s-bg)" % new))
        rows.append(("tag-%s-fg" % old, "var(--k-tag-%s-fg)" % new))
    return "".join("  --k-%s: %s;" % (n, v) + NL for n, v in rows)


def theme_body(theme, indent):
    idx = 1 if theme == "dark" else 0
    body = raw_block(idx) + semantic(theme)
    return "".join((indent + l if l else l) + NL for l in body.split(NL)[:-1])


base = """/* GENERATED by scripts/gen-tokens.py from docs/design/relay-kasuwa-tokens.json. Relay-family "Obsidian & Jade" tokens: every colour in the app comes from here.
   Theme selection: data-theme="light|dark" on <html> overrides; otherwise prefers-color-scheme.
   Density: data-density="compact|default|comfortable" on <html>. Legacy names (--k-bg, --k-fg, ...) alias the Relay tokens. */
:root {
  color-scheme: light;
  --k-font-sans: var(--k-font-sans-loaded, Inter), ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  --k-font-mono: var(--k-font-mono-loaded, "Noto Sans Mono"), ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  --k-text-xs: 11px; --k-text-sm: 12px; --k-text-base: 14px; --k-text-md: 14px; --k-text-lg: 16px; --k-text-xl: 20px; --k-text-2xl: 24px;
  --k-type-title-size: 32px; --k-type-title-weight: 600; --k-type-title-tracking: -0.025em;
  --k-type-kpi-size: 34px; --k-type-kpi-weight: 600; --k-type-kpi-tracking: -0.03em; --k-type-kpi-features: "tnum";
  --k-type-card-size: 16px; --k-type-card-weight: 600; --k-type-card-tracking: -0.01em;
  --k-type-body-size: 14px; --k-type-body-weight: 400; --k-type-body-leading: 1.5;
  --k-type-meta-size: 13px; --k-type-meta-weight: 400;
  --k-type-eyebrow-size: 12px; --k-type-eyebrow-weight: 500; --k-type-eyebrow-tracking: 0.06em; --k-type-eyebrow-transform: uppercase;
  --k-type-th-size: 12px; --k-type-th-weight: 500; --k-type-th-tracking: 0.06em; --k-type-th-transform: uppercase;
  --k-type-record-size: 24px; --k-type-record-weight: 600; --k-type-record-tracking: -0.02em;
  --k-type-mono-size-sm: 12px; --k-type-mono-size: 13px; --k-type-mono-size-lg: 14px; --k-type-mono-weight: 400; --k-type-mono-weight-strong: 500;
  --k-space: 4px;
  --k-space-1: 4px; --k-space-2: 8px; --k-space-3: 12px; --k-space-4: 16px; --k-space-5: 20px; --k-space-6: 24px; --k-space-7: 32px; --k-space-8: 48px;
  --k-radius-card: 16px; --k-radius-control: 12px; --k-radius-nav: 10px; --k-radius-seg: 9px; --k-radius-pill: 999px;
  --k-radius-tag: 3px; --k-radius-menu: 8px; --k-radius-chip: 6px;
  --k-radius-sm: var(--k-radius-chip); --k-radius: var(--k-radius-nav); --k-radius-lg: var(--k-radius-card); --k-radius-full: var(--k-radius-pill);
  --k-shadow-card: 0 0 0 1px var(--k-ring);
  --k-shadow-hero: none;
  --k-shadow-primary: inset 0 1px 0 rgb(255 255 255 / 0.18), 0 4px 12px rgb(15 118 110 / 0.22);
  --k-shadow-sm: var(--k-shadow-card); --k-shadow-md: var(--k-shadow-overlay); --k-shadow-lg: var(--k-shadow-overlay);
  --k-control-h: 44px; --k-control-h-sm: 34px; --k-touch-min: 40px; --k-panel-w: 480px; --k-panel-w-wide: 640px;
  --k-dur-micro: 120ms; --k-dur-component: 180ms; --k-dur-page: 240ms;
  --k-ease-enter: cubic-bezier(0.2, 0, 0, 1); --k-ease-exit: cubic-bezier(0.4, 0, 1, 1);
  --k-dur-micro-exit: 96ms; --k-dur-component-exit: 144ms; --k-dur-page-exit: 192ms;
  --k-dur-live-fade: 600ms; --k-live-hold: 2s; --k-skeleton-delay: 300ms; --k-save-tick-hold: 1s;
  --k-dur-halo: 2s; --k-dur-dots: 1.2s; --k-dur-caret: 1s; --k-dur-spin: 0.8s;
  --k-rise: 8px; --k-rise-small: 4px; --k-panel-shift: 16px; --k-dialog-scale: 0.98;
  --k-marker-motion: var(--k-dur-component) var(--k-ease-enter); --k-marker-width: 2px;
  --k-z-sticky: 10; --k-z-sidebar: 20; --k-z-overlay: 50; --k-z-dialog: 60; --k-z-popover: 70; --k-z-toast: 90; --k-z-tooltip: 100;
  --k-skeleton: linear-gradient(90deg, var(--k-skeleton-from), var(--k-skeleton-to), var(--k-skeleton-from)); --k-skeleton-duration: 1.4s;
  --k-row-height: var(--k-row-h);
"""

density = """
/* Density: type never shrinks, only row height, padding and chip sizes. Default is the 40px row. */
:root, [data-density="default"] { --k-row-h: 40px; --k-cell-px: 12px; --k-chip-h: 24px; --k-avatar: 24px; --k-card-pad: 20px; --k-ctl-h: 40px; --k-ctl-h-sm: 32px; --k-ctl-px: 14px; --k-ctl-r: 10px; }
[data-density="compact"] { --k-row-h: 32px; --k-cell-px: 10px; --k-chip-h: 20px; --k-avatar: 20px; --k-card-pad: 16px; --k-ctl-h: 32px; --k-ctl-h-sm: 28px; --k-ctl-px: 12px; --k-ctl-r: 8px; }
[data-density="comfortable"] { --k-row-h: 48px; --k-cell-px: 16px; --k-chip-h: 26px; --k-avatar: 32px; --k-card-pad: 24px; --k-ctl-h: 44px; --k-ctl-h-sm: 36px; --k-ctl-px: 16px; --k-ctl-r: 12px; }
"""

rail = """
/* Obsidian rail, by token override. Same in both themes. The sidebar's root element carries the class. */
.k-rail-scope {
  color-scheme: dark;
  --k-bg: var(--k-rail); --k-bg-subtle: var(--k-rail); --k-surface: var(--k-rail);
  --k-surface-hover: var(--k-rail-active-bg); --k-surface-active: var(--k-rail-active-bg);
  --k-border: var(--k-rail-border); --k-border-strong: var(--k-rail-active-ring);
  --k-fg: #ffffff; --k-fg-muted: var(--k-rail-text); --k-fg-subtle: var(--k-rail-label);
  --k-primary-subtle: var(--k-rail-active-bg); --k-primary-fg: #ffffff;
  --k-focus: var(--k-jade-glow);
  background: var(--k-rail); color: var(--k-rail-text);
}
.k-rail-scope svg { color: var(--k-rail-text); }
.k-rail-scope [aria-current="page"] { box-shadow: inset 0 0 0 1px var(--k-rail-active-ring); }
.k-rail-scope [aria-current="page"] svg { color: var(--k-jade-glow); }
/* Rail scrolling: no track, a thin thumb that appears only while the pointer is over the rail. */
.k-rail-scope * { scrollbar-width: thin; scrollbar-color: transparent transparent; }
.k-rail-scope:hover * { scrollbar-color: var(--k-rail-active-ring) transparent; }
.k-rail-scope ::-webkit-scrollbar { width: 6px; height: 6px; }
.k-rail-scope ::-webkit-scrollbar-track, .k-rail-scope ::-webkit-scrollbar-button { display: none; background: transparent; }
.k-rail-scope ::-webkit-scrollbar-thumb { background: transparent; border-radius: 3px; }
.k-rail-scope:hover ::-webkit-scrollbar-thumb { background: var(--k-rail-active-ring); }
.k-scroll-thin { scrollbar-width: thin; scrollbar-color: var(--k-ring-control) transparent; }
.k-scroll-thin::-webkit-scrollbar { width: 8px; height: 8px; }
.k-scroll-thin::-webkit-scrollbar-track, .k-scroll-thin::-webkit-scrollbar-button, .k-scroll-thin::-webkit-scrollbar-corner { display: none; background: transparent; }
.k-scroll-thin::-webkit-scrollbar-thumb { background: var(--k-ring-control); border-radius: 4px; border: 2px solid transparent; background-clip: padding-box; }
.k-scroll-thin:hover::-webkit-scrollbar-thumb { background-color: var(--k-slate); }
"""
# Same scope, but only below md: the mobile top bar is dark where the desktop one is not.
rail += "@media (max-width: 767.98px) {" + NL + rail.split("/* Rail scrolling")[0].split("*/", 1)[1].replace(".k-rail-scope", ".k-rail-scope-sm") + "}" + NL

sel_auto = ":root:not([data-theme=" + Q + "light" + Q + "])"
sel_dark = ":root[data-theme=" + Q + "dark" + Q + "], [data-theme=" + Q + "dark" + Q + "]"
out = (
    base + theme_body("light", "") + "}" + NL + NL
    + "[data-theme=" + Q + "light" + Q + "] {" + NL + "  color-scheme: light;" + NL + theme_body("light", "") + "}" + NL + NL
    + "@media (prefers-color-scheme: dark) {" + NL + "  " + sel_auto + " {" + NL + "    color-scheme: dark;" + NL + theme_body("dark", "  ") + "  }" + NL + "}" + NL + NL
    + sel_dark + " {" + NL + "  color-scheme: dark;" + NL + theme_body("dark", "") + "}" + NL
    + density + rail
)
os.makedirs("src/styles", exist_ok=True)
open("src/styles/tokens.css", "w", newline="\n").write(out)

# Coverage check: every JSON token must exist in the output.
spec = json.load(open("../../docs/design/relay-kasuwa-tokens.json", encoding="utf-8"))
missing = []
for g in spec["groups"]:
    for t in g["tokens"]:
        name = t["token"]
        first = name.split()[0]
        m = re.match(r"^(--k-[a-z]+)-1$", first)
        if first == "--k-rail-active":
            continue  # behaviour (filled row), implemented by the rail scope
        if "…" in name and m:
            cands = ["%s-%d" % (m.group(1), i) for i in range(1, 9 if "space" in name else 8)]
        elif first.startswith("--k-type-"):
            cands = [first + "-size"]
        elif first.startswith("--k-tag-"):
            cands = [first + "-bg", first + "-fg"]
        else:
            cands = [first]
        for c in cands:
            if c + ":" not in out:
                missing.append(c)
if missing:
    raise SystemExit("tokens missing from output: " + ", ".join(missing))

names = ["overlay", "bg", "bg-subtle", "surface", "surface-hover", "surface-active", "border", "border-strong", "fg", "fg-muted", "fg-subtle", "fg-on-primary", "primary", "primary-hover", "primary-subtle", "primary-fg", "accent", "accent-hover", "accent-subtle", "accent-fg", "fg-on-accent", "danger", "danger-subtle", "warning", "warning-subtle", "success", "success-subtle", "info", "info-subtle", "focus"]
relay_names = [n for n in RAW if not n.startswith(("tag-", "seq-", "div-", "chart-", "skeleton-", "marker-"))]
th = "/* GENERATED by scripts/gen-tokens.py. Tailwind 4 preset: maps Kasuwa tokens to utilities (bg-surface, text-fg-muted, border-border, bg-tag-moss, bg-canvas, text-ink, rounded-card...). */\n@theme inline {\n  --color-*: initial;\n  --color-transparent: transparent;\n  --color-current: currentColor;\n  --color-white: #ffffff; /* knobs and text on jade or obsidian, same in both themes */\n"
for n in names + relay_names:
    th += "  --color-%s: var(--k-%s);\n" % (n, n)
for i in range(1, 8):
    if i <= 6:
        th += "  --color-chart-%d: var(--k-chart-%d);\n" % (i, i)
    if i <= 5:
        th += "  --color-seq-%d: var(--k-seq-%d);\n" % (i, i)
    th += "  --color-div-%d: var(--k-div-%d);\n" % (i, i)
for n in ("other", "good", "warn", "crit", "grid", "axis", "ref", "label", "ring"):
    th += "  --color-chart-%s: var(--k-chart-%s);\n" % (n, n)
th += "  --color-seq-empty: var(--k-seq-empty);\n"
th += "  --color-marker-edge: var(--k-marker-edge);\n  --color-marker-fill: var(--k-marker-fill);\n"
for n in ("stone", "sky", "iris", "clay", "moss"):
    th += ("  --color-tag-%s-dot: var(--k-tag-%s-dot);" + NL) % (n, n)
for i in range(1, 5):
    th += ("  --color-funnel-%d: var(--k-funnel-%d);" + NL) % (i, i)
for c in list(TAGS) + ["jade", "champagne"] + list(LEGACY_TAGS):
    th += "  --color-tag-%s: var(--k-tag-%s-bg);\n  --color-tag-%s-fg: var(--k-tag-%s-fg);\n" % (c, c, c, c)
th += """  --font-sans: var(--k-font-sans);
  --font-mono: var(--k-font-mono);
  --text-xs: var(--k-text-xs); --text-sm: var(--k-text-sm); --text-base: var(--k-text-base); --text-md: var(--k-text-md);
  --text-lg: var(--k-text-lg); --text-xl: var(--k-text-xl); --text-2xl: var(--k-text-2xl);
  --spacing: var(--k-space);
  --radius-sm: var(--k-radius-sm); --radius: var(--k-radius); --radius-lg: var(--k-radius-lg); --radius-full: var(--k-radius-full);
  --radius-card: var(--k-radius-card); --radius-control: var(--k-radius-control); --radius-nav: var(--k-radius-nav); --radius-seg: var(--k-radius-seg);
  --radius-pill: var(--k-radius-pill); --radius-tag: var(--k-radius-tag); --radius-menu: var(--k-radius-menu); --radius-chip: var(--k-radius-chip);
  --shadow-sm: var(--k-shadow-sm); --shadow-md: var(--k-shadow-md); --shadow-lg: var(--k-shadow-lg);
  --shadow-card: var(--k-shadow-card); --shadow-overlay: var(--k-shadow-overlay); --shadow-primary: var(--k-shadow-primary);
  --ease-enter: var(--k-ease-enter); --ease-exit: var(--k-ease-exit);
  --z-index-sticky: var(--k-z-sticky); --z-index-sidebar: var(--k-z-sidebar); --z-index-overlay: var(--k-z-overlay);
  --z-index-dialog: var(--k-z-dialog); --z-index-popover: var(--k-z-popover); --z-index-toast: var(--k-z-toast); --z-index-tooltip: var(--k-z-tooltip);
}

@layer base {
  html { font-family: var(--k-font-sans); font-size: var(--k-type-body-size); line-height: var(--k-type-body-leading); }
  body { background: var(--k-bg); color: var(--k-fg); -webkit-font-smoothing: antialiased; }
  code, kbd, samp, pre { font-family: var(--k-font-mono); }
  :focus-visible { outline: 2px solid var(--k-focus); outline-offset: 2px; }
  * { border-color: var(--k-border); }
  ::selection { background: var(--k-primary-subtle); }
}

/* Type styles from the spec. tnum where the tokens say so (KPI figures); .k-tnum for any column of numbers. */
@layer components {
  .k-tnum { font-variant-numeric: tabular-nums; }
  .k-type-title { font-size: var(--k-type-title-size); font-weight: var(--k-type-title-weight); letter-spacing: var(--k-type-title-tracking); }
  .k-type-kpi { font-size: var(--k-type-kpi-size); font-weight: var(--k-type-kpi-weight); letter-spacing: var(--k-type-kpi-tracking); font-variant-numeric: tabular-nums; font-feature-settings: var(--k-type-kpi-features); }
  .k-type-card { font-size: var(--k-type-card-size); font-weight: var(--k-type-card-weight); letter-spacing: var(--k-type-card-tracking); }
  .k-type-meta { font-size: var(--k-type-meta-size); font-weight: var(--k-type-meta-weight); }
  .k-type-eyebrow { font-size: var(--k-type-eyebrow-size); font-weight: var(--k-type-eyebrow-weight); letter-spacing: var(--k-type-eyebrow-tracking); text-transform: var(--k-type-eyebrow-transform); }
  .k-type-th { font-size: var(--k-type-th-size); font-weight: var(--k-type-th-weight); letter-spacing: var(--k-type-th-tracking); text-transform: var(--k-type-th-transform); }
  .k-type-record { font-size: var(--k-type-record-size); font-weight: var(--k-type-record-weight); letter-spacing: var(--k-type-record-tracking); }
  .k-type-mono { font-family: var(--k-font-mono); font-size: var(--k-type-mono-size); font-weight: var(--k-type-mono-weight); font-variant-numeric: tabular-nums; }
}

@keyframes k-fade-in { from { opacity: 0 } to { opacity: 1 } }
@keyframes k-fade-out { from { opacity: 1 } to { opacity: 0 } }
@keyframes k-pop-in { from { opacity: 0; transform: translateY(var(--k-rise-small)) } to { opacity: 1; transform: translateY(0) } }
@keyframes k-rise-in { from { opacity: 0; transform: translateY(var(--k-rise)) } to { opacity: 1; transform: translateY(0) } }
@keyframes k-dialog-in { from { opacity: 0; transform: scale(var(--k-dialog-scale)) } to { opacity: 1; transform: scale(1) } }
@keyframes k-panel-in { from { opacity: 0; transform: translateX(var(--k-panel-shift)) } to { opacity: 1; transform: translateX(0) } }
@keyframes k-slide-in-right { from { transform: translateX(100%) } to { transform: translateX(0) } }
@keyframes k-sheet-in { from { transform: translateY(100%) } to { transform: translateY(0) } }
@keyframes k-shimmer { 0% { background-position: 200% 0 } 100% { background-position: -200% 0 } }
@keyframes k-spin { to { transform: rotate(360deg) } }
@keyframes k-caret { 50% { opacity: 0 } }
@keyframes k-dots { 0%, 100% { opacity: .35 } 50% { opacity: 1 } }
@keyframes k-live-halo { 0%, 100% { box-shadow: 0 0 0 0 var(--k-jade-glow) } 50% { box-shadow: 0 0 0 4px transparent } }
/* Live-cell highlight: jade tint holds, then fades (600 ms). Reduced motion: shows for the hold, then off. */
@keyframes k-live-cell { 0%, 77% { background-color: var(--k-jade-tint) } 100% { background-color: transparent } }
.k-live-cell { animation: k-live-cell calc(var(--k-live-hold) + var(--k-dur-live-fade)) linear both; }
.k-skeleton { animation: k-fade-in var(--k-dur-micro) linear var(--k-skeleton-delay) backwards, k-shimmer var(--k-skeleton-duration) linear infinite; }
.k-caret { animation: k-caret var(--k-dur-caret) steps(1) infinite; }
.k-dots > * { animation: k-dots var(--k-dur-dots) ease-in-out infinite; }
.k-dots > *:nth-child(2) { animation-delay: .15s; } .k-dots > *:nth-child(3) { animation-delay: .3s; }
.k-spin { animation: k-spin var(--k-dur-spin) linear infinite; }
.k-halo { animation: k-live-halo var(--k-dur-halo) ease-in-out infinite; }
/* Reduced motion (patterns 12): slides, rises and pushes are instant; fades stay but <=120 ms; loops and shimmer go static. */
@media (prefers-reduced-motion: reduce) {
  *, ::before, ::after { animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; transition-duration: 0.01ms !important; scroll-behavior: auto !important; }
  .k-live-cell { animation: k-live-cell var(--k-live-hold) steps(1, end) both !important; animation-duration: var(--k-live-hold) !important; }
  .k-skeleton { animation: none !important; background-image: none !important; background-color: var(--k-skeleton-from) !important; }
  .k-caret, .k-dots > *, .k-spin, .k-halo { animation: none !important; }
}
"""
open("src/styles/theme.css", "w", newline="\n").write(th)
print("generated", len(RAW), "raw tokens plus legacy aliases; JSON coverage OK")
