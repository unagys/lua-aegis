# Lua Aegis UI Playground Design

## Status

Approved for reference-aligned implementation on 2026-08-02.

## Problem

The Lua Aegis dashboard needs a visual direction that follows the supplied reference at the composition level: a saturated outer canvas, centered rounded app frame, compact sidebar, short in-frame topbar, photo-led hero, pale metric cards, and a restrained status/activity row. Changing the production dashboard before the direction is stable would mix visual exploration with live data, routing, authentication, and existing dashboard behavior.

The first deliverable is therefore an isolated component playground at the repository root. It must look and behave like Lua Aegis, while remaining safe to iterate on without changing production routes or API contracts.

## Goals

- Create an independently runnable `lua-aegis-uiplg` package.
- Reproduce the reference composition with Lua Aegis content and visual language.
- Establish reusable component boundaries that can later move into the Next.js dashboard.
- Make visual states explicit and fixture-driven.
- Validate desktop, tablet, mobile, keyboard, reduced-motion, loading, empty, and degraded states.
- Keep the production application, API, authentication, database, and existing dashboard routes untouched.

## Non-goals

- Do not connect to Supabase, dashboard APIs, authentication, WebSockets, or real user data.
- Do not redesign every production route in this phase.
- Do not introduce a new production design system package yet.
- Do not add a second font family or replace the existing Lua Aegis icon strategy.
- Do not make the playground a hidden route inside `lua-aegis`.

## Chosen approach

Use a standalone Vite + React + TypeScript package. This keeps the feedback loop fast and the production boundary clear, while still using the same React component model and compatible dependency choices as `lua-aegis`.

The playground will use `@solar-icons/react` for icons, a system/SF-oriented font stack, typed local fixtures, and CSS custom properties for semantic visual tokens. It will not import production components directly because the current dashboard components are coupled to Next.js, authentication, routing, and application state. Instead, it will mirror the production visual contracts in small, portable components that can be compared against the existing implementation.

## Alternatives considered

### Standalone Next.js package

This would be closest to the production runtime, but it would duplicate the application framework and increase iteration cost without providing real dashboard data in this phase.

### Static HTML and CSS prototype

This would be the smallest artifact, but it would not prove reusable React component boundaries or keyboard state behavior that the production dashboard will need.

### Standalone Vite + React + TypeScript

This is the selected approach because it gives the playground an independent start command, real component composition, typed fixture states, and a short path to later integration without coupling the exploration to production runtime concerns.

## Visual direction

The visual direction is **reference-locked workspace utility**: bright, compact, and operational rather than decorative. The preview is judged as one composition, not as a collection of individually styled cards. The frame, whitespace, card geometry, image crop, and outer gradient must remain visually close to the supplied video before production integration is considered.

### Composition

1. The browser canvas uses the reference's saturated red/orange, violet/blue, and green field with crisp oversized elliptical bands behind the frame. It is visible around all four frame edges.
2. The workspace frame is centered with approximately 49px desktop side margins at a 1234px viewport, a 25px radius, a white surface, and a dark soft shadow.
3. The sidebar is approximately 15% of the frame width, separated from the main content with a quiet divider, and uses compact navigation rows.
4. The topbar lives inside the frame, is approximately 56px tall, and contains the menu control, workspace context, notification action, and one compact blue `+ New` CTA.
5. The main content uses a 12-column grid with 10px gaps, a 14–24px gutter, and no introductory title block above the hero row.
6. The first row contains a wide photo hero card and a narrower Discord Bot integration card.
7. The second row contains three equal pale cards with small icon tiles, `Open` pills, period labels, and filled area charts.
8. The third row contains a wide loader-status card and a GitHub-style protected-execution activity heatmap card.
9. Mobile collapses the sidebar into a drawer and stacks all cards without horizontal scrolling.
10. Playground controls sit below the preview frame so they do not alter the reference composition shown in the initial viewport.

### Token baseline

Tokens are semantic and theme-ready even though the first validated view is light mode.

