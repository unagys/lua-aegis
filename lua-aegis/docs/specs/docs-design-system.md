# Design System: Lua Aegis Docs

A documentation surface that sits next to a dark security-focused dashboard. The site itself defaults to **light** with full dark-mode parity. Every component is HeroUI v3 + the project's `--background / --foreground / --surface / --muted / --border / --separator` tokens. The brand accent is calibrated emerald — not the saturated landing emerald, a quieter `oklch(0.658 0.162 152.5)` that survives AA contrast on both surfaces.

---

## 1. Visual Theme & Atmosphere

**Density:** 4 (Daily App Balanced) — generous whitespace around hero + sections, denser inside code blocks and tables. **Variance:** 6 (Offset Asymmetric) — the landing breaks the 3-equal-cards generic, the hero is left-aligned not centered, sidebars are different widths (60ch left, 56ch right). **Motion:** 4 (Restrained CSS) — no orchestrated entrances, no scroll-driven choreography, only purposeful micro-loops (the emerald dot on the code-block header pulses, the accent-link underline cross-fades).

The mood is "the technical drawer of a precise product" — confident, low-decoration, every detail intentional. Not Vercel (too neutral). Not Stripe (too colorful). One quiet emerald wins.

---

## 2. Color Palette & Roles

The palette is HeroUI's `default` theme with `--accent` overridden inside `.docs-root.light` and `.docs-root.dark`. Tailwind utilities (`bg-background`, `text-foreground`, etc.) resolve through the cascade.

### Light surface
- **Canvas** `oklch(0.9702 0 0)` (`bg-background`) — page background, almost-white with a hair of warmth
- **Surface** `oklch(1 0 0)` (`bg-surface`) — Card / Table / Drawer fill (true white)
- **Default** `oklch(0.94 0.001 286)` (`bg-default`) — inline code chips, search input bg, callout tint
- **Foreground** `oklch(0.21 0.006 286)` (`text-foreground`) — primary text, never `#000`
- **Muted** `oklch(0.55 0.014 286)` (`text-muted`) — secondary text, table headers, metadata
- **Separator** `oklch(0.92 0.004 286)` (`border-separator`) — 1px structural lines
- **Border** `oklch(0.90 0.004 286)` (`border-border`) — card outlines
- **Accent (emerald)** `oklch(0.658 0.162 152.5)` (`--accent`) — links, focus, GET method chip, hero eyebrow, brand dot

### Dark surface (mirrored)
- **Canvas** `oklch(0.12 0.005 286)` — near-zinc-950, never `#000`
- **Surface** `oklch(0.21 0.006 286)` — Card / Table fill on dark
- **Accent (emerald)** `oklch(0.731 0.166 152.5)` — lifted for AA contrast on dark canvas

### Banned in docs
- Pure black `#000000` — use Canvas or Surface from the token set
- Sky blue `#3b82f6` and friends — accent is emerald-only
- Neon glow shadows — diffused-only, mixed against `--foreground`
- Multi-accent gradients on text — `bg-clip-text` headers are banned
- HeroUI's default sky `--accent` — overridden to emerald in `.docs-root`

---

## 3. Typography Rules

- **Display + body:** the project's sans (Geist Sans via `--font-sans`) — `Inter` and generic system stacks are banned.
- **Mono (code + endpoint paths + inline chips):** `Geist Mono` injected via `geist/font/mono` on `.docs-root`. Code blocks use Shiki's `github-dark-default` theme on `#0b0b0e`.
- **Hero H1:** `text-[44px] → 64px` with `tracking-[-0.035em]`, `font-semibold`. Never larger than `64px` even on `xl+`.
- **Section H2:** `text-[24px]`, `tracking-[-0.025em]`, `font-semibold`, accompanied by a hover-only anchor-link icon to the left.
- **Body:** `text-[15px]`, `leading-[1.7]`, `text-foreground/80` — never the full `text-foreground` for paragraphs, that's reserved for headings + emphasis.
- **Numbers in tables / status counters:** Geist Mono (high-density override).
- **Uppercase:** banned everywhere in the docs surface — labels, eyebrows, captions. Hierarchy through weight + color, not letter-case.

---

## 4. Component Stylings (all HeroUI where one exists)

