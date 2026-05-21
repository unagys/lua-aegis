# 07 — Analytics rollup

## Goal

Feed the existing dashboard charts (`reward_chart_day`, `reward_region_stat`, `reward_pie_stat`) without making the dashboard query raw `reward_clicks` (which scales badly). Nightly cron rolls up.

## Source data

- `reward_clicks` — every visitor session (status: in_progress / completed / abandoned / blocked).
- `reward_completions` — per-checkpoint pass.

## Rollup query (per reward, per day)

```sql
INSERT INTO reward_analytics_daily (
  reward_id, date,
  registered_visitor, total_completed, canceled, blacklisted,
  top_regions, tab_type, vpn_status, top_browser
)
SELECT
  c.reward_id,
  date_trunc('day', c.started_at)::date AS date,
  COUNT(*) FILTER (WHERE c.status IN ('in_progress','completed','abandoned')) AS registered_visitor,
  COUNT(*) FILTER (WHERE c.status = 'completed')                              AS total_completed,
  COUNT(*) FILTER (WHERE c.status = 'abandoned')                              AS canceled,
  COUNT(*) FILTER (WHERE c.status = 'blocked')                                AS blacklisted,
  -- - top regions as jsonb array - \\
  (SELECT jsonb_agg(jsonb_build_object('code', country_code, 'count', cnt) ORDER BY cnt DESC)
     FROM (SELECT country_code, COUNT(*) AS cnt
             FROM reward_clicks
             WHERE reward_id = c.reward_id
               AND date_trunc('day', started_at)::date = date_trunc('day', c.started_at)::date
               AND country_code IS NOT NULL
             GROUP BY country_code
             ORDER BY cnt DESC
             LIMIT 10) sub) AS top_regions,
  -- - similar for tab_type, vpn_status, top_browser - \\
  '[]'::jsonb, '[]'::jsonb, '[]'::jsonb  -- placeholders; expand similarly
FROM reward_clicks c
WHERE c.started_at >= CURRENT_DATE - INTERVAL '1 day'
  AND c.started_at <  CURRENT_DATE
GROUP BY c.reward_id, date
ON CONFLICT (reward_id, date) DO UPDATE
SET registered_visitor = EXCLUDED.registered_visitor,
    total_completed    = EXCLUDED.total_completed,
    canceled           = EXCLUDED.canceled,
    blacklisted        = EXCLUDED.blacklisted,
    top_regions        = EXCLUDED.top_regions,
    tab_type           = EXCLUDED.tab_type,
    vpn_status         = EXCLUDED.vpn_status,
    top_browser        = EXCLUDED.top_browser;
```

## Cron

Add to `lua-aegis/scripts/cron/reward_analytics_rollup.ts` invoked via Railway scheduled job (or Vercel cron) at 00:15 every day. Re-runs are idempotent thanks to `ON CONFLICT`.

```ts
// scripts/cron/reward_analytics_rollup.ts
import { get_supabase } from '@core/database/supabase'

async function main() {
  const sb = get_supabase()
  const { error } = await sb.rpc('rollup_reward_analytics_daily')
  if (error) {
    console.log('[ - REWARDS ROLLUP - ] failed:', error.message)
    process.exit(1)
  }
  console.log('[ - REWARDS ROLLUP - ] done')
}

main()
```

Wrap the SQL query above in a Postgres `FUNCTION rollup_reward_analytics_daily()` so the cron just calls `rpc()`.

## Dashboard read path

The existing `GET /api/v3/rewards/[uuid]` controller extends like this:

```ts
const analytics_rows = await db.from('reward_analytics_daily')
  .select('*')
  .in('reward_id', reward_ids)
  .gte('date', new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10))
  .order('date', { ascending: true })

// - reshape to match the existing reward_analytics interface - \\
const analytics: reward_analytics = {
  chart_activity    : map_to_chart_days(analytics_rows),
  top_region        : aggregate_top_regions(analytics_rows),
  tab_type          : aggregate_tab_type(analytics_rows),
  vpn_status        : aggregate_vpn_status(analytics_rows),
  top_browser       : aggregate_top_browser(analytics_rows),
  registered_visitor: analytics_rows.reduce((s, r) => s + r.registered_visitor, 0),
  total_completed   : analytics_rows.reduce((s, r) => s + r.total_completed, 0),
  canceled          : analytics_rows.reduce((s, r) => s + r.canceled, 0),
  blacklisted       : analytics_rows.reduce((s, r) => s + r.blacklisted, 0),
}
```

UI does NOT change — it reads the same `rewards_response` shape it already mocks.

## Period filter

The UI has 7d / 14d / 30d tabs (already wired client-side). The server can ship all 30 days and the client slices, OR the server can accept `?period=7d|14d|30d` to limit the rows returned. Recommend the latter once the dataset grows past ~1000 rewards × 30 days = 30k rows per request.

## Real-time stats (optional)

For "today" stats that haven't been rolled up yet, the dashboard can fetch a "live" supplement from `reward_clicks` directly with a `WHERE started_at >= CURRENT_DATE` filter. Cheap if `reward_clicks (reward_id, started_at DESC)` index exists (it does per the migration).
