# UI-linked public pages

## Goal

Every clickable UI element must resolve to a real destination. This change covers the four verified missing targets exposed by the current interface: `/terms-of-service`, `/contact`, `/blog`, and `/changelogs`.

## Route behavior

- `/terms-of-service` permanently redirects to `/terms`. The Terms document stays single-sourced at `/terms`.
- `/contact` renders working support paths already used by Lua Aegis: Discord support and product documentation.
- `/blog` renders an honest publication empty state. It must not invent articles, authors, dates, or subscriber features.
- `/changelogs` renders an honest release-notes empty state. It must not infer releases from Git history or expose internal implementation work.
- The dashboard Settings footer links directly to `/terms` so normal navigation does not take an extra redirect.

## UI architecture

`MarketingResourcePage` is a reusable client component for Contact, Blog, and Changelogs. Page-specific copy, actions, and optional supporting items are passed as props from thin App Router pages. The component owns only the shared marketing presentation:

- fixed-navbar clearance;
- a restrained blueprint frame matching the existing legal surface;
- one clear primary message;
- working actions with visible keyboard focus;
- optional supporting cards;
- the existing compact marketing footer.

The component uses Tailwind utilities and Motion through `motion/react`. Motion is limited to opacity and transforms, runs once per section, and respects reduced-motion preferences through `useReducedMotion`.

## Navigation and security chrome

The new marketing routes are added to the global topbar suppression list so the shared dashboard topbar does not overlap `MarketingNavbar`. They are also added to middleware's public-path list and matcher so they receive the same CSP, HSTS, and framing headers as the existing marketing legal pages.

## Copy rules

All product copy is English. It stays brief, specific, and factual:

- Contact explains where support happens and links to Discord or Docs.
- Blog says no posts are published yet and points readers to Docs.
- Changelogs says public release notes are not published yet and points readers to Docs or Discord.

No mailing-list form, fake publication schedule, fabricated version history, or unsupported response-time promise is added.

## Verification

- Add a static route-contract test covering route files, the permanent Terms redirect, navigation targets, topbar suppression, middleware public paths, and matcher coverage.
- Run the targeted test, full TypeScript check, and production build.
- Verify `/contact`, `/blog`, `/changelogs`, `/terms`, and `/terms-of-service` in a real browser at desktop and phone widths.
- Check keyboard focus, reduced motion, console errors, and security headers.
- Run security review, UI guideline review, and code review on the narrow diff.

## Non-goals

- A CMS, newsletter backend, contact form, or release database.
- Inventing blog posts or changelog entries.
- Redesigning existing marketing, legal, dashboard, or documentation pages.
- Deploying the change to production.
