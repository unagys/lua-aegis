# Docs site screenshot capture sheet

The docs ship with `<DocsImagePlaceholder>` blocks where screenshots will go. Take these 10, save them under `lua-aegis/public/docs/`, and they swap in 1:1 with the placeholders.

**General rules**
- Mask every real API key, key value, and user-identifying info (Discord username, email, IP). Black-bar or blur is fine; obvious masking beats a leaked secret.
- Capture at 2x DPI (Retina). Final file dimensions should be at most ~2400 px wide; we serve the image at half size on the page.
- PNG only (preserves UI fidelity). Keep filesize under ~400 KB per image; TinyPNG or `pngquant` first.
- Take screenshots on a 1440 × 900 viewport unless noted, with the dashboard zoomed to default (100%). Browser chrome should be cropped out.

---

## 1. `get-started-keys-page.png`

**Page:** `/docs/get-started` (section "Create a key")

- **Where:** Dashboard → `/keys`
- **Setup:** Log into the dashboard with an account that has at least one existing API key.
- **Capture:** Full Keys page. Make sure the table is visible with at least one row.
- **Mask:** The actual key strings in the rows. Replace with `••••••••••••` (or just black-bar).
- **Viewport:** Full window (1440 × 900).

## 2. `get-started-create-key.png`

**Page:** `/docs/get-started` (right after the keys-page screenshot)

- **Where:** Dashboard → `/keys` → click **Create key**.
- **Setup:** Have the "fresh key" dialog open with a real freshly-generated key shown.
- **Capture:** Just the dialog/modal (with a bit of dim backdrop around it for context). Don't capture the whole page.
- **Mask:** The actual key value.
- **Viewport:** Center on the dialog. Crop to ~800 × 600.

## 3. `get-started-discord-login.png`

**Page:** `/docs/get-started` (section "Connect the Discord bot")

- **Where:** A Discord channel where your bot is online.
- **Setup:** Run `/login <api_key>` in that channel using a real (but throwaway) key.
- **Capture:** Your message + the bot's confirmation reply. Three or four lines of Discord history total.
- **Mask:** Your real username + avatar (optional but recommended) and the actual key in your `/login` call.
- **Viewport:** Crop tight around just the message exchange (~900 × 360).

## 4. `api-network-tab.png`

**Page:** `/docs/api` (section "Overview")

- **Where:** Browser DevTools → Network tab.
- **Setup:** Make a real `GET /api/v3/me` from the dashboard (just navigate to the dashboard while DevTools is open). Click the request to expand the response view.
- **Capture:** DevTools panel with the request selected, response JSON visible. Include the URL and 200 status.
- **Mask:** Any real `account_id`, `key_id`, `discord_id` values in the JSON. Leave the field names + the envelope structure visible.
- **Viewport:** Just the DevTools panel — crop the top half of the screen out. ~1400 × 700.

## 5. `ads-rewards-page.png`

**Page:** `/docs/ads` (section "How it works")

- **Where:** Dashboard → `/rewards`.
- **Setup:** Have at least one configured reward with checkpoints.
- **Capture:** Full Rewards page with the reward visible.
- **Mask:** None expected (no secrets on this page), but check for any Discord usernames in checkpoint data.
- **Viewport:** Full window (1440 × 900).

## 6. `ads-redemption-link.png`

**Page:** `/docs/ads` (section "Set up a reward")

- **Where:** Public `/ad-reward/<slug>` page (use a slug from the test reward you just made).
- **Setup:** Open the link in an incognito window so you see what a real player sees.
- **Capture:** The whole landing page, "Watch ad to unlock" CTA visible.
- **Mask:** Nothing.
- **Viewport:** Full window (1440 × 900).

## 7. `luraph-dashboard.png`

**Page:** `/docs/macros/luraph` (section "Recommended settings")

- **Where:** Luraph's own obfuscator dashboard (https://luraph.com or wherever you upload scripts).
- **Setup:** Open the options panel for any script. Highlight (mentally / via screenshot annotation) these toggles set as recommended: Virtualization ON, String encryption ON, Control flow tier 2, Constant unfolding OFF.
- **Capture:** The options panel with those toggles visible.
- **Mask:** Any script name or filename that's project-specific. Rename to `sample-script.lua` if needed.
- **Viewport:** Crop to just the options area — ~1100 × 700.

## 8. `luaegis-macro-list.png`

**Page:** `/docs/macros/luaegis` (section "Macro reference")

- **Where:** Inside the loader source. The block where `LA_*` macros are declared (probably `lua-aegis/scripts/loader/loader.template.lua` near the top, where the `LA_` namespace is set up).
- **Setup:** Open the file in your editor with syntax highlighting on a light theme to match the docs.
- **Capture:** Just the relevant block — the function definitions / registration of `LA_GetKey`, `LA_Heartbeat`, etc.
- **Mask:** Any embedded secrets or pointers to private code paths. Replace with `--[[ private ]]--` if the source itself is sensitive.
- **Viewport:** Crop tight (~1000 × 500). Editor's bg should be light.

## 9. `sdk-keys-page.png`

**Page:** `/docs/sdk-key-check` (could be wired into a later section; placeholder isn't in the page text yet, so this one is optional — capture if you want a "manage keys" reference on the SDK doc).

- **Where:** Dashboard → `/keys` (same as #1).
- **Setup:** Same as #1.
- **Capture:** Same. (You can reuse #1's file if you want.)
- **Mask:** Same.

## 10. `sdk-roblox-game.png`

**Page:** `/docs/sdk-key-check` (section "Drop it in")

- **Where:** Roblox Studio with a game open.
- **Setup:** Paste the `la_keycheck` function from the docs page into a Script. Call it with a real (but throwaway) project + key. Play in Studio so it runs.
- **Capture:** The Output window in Studio showing the successful run (no `warn(...)` line, just the rest of the script's output, or a `print("ok")` you add).
- **Mask:** The actual project uuid + key in your script call. Replace inline with `proj_…` and `…`.
- **Viewport:** Just the Output panel (~1000 × 400).

---

## When done

Drop all 10 files into `lua-aegis/public/docs/` keeping the exact filenames above. Tell me they're in, I'll swap every `<DocsImagePlaceholder>` for a `<Image src="/docs/<filename>.png" />` (plus alt text, lazy-loading where appropriate). Each swap is one block in one file — fast.

Optional bonus: `docs-hero-illustration.svg` for the landing hero. We're using a pure-CSS emerald gradient right now and it looks fine; an actual SVG illustration (~540 × 460) would lift it further. If you commission or design one, save as that filename and I'll wire it in.