- `--canvas`: `#f4f7fb` for the semantic fallback; the validated preview overrides the outer canvas with the reference gradient.
- `--surface`: `#ffffff`
- `--surface-subtle`: `#f8fafc`
- `--surface-raised`: `#ffffff`
- `--ink`: `#172033`
- `--ink-muted`: `#647084`
- `--ink-faint`: `#96a0b0`
- `--line`: `#e6ebf2`
- `--accent`: `#4285f4`
- `--accent-soft`: `#eaf2ff`
- `--good`: `#22a06b`
- `--warn`: `#d99119`
- `--bad`: `#d9534f`
- `--info`: `#27a6ca`
- `--radius-card`: `18px`
- `--radius-control`: `10px`
- `--shadow-frame`: `0 26px 62px rgba(22, 26, 53, 0.35), 0 4px 12px rgba(22, 26, 53, 0.14)`
- `--shadow-card`: `0 8px 24px rgba(25, 43, 72, 0.06)`

The implementation may tune values during visual validation, but component files must consume semantic tokens rather than scattering raw colors.

### Typography

Use the existing Lua Aegis direction: `SF Pro Display`, `SF Pro Text`, `-apple-system`, `BlinkMacSystemFont`, `Segoe UI`, sans-serif. No webfont download or new font family is introduced. Headings are compact and medium-weight; metadata is muted but must remain readable; metric values use tabular numerals.

### Iconography

Use Solar icons with one consistent visual weight. Icon-only controls must have an accessible name and a minimum 44px interaction area. Do not use emoji or inline SVG markup for icons.

## Component architecture

The package is organized by responsibility so that fixture changes do not require layout changes.

```text
lua-aegis-uiplg/
├── e2e/
│   ├── __snapshots__/
│   │   ├── desktop-reference.png
│   │   └── mobile-reference.png
│   └── ui_playground.e2e.ts
├── index.html
├── package.json
├── playwright.config.ts
├── tsconfig.json
├── vite.config.ts
├── public/
│   └── hero-reference.jpg
└── src/
    ├── main.tsx
    ├── app.tsx
    ├── playground.fixtures.ts
    ├── playground.models.ts
    ├── styles.css
    └── components/
        ├── playground_controls.tsx
        ├── dashboard_shell.tsx
        ├── workspace_sidebar.tsx
        ├── workspace_topbar.tsx
        ├── dashboard_card.tsx
        ├── hero_card.tsx
        ├── integration_card.tsx
        ├── metric_card.tsx
        ├── system_status_card.tsx
        ├── activity_card.tsx
        ├── sparkline.tsx
        └── mobile_drawer.tsx
```

### `app.tsx`

Owns the playground-only state: selected viewport, selected fixture state, sidebar collapse, drawer visibility, and the last action announcement. It provides the selected fixture to the shell and does not know anything about production APIs.

### `playground.models.ts`

Defines the narrow contracts used by the visual components: viewport mode, fixture state, navigation item, metric card, status item, activity cell, and dashboard snapshot. Discriminated unions should make loading, empty, and degraded states explicit rather than represented by missing fields.

### `playground.fixtures.ts`

Contains stable snapshots for default, loading, empty, and degraded states. The default snapshot follows the regular-user product map in `lua-aegis/lib/nav_items.tsx`: Overview, Projects, Users, Rewards, Marketplace, Discord Bot, Collaboration, and Settings. Dashboard content uses the production overview vocabulary: total executions, total users, crackers banned, loader health, and protected execution activity. Data is intentionally fictional and clearly separated from production data.

### `dashboard_shell.tsx`

Provides the semantic `aside`, `header`, and `main` structure. It manages the desktop sidebar slot, mobile drawer slot, and content grid. It should not own card-specific content or chart calculations.

### `workspace_sidebar.tsx` and `workspace_topbar.tsx`

Mirror the reference shell while using Lua Aegis navigation labels and actions. Both components must remain usable when the viewport is narrowed and must expose button labels for screen readers.

### Card components

Each card receives typed fixture data and a small set of callbacks. Cards own their internal layout, status labels, and empty/loading presentation. They do not fetch data, access global state, or navigate to production routes.

### `sparkline.tsx`

Uses a small inline SVG for the fixed area-chart geometry rather than a chart library. The exact value summary is rendered as text and the visual trend is supplemental. The component supports a non-animated first render and respects `prefers-reduced-motion`.

### `activity_card.tsx`

