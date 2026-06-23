# Design: Hero Dashboard Preview (render dashboard asli, bukan video)

- Tanggal   : 2026-06-24
- Status    : Disetujui (design) — nunggu review spec sebelum implementation plan
- Package   : `lua-aegis/`
- Scope     : Frontend only (no DB, no loader, no API)

---

## 1. Latar belakang & masalah

Hero landing (`components/marketing/hero.tsx`) sekarang nampilin preview dashboard pakai
`<video src="/assets/content/preview.mp4">` (**7.9 MB**) + poster, di dalam frame glass yang
miring ngikutin mouse (tilt + mask).

Masalah:
- Video 7.9 MB berat buat di-download.
- Burem di layar hi-DPI, statis, ga bisa di-tema/di-interaksi.
- Drift: video = snapshot manual, gampang basi dari dashboard asli.

Target: ganti video jadi **render dashboard UI beneran** yang **sama persis** sama produk asli,
fully interactive, tapi landing tetap kenceng.

---

## 2. Keputusan yang udah dikunci

| # | Topik | Keputusan |
|---|---|---|
| 1 | Approach | **Refactor jadi 1 komponen presentational shared** — dipakai dashboard asli (data live) + hero preview (data mock). Tujuan: zero drift. |
| 2 | Scope | **Full dashboard shell** (sidebar + topbar + overview) **tanpa section "Operator"** di sidebar. |
| 3 | Behavior | **Non-interactive** (revisi 2026-06-24) — `inert` + `pointer-events-none`: ga bisa diklik/hover/tab-switch/zoom, ke-luar dari tab-order + a11y tree. Tetep "hidup" via animasi entrance (rise + un-blur) + mouse tilt yang hidup di level section hero (nembus pointer-events-none). _(awalnya fully interactive; user minta jadi animasi non-interactive.)_ |
| 4 | Loading | **Defer-mount + poster dulu** — first paint poster statis (LCP aman), dashboard interaktif di-mount via `next/dynamic` pas masuk viewport/idle. |
| 5 | Shell strategy | **S1** — content + `SidebarView` di-share; topbar preview pakai top-strip kecil sendiri. |

### Non-goals
- Ga nyentuh data/API/DB. Preview murni mock.
- Ga ngubah perilaku dashboard asli (refactor harus behavior-preserving).
- Ga share topbar produksi (itu S2, ditolak). Ga bikin shell statis copy penuh (itu S3, ditolak).
- Ga nampilin operator-only section (Logs/System/Loader/Redis).

---

## 3. Arsitektur

Pisah `app/(dashboard)/dashboard/page.tsx` (1267 baris) jadi 2 lapis:

### 3.1 Container (tetap di `app/(dashboard)/dashboard/page.tsx`)
Pegang **data-layer** doang:
- `useSession()` buat `user.sub`.
- Fetch `/api/v3/accounts/{sub}/details` (+ polling 60s, AbortController).
- Fetch `/api/v3/system/announcement` + 2 liveness ping.
- Fetch `/api/v3/roblox/thumbnails` buat `game_icons`.

Lalu render:
```tsx
<DashboardOverview
  overview      ={overview}
  projects      ={projects}
  announcements ={announcements}
  game_icons    ={game_icons}
  loading       ={loading}
/>
```

### 3.2 View — BARU, shared (`components/dashboard/dashboard_overview.tsx`)
Presentational murni. **No fetch, no session.** Isinya semua yang sekarang ada di JSX page:
- UI tab-state lokal: `period`, `daily_period`, `chart_inner` (cuma re-slice data, bukan fetch).
- Semua `useMemo` derivasi (exec_bklit, script_bklit, daily_bklit, ring_data, choropleth_fc,
  region_color/label, session_scripts, spark_*, dst).
- Seluruh JSX (stat cards, Execution chart, Daily Activity, Platform/Executor pie, Top Region
  choropleth, Games, announcement banners).
- `StaticChartPreviewProvider` tetep di dalam view.

Props (presentational interface):
```ts
interface DashboardOverviewProps {
  overview      : analytics_overview_response | null
  projects      : account_project[]
  announcements : announcement_item[]
  game_icons    : Record<string, string>
  loading       : boolean
}
```
Dipakai container (data live) **dan** preview (data mock) — sumber kebenaran tunggal = zero drift.

### 3.3 Preview — BARU (`components/marketing/dashboard_preview.tsx`)
Render **shell preview + DashboardOverview(mock)** di dalam frame hero:
- `<DashboardPreviewSidebar />` (pakai `SidebarView` + mock user, Overview active, operator difilter).
- top-strip kecil (AegisLogo + nav-link style + user pill) — pengganti topbar.
- `<DashboardOverview {...MOCK} loading={false} />`.

Di-bungkus container `.dark` + scope token dashboard biar warna persis.

---

## 4. Shell (S1)

### 4.1 Sidebar — extract `SidebarView` (shared)
`components/layout/sidebar.tsx`:
- Bikin `SidebarView({ user, items, isActive, subItemsFor })` — **pure**, cuma walk items + render.
- `SidebarInner` (yang ada) jadi wrapper: manggil `useResolvedNav()` + `useSession()`, lalu pass
  ke `SidebarView`. **Perilaku sidebar produksi identik** (zero behavior change).
- `ProfileHero` di-parametrize `user` (sekarang baca `useSession` internal) → terima `user` prop
  biar bisa dipakai preview dengan mock user.