| Element                | HeroUI primitive            | Notes |
|------------------------|-----------------------------|-------|
| Page chrome / navbar   | `Button`, `Input`           | Brand wordmark + Docs label, no border on hover, theme toggle on the right |
| Mobile nav             | `Drawer`                    | Left placement, controlled state, closes on link tap |
| Sidebar item           | raw `Link`                  | No HeroUI sidebar primitive — text-color flip only, no rounded pill bg |
| Right rail / TOC       | raw `<ul>` + accent border  | Vercel-pattern left border accent on active item |
| Body sections          | raw `<section>` + `<h2>`    | Section dividers via `border-t border-separator` (no card stacks) |
| Endpoint reference     | `Card` + `Chip`             | Method chip color: GET → accent (emerald), POST → success, PATCH → warning, DELETE → danger |
| Field / param table    | `Table` (variant secondary) | Sticky header, no zebra striping, optional `required` `Chip` next to the field name |
| Inline callout         | `Card` w/ left-border       | Status border via `--success / --warning / --accent`. Replaces the raw `<aside>` |
| Code block             | custom (Shiki)              | Geist Mono, dark chrome (`#0b0b0e`), emerald pulse dot, copy-to-clipboard island |
| Image placeholder      | `Card` + `Skeleton`         | HeroUI Skeleton inside a Card while the real screenshot is pending |
| Loading state          | `Skeleton`                  | Match the eventual layout, never a circular spinner |
| Buttons everywhere     | `Button`                    | `variant="ghost"` for icons, `variant="primary"` for the Dashboard CTA |

### Interaction states
- Buttons: HeroUI defaults are fine. No outer glows, no animated borders.
- Card hover (landing cards): subtle `bg-surface-hover` token swap + `transform: translateY(-1px)` over 180 ms. Never animate `box-shadow` — too expensive.
- Sidebar item active: text-color flips to `text-foreground` + `font-medium`. No pill, no underline.
- TOC item active: left border becomes `border-foreground`, text `font-medium`.
- Anchor links in prose: underline always visible, decoration color lifts on hover.

---

## 5. Layout Principles

- **Hero is left-aligned, not centered.** Eyebrow on top in accent color, H1, lead paragraph capped at `max-w-2xl`. Banned: centered hero, gradient swatches, scroll-down arrow.
- **Landing card grid is not 3 equal columns.** The "Quick links" block is rendered as a **2-up zig-zag**: one tall featured card (Get your API key), two stacked compact cards (API reference, Roblox SDK). Mobile collapses to single column.
- **Sections have visible top borders.** No card-stacks-inside-cards. Section dividers are 1px separator lines.
- **Right TOC is conditional.** Renders only when ≥ 2 sections; hidden under `xl` so phone + tablet don't waste viewport.
- **Max width is fixed.** Content column tops out at `max-w-[720px]`; outer container `max-w-[1400px]`.
- **Heights use `min-h-[100dvh]`** when needed, never `h-screen` (iOS Safari jump bug).

---

## 6. Motion & Interaction

- **Code block accent dot pulses.** The single emerald dot on the code-block header has a 3s `opacity` keyframe loop. CSS-only, GPU-cheap, anchors the brand without decoration elsewhere.
- **Hero rises on mount.** 450 ms `opacity + translateY(6px)` ease-out, plus 120 ms delay for the meta block. Reduced-motion: instant.
- **No scroll-driven choreography.** No parallax, no scroll-snap, no fade-on-scroll. Reading docs is the point; motion is decoration.
- **All animation via `transform / opacity / filter`** — never `top / left / width / height`.
- **Transitions are 150–250 ms.** Hover states 180 ms, theme swap is instant (no fade — too much UI flash).

---

## 7. Anti-Patterns (Banned)

The Stitch baseline applies, plus docs-specific bans:

- No `Inter` — use Geist Sans (project default).
- No generic serif in any docs surface.
- No pure black `#000000` — use canvas / surface tokens.
- No uppercase labels — eyebrows, callout headers, section labels, table headers, on-this-page caption — all banned.
- No 3-equal-column card grid on the landing or anywhere — use the 2-up zig-zag.
- No centered hero.
- No gradient text headers (no `bg-clip-text` on H1 / H2).
- No neon / outer-glow shadows. Code-block shadow is diffused, mixed against `--foreground`.
- No HeroUI `--accent: sky-blue` default — overridden to emerald inside `.docs-root`.
- No iridescent / multi-color hero swatch. Removed in the redesign.
- No `motion/react` inside server components — the `createContext` RSC trap killed our first cut. Animations live in CSS or in a child `'use client'` boundary.
- No raw HTML injection for Shiki — use the token render path (we did, this is locked-in).
- No filler chrome: scroll-to-explore prompts, bouncing chevrons, scroll arrows, "Built with X" badges.
- No emojis.
- No `John Doe` / `Acme` / fake round numbers (`99.99%`).
- No AI copywriting clichés — *Elevate, Seamless, Unleash, Next-Gen, Revolutionize, Transform*. The humanizer skill stays applied to every page.
- No 3-column equal-card "feature grid" under any section.

---

## 8. The Single Owner Question

When in doubt: **does this serve the reader, or does it serve the design?** If serve-the-design, kill it.