Renders a GitHub-style activity grid with a text summary, a visible legend, and keyboard-focusable cells only if individual cells are interactive. Cell color is paired with an intensity label so color is not the only meaning.

## State and interaction model

```text
Playground controls
        │
        ├── viewport mode ────────┐
        ├── fixture state ────────┤
        └── action announcements ─┤
                                 ▼
                           Dashboard shell
                                 │
        ┌────────────────────────┼────────────────────────┐
        ▼                        ▼                        ▼
     Sidebar                  Topbar                  Card grid
        │                        │                        │
  collapse/drawer          CTA feedback          loading/empty/degraded
```

Interactions are intentionally small and demonstrable:

- The desktop sidebar can collapse to an icon rail; labels remain available through accessible names and tooltips.
- On mobile, the menu button opens a focus-managed drawer with a visible close action and Escape dismissal.
- The `+ New` button and card action buttons announce a short success message without navigating away.
- Metric and activity visualizations expose their exact values in text or focusable descriptions.
- Hover and focus states change surface or border emphasis without moving layout bounds.
- Reduced motion disables reveal, sparkline, and drawer transition animations.

## Responsive behavior

- `≥ 1121px`: full sidebar, reference-sized framed dashboard grid, and the validated desktop composition.
- `781px–1120px`: compact navigation rail, reduced gutters, and stacked card rows where the available width requires it.
- `≤ 780px`: mobile drawer, single-column cards, compact page padding, and no horizontal overflow.

The playground controls can force each viewport mode so all layout branches are testable without resizing the browser.

## Accessibility and quality constraints

- Use semantic landmarks and a single `h1`.
- Keep primary reading copy legible; compact reference metadata may use smaller type when it is paired with semantic text and accessible summaries.
- Maintain at least 4.5:1 contrast for normal text and at least 3:1 for large text and essential non-text indicators.
- Provide visible `:focus-visible` rings for every keyboard control.
- Keep interactive targets at least 44×44px with 8px separation where practical.
- Include `aria-label` on icon-only controls and `aria-live="polite"` for action feedback.
- Preserve the browser zoom and avoid horizontal overflow.
- Add `prefers-reduced-motion: reduce` rules and avoid layout-shifting animations.
- Provide text summaries for charts and activity data.
- Use `alt` text for the hero image or treat decorative imagery as hidden from assistive technology.

## Verification strategy

Static verification:

- `npm run typecheck` catches component and fixture contract drift.
- `npm run lint` catches React and accessibility-adjacent code issues.
- `npm run build` proves the package can compile independently.
- `npm run test:e2e` runs the Playwright interaction and visual regression suite against an isolated Vite server.
- `npm run check` runs typecheck, lint, build, and E2E in one repeatable gate.

Runtime verification:

- Playwright verifies the default state at desktop, tablet, and mobile control modes.
- Playwright verifies loading, empty, and degraded states render without exceptions or blank cards.
- Playwright verifies sidebar collapse, mobile focus trapping and restoration, Escape dismissal, CTA feedback, and accessible names.
- Playwright fails on page errors, unexpected console errors, or any `fetch`/XHR data request.
- Playwright verifies no horizontal overflow at mobile, tablet, and desktop widths.
- Playwright emulates reduced motion and confirms the content remains immediately readable.

Visual verification:

- Compare the framed composition, saturated canvas, sidebar density, topbar height, photo hero crop, card proportions, area-chart treatment, border rhythm, and accent use against the supplied reference.
- Confirm the result still reads as Lua Aegis through labels, icon language, and operational metrics.
- Record any visual changes in the Notion task before changing production components.
- Keep reviewed desktop and mobile screenshots under `e2e/__snapshots__`; update them only through `npm run test:e2e:update` after visual inspection.

## Definition of done

- `lua-aegis-uiplg` exists as a standalone package with a documented start command.
- The reference-matched shell and all scoped card variants are implemented.
- All fixture states and viewport modes are reachable from the playground controls.
- The package passes typecheck, lint, build, Playwright E2E, visual regression, dependency audit, security review, and code review.
- Production files under `lua-aegis/` remain unchanged by this playground phase.
- The Notion task records the implementation decision, scaffold milestone, verification results, and any follow-up work.