Preview manggil:
```tsx
<SidebarView
  user        ={MOCK_USER}
  items       ={__nav_items.filter(i => !i.operator_only)}  // - buang Operator section -
  isActive    ={(item) => item.href === '/dashboard'}        // - Overview selalu active -
  subItemsFor ={() => null}                                  // - no expanded sub-nav -
/>
```

### 4.2 Topbar — top-strip preview sendiri
Topbar asli `return null` di route `/` (`__DEV_TOPBAR_HIDDEN_PREFIXES`) dan nyatu sama
drawer/animation/session. Jadi preview pakai strip statis kecil yang reuse primitive yang sama
(AegisLogo, style nav-link, Chip plan, avatar pill) — chrome-only, stabil.

---

## 5. Data flow

```
Container (live):  useSession + fetch  ─┐
                                         ├─►  <DashboardOverview/>  (view murni)
Preview   (mock):  MOCK_* (module)     ─┘
```
- Container: data dari API, polling 60s.
- Preview: data dari `dashboard_preview_data.ts`, statis, ga ada network.
- View: identik di dua jalur; tab-state lokal nge-slice data yang udah ada.

---

## 6. Mock data (`components/marketing/dashboard_preview_data.ts`)

- Angka kurasi yang **selalu keliatan bagus** (executions rame, banyak region, top games populer).
- Shape ngikut `analytics_overview_response` + `account_project[]` persis biar masuk ke view tanpa
  perubahan.
- Timestamp dibikin relatif ke `Date.now()` **pas mount** (preview client-only via `ssr:false`),
  jadi sumbu chart keliatan "sekarang" dan **ga ada hydration mismatch**.
- `game_icons`: pakai aset lokal statis / placeholder (ga fetch Roblox API).

---

## 7. Loading & perf

- Preview di-`next/dynamic(() => import('.../dashboard_preview'), { ssr:false, loading: <Poster/> })`.
- Mount gate: pas frame masuk viewport (IntersectionObserver) atau `requestIdleCallback` — mana
  duluan. Sebelum mount, render poster statis (LCP element ringan).
- Chart engine (`components/charts/*`) + `data/globe.json` keseret ke chunk dynamic → **ga masuk
  initial landing JS**, cuma load pas preview butuh.
- Frame tilt+mask di `hero.tsx` ga berubah; cuma isi `__preview_card` yang ganti dari `<video>` ke
  preview (dengan poster placeholder).

---

## 8. Tema

Dashboard pakai token (`--foreground`, `--background`, `--accent`, `--chart-tooltip-*`). Landing
dark sendiri. Preview dibungkus `<div className="dark ...">` + container yang nge-set
`bg-background text-foreground` biar token resolve ke palet dashboard, warna **persis**.

---

## 9. Rencana file

| File | Aksi |
|---|---|
| `components/dashboard/dashboard_overview.tsx` | **BARU** — view presentational shared (pindahin JSX + derivasi + tab-state dari page). |
| `app/(dashboard)/dashboard/page.tsx` | **EDIT** — tinggal data-layer + render `<DashboardOverview/>`. |
| `components/layout/sidebar.tsx` | **EDIT** — extract `SidebarView` (pure) + `ProfileHero` terima `user` prop; `SidebarInner` jadi wrapper. |
| `components/marketing/dashboard_preview.tsx` | **BARU** — shell preview + DashboardOverview(mock). |
| `components/marketing/dashboard_preview_data.ts` | **BARU** — mock data kurasi. |
| `components/marketing/hero.tsx` | **EDIT** — ganti `<video>` di `__preview_card` jadi dynamic-imported preview + poster. |
| `.gitignore` / `public/assets/content/preview.mp4` | hapus/untrack video 7.9 MB (opsional, konfirmasi dulu). |

---

## 10. Testing

1. `npx tsc --noEmit` di `lua-aegis/` lolos (hapus `tsconfig.tsbuildinfo` dulu).
2. `npm run build` sukses.
3. Screenshot headless Chrome: bandingin preview vs dashboard asli (`:3000`) — harus sama persis.
4. Cek preview NON-interactive: klik/hover/tab/zoom semua mati (`inert`), preview ke-luar dari tab-order; tapi animasi entrance + mouse tilt tetep jalan.
5. Pastiin **operator section ga muncul** di sidebar preview.
6. Cek dashboard asli **ga berubah** (refactor behavior-preserving): chart, polling, tab semua jalan.
7. LCP/landing: pastiin initial JS ga naik signifikan (preview chunk dynamic, ga eager).

---

## 11. Risiko & mitigasi

| Risiko | Mitigasi |
|---|---|
| Nyentuh `sidebar.tsx` produksi | Pure extraction, `SidebarInner` wrapper jaga perilaku identik; verifikasi sidebar asli di test #6. |
| Landing nambah berat pas preview mount | `next/dynamic` + viewport/idle gate; chart engine + globe.json ga di initial bundle. |
| Mock data drift dari shape type | Mock di-type pakai `analytics_overview_response`/`account_project` → ketahuan di tsc kalau shape geser. |
| Hydration mismatch dari timestamp `Date.now()` | Preview `ssr:false` (client-only), jadi ga ada SSR snapshot buat mismatch. |

---

## 12. Deploy (di luar implementasi)

Ini frontend murni → deploy = `npm run build` + restart app di VPS (bukan loader, ga ada
`build-loader`; ga ada `NEXT_PUBLIC_*` baru). Commit & deploy nunggu instruksi user.
