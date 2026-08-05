# Lua Aegis UI playground

This package is the safe place to tune the dashboard shell before those components move into `lua-aegis`. It has no production imports, sessions, API calls, or Supabase connection. All data comes from typed fixtures.

## Run it

```bash
npm install
npm run dev
```

Vite prints the local URL. Open the playground controls below the dashboard frame to switch between desktop, tablet, mobile, loading, empty, and degraded views.

## Run the checks

Install Playwright's Chromium build once:

```bash
npx playwright install chromium
```

Then run the full gate:

```bash
npm run check
```

The E2E suite starts its own Vite server on port 4173. It checks the desktop reference geometry, visual snapshots, current Lua Aegis navigation and copy, fixture states, action feedback, sidebar collapse, mobile focus trapping, Escape dismissal, responsive overflow, reduced motion, console errors, and unexpected data requests.

Use `npm run test:e2e:update` only when a reviewed visual change should replace the screenshot baselines.
