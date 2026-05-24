// - /docs/api — full real endpoint reference. each section is an internal anchor matching docs_nav.   - \\
// - endpoints + parameter tables match the controllers under controller/v3/ and the route handlers     - \\
// - under app/api/v3/. spot-checked against middleware.ts __bot_route_patterns for auth model.          - \\
import { DocsHero }      from '@/components/docs/docs_hero'
import { DocsPage }      from '@/components/docs/docs_page'
import { DocsSection }   from '@/components/docs/docs_section'
import { DocsCode }      from '@/components/docs/docs_code'
import { DocsCallout }   from '@/components/docs/docs_callout'
import { DocsEndpoint }  from '@/components/docs/docs_endpoint'
import { DocsTable }     from '@/components/docs/docs_table'

export default function ApiPage() {
  return (
    <DocsPage>
      <DocsHero
        eyebrow ="API Reference"
        title   ="The /api/v3 surface"
        subtitle="One JSON envelope, Bearer auth for bots, session cookie for the dashboard. Everything below maps 1:1 to a controller in the codebase."
      />

      {/* ---------------- OVERVIEW ---------------- */}
      <DocsSection id="overview" title="Overview">
        <p>
          The API lives at <code>https://api.luaegis.net</code> in production. Every endpoint returns the same envelope so your parser can branch on <code>success</code> instead of HTTP status:
        </p>

        <DocsCode
          lang ="ts"
          label="response envelope"
          code ={`type ApiResponse<T> =
  | { success: true;  data: T;         requestid: string }
  | { success: true;  message: string; requestid: string }
  | { success: false; error: string; code: string; requestid: string }`}
        />

        <p>
          Hold on to <code>requestid</code> — it's the only thing we ask for when you open a bug report. Errors carry a stable <code>code</code> string; match on that, not on the human-readable <code>error</code>.
        </p>

        <DocsCallout variant="info" title="Two auth modes">
          The dashboard uses a session cookie (<code>__atmc__sess__</code>) plus a CSRF header. Bots and automation use a Bearer API key. Most endpoints accept exactly one of the two; some endpoints accept either. Every endpoint below labels its auth model.
        </DocsCallout>
      </DocsSection>

      {/* ---------------- AUTH ---------------- */}
      <DocsSection id="auth" title="Authentication">
        <p>
          The auth endpoints power the dashboard's login screen. Bots normally don't touch them — they authenticate with a Bearer key minted from <code>/api/v3/developers/apikey</code>.
        </p>

        <DocsEndpoint
          method ="POST"
          path   ="/api/v3/auth/sign-in"
          summary="Email + password login. Sets the session + refresh cookies on success."
          auth   ="Public"
        />
        <DocsTable
          rows={[
            { name: 'email',    type: 'string', required: true, description: 'Account email.' },
            { name: 'password', type: 'string', required: true, description: 'Plaintext password (POST body only; never URL).' },
          ]}
        />

        <DocsEndpoint
          method ="POST"
          path   ="/api/v3/auth/sign-up"
          summary="Finalise a Discord-OAuth-started signup with an invite code. Mints the account row + session."
          auth   ="Public (after Discord callback)"
        />
        <DocsTable
          rows={[
            { name: 'invite_code', type: 'string', required: true, description: 'The invite code you were given.' },
          ]}
        />

        <DocsEndpoint
          method ="POST"
          path   ="/api/v3/auth/sign-out"
          summary="Clear the session + refresh + CSRF cookies."
          auth   ="Session"
        />

        <DocsEndpoint
          method ="GET"
          path   ="/api/v3/auth/me"
          summary="Poll the current session. Rotates the CSRF token. Pass ?withdetails=true to also get the account row."
          auth   ="Session"
        />

        <DocsEndpoint
          method ="POST"
          path   ="/api/v3/auth/by-discord"
          summary="Discord OAuth callback handler. Used by the login redirect; not for general use."
          auth   ="Public"
        />

        <DocsEndpoint
          method ="POST"
          path   ="/api/v3/developers/apikey"
          summary="Generate or rotate the Bearer API key for the calling account. The old key, if any, is invalidated immediately."
          auth   ="Session"
        />
      </DocsSection>

      {/* ---------------- ACCOUNT ---------------- */}
      <DocsSection id="account" title="Account">
        <DocsEndpoint
          method ="GET"
          path   ="/api/v3/me/account"
          summary="Returns the calling account's profile + plan. The cheapest /api/v3 call you can make; useful as a key liveness check."
          auth   ="Bearer or session"
        />
        <DocsCode
          lang ="json"
          label="200 OK"
          code ={`{
  "success": true,
  "data": {
    "id":               "acc_…",
    "username":         "you",
    "email":            "you@example.com",
    "plan":             "max",
    "expiry_date_unix": 1750000000,
    "created_at":       "2026-01-12T08:42:11Z"
  },
  "requestid": "01HV…"
}`}
        />

        <DocsEndpoint
          method ="GET"
          path   ="/api/v3/me/projects"
          summary="Legacy alias for GET /api/v3/projects. New code should use the latter."
          auth   ="Bearer or session"
        />

        <DocsEndpoint
          method ="POST"
          path   ="/api/v3/accounts/{account_uuid}/redeem"
          summary="Redeem a plan-upgrade token. Bumps your plan + expiry."
          auth   ="Session (owner only)"
        />
        <DocsTable
          rows={[
            { name: 'token', type: 'string', required: true, description: 'The upgrade token (sent to you out-of-band).' },
          ]}
        />
      </DocsSection>

      {/* ---------------- PROJECTS ---------------- */}
      <DocsSection id="projects" title="Projects">
        <p>
          A <em>project</em> is the container above scripts and users. Every project has a UUID; almost every other endpoint takes that UUID as a path segment.
        </p>

        <DocsEndpoint
          method ="GET"
          path   ="/api/v3/projects"
          summary="List every project on the calling account, with the scripts inside each one."
          auth   ="Bearer or session"
        />

        <DocsEndpoint
          method ="POST"
          path   ="/api/v3/projects"
          summary="Create a new project. Pick a region close to your players so /server/sync hands them a low-latency node."
          auth   ="Session"
        />
        <DocsTable
          rows={[
            { name: 'name',   type: 'string', required: true,  description: 'Display name. Shown in the dashboard.' },
            { name: 'region', type: 'string',                  description: 'One of <code>sea</code>, <code>us-east</code>, <code>us-west</code>, <code>eu</code>. Defaults to the closest region by IP.' },
          ]}
        />

        <DocsEndpoint
          method ="GET"
          path   ="/api/v3/projects/{project_uuid}"
          summary="Fetch one project + its scripts + user count."
          auth   ="Bearer or session"
        />

        <DocsEndpoint
          method ="PATCH"
          path   ="/api/v3/projects/{project_uuid}"
          summary="Rename a project (the only field you can patch at this level)."
          auth   ="Session"
        />
        <DocsTable rows={[{ name: 'name', type: 'string', required: true, description: 'New display name.' }]} />

        <DocsEndpoint
          method ="DELETE"
          path   ="/api/v3/projects/{project_uuid}"
          summary="Soft-delete the project. Scripts inside are hidden; users keep their data for the audit window."
          auth   ="Session"
        />

        <DocsEndpoint
          method ="GET"
          path   ="/api/v3/projects/{project_uuid}/analytics"
          summary="Execution counts, daily active users, retention. Driven by the same data the dashboard charts use."
          auth   ="Bearer or session"
        />

        <DocsEndpoint
          method ="GET"
          path   ="/api/v3/projects/{project_uuid}/audit"
          summary="Mutation log for the project. Who changed what, when."
          auth   ="Bearer or session"
        />

        <DocsEndpoint
          method ="GET"
          path   ="/api/v3/projects/{project_uuid}/webhooks"
          summary="List the project's outgoing webhooks (execution logs, alert logs, deploy logs)."
          auth   ="Session"
        />
      </DocsSection>

      {/* ---------------- SCRIPTS ---------------- */}
      <DocsSection id="scripts" title="Scripts">
        <p>
          A <em>script</em> is the actual Lua/Luau source you deploy. Each script has its own loader URL at <code>loader.luaegis.net/scripts/v4/loaders/&#123;script_uuid&#125;.lua</code>.
        </p>

        <DocsEndpoint
          method ="GET"
          path   ="/api/v3/projects/{project_uuid}/scripts"
          summary="List scripts in the project."
          auth   ="Bearer or session"
        />

        <DocsEndpoint
          method ="POST"
          path   ="/api/v3/projects/{project_uuid}/scripts"
          summary="Create a new script. Source can be uploaded later via PATCH."
          auth   ="Session"
        />
        <DocsTable
          rows={[
            { name: 'name',     type: 'string',                    required: true, description: 'Display name (e.g. <code>main</code>, <code>premium</code>).' },
            { name: 'source',   type: 'string',                                    description: 'Lua source. Can be empty at create time; PATCH it later.' },
            { name: 'ffa_mode', type: 'boolean',                                   description: '<code>true</code> = anyone with any key on this project can run the script. Default <code>false</code>.' },
          ]}
        />

        <DocsEndpoint
          method ="PATCH"
          path   ="/api/v3/projects/{project_uuid}/scripts/{script_uuid}"
          summary="Update source, name, FFA mode, dev consoles, heartbeat toggle. Bumps the script version on every change."
          auth   ="Session"
        />

        <DocsEndpoint
          method ="DELETE"
          path   ="/api/v3/projects/{project_uuid}/scripts/{script_uuid}"
          summary="Delete a script. Live sessions running it are shutdown."
          auth   ="Session"
        />

        <DocsEndpoint
          method ="POST"
          path   ="/api/v3/projects/{project_uuid}/scripts/{script_uuid}/broadcast"
          summary="Send a toast to every active session of this script. Synchronous: returns when delivery confirms or the 25s polling window closes."
          auth   ="Bearer"
        />
        <DocsTable
          rows={[
            { name: 'title',    type: 'string', required: true, description: 'Short header (≤ 40 chars recommended).' },
            { name: 'message',  type: 'string', required: true, description: 'Body text shown in the toast.' },
            { name: 'priority', type: 'number',                 description: '<code>0</code> low, <code>1</code> normal (default), <code>2</code> high.' },
          ]}
        />

        <DocsEndpoint
          method ="GET"
          path   ="/api/v3/projects/{project_uuid}/scripts/{script_uuid}/stats"
          summary="Per-script counters: total executions, currently-active users, uptime."
          auth   ="Bearer or session"
        />
      </DocsSection>

      {/* ---------------- USERS ---------------- */}
      <DocsSection id="users" title="Users (per project)">
        <p>
          A <em>user</em> here is a buyer / key-holder, not your Lua Aegis account. User endpoints accept three identifier shapes interchangeably: the user's UUID, their Discord snowflake (17-20 digits), or their 32-char script key.
        </p>

        <DocsEndpoint
          method ="GET"
          path   ="/api/v3/projects/{project_uuid}/users"
          summary="Paginated list of every user in the project."
          auth   ="Bearer"
        />
        <DocsTable
          caption="query params"
          rows={[
            { name: 'limit',  type: 'number', description: 'Page size. Default <code>100</code>, max <code>500</code>.' },
            { name: 'offset', type: 'number', description: 'Pagination cursor.' },
          ]}
        />

        <DocsEndpoint
          method ="POST"
          path   ="/api/v3/projects/{project_uuid}/users"
          summary="Whitelist a single buyer (with discord_id) or batch (with discord_ids[]). Issues a fresh script key per row."
          auth   ="Bearer"
        />
        <DocsTable
          rows={[
            { name: 'discord_id',  type: 'string',   description: 'Single Discord snowflake. Either this or <code>discord_ids</code> is required.' },
            { name: 'discord_ids', type: 'string[]', description: 'Bulk whitelist. Returns an array of users.' },
            { name: 'note',        type: 'string',   description: 'Free text shown next to the row in the dashboard.' },
            { name: 'expire_time', type: 'string',   description: 'ISO-8601 or unix seconds. Omit for a permanent key.' },
          ]}
        />

        <DocsEndpoint
          method ="GET"
          path   ="/api/v3/projects/{project_uuid}/users/{id}"
          summary="Fetch one user + their active sessions. id = UUID, discord_id, or script_key."
          auth   ="Bearer"
        />

        <DocsEndpoint
          method ="POST"
          path   ="/api/v3/projects/{project_uuid}/users/{id}/shutdown"
          summary="Synchronous shutdown of every active session for this user. Waits up to ~25s for clients to ACK."
          auth   ="Bearer"
        />
        <DocsTable rows={[{ name: 'message', type: 'string', description: 'Optional reason shown to the player as they get kicked.' }]} />

        <DocsEndpoint
          method ="POST"
          path   ="/api/v3/projects/{project_uuid}/users/{id}/message"
          summary="Synchronous toast delivered to every active session of this user."
          auth   ="Bearer"
        />
        <DocsTable
          rows={[
            { name: 'title',   type: 'string', required: true, description: 'Toast header.' },
            { name: 'message', type: 'string', required: true, description: 'Toast body.' },
          ]}
        />

        <DocsEndpoint
          method ="POST"
          path   ="/api/v3/projects/{project_uuid}/users/{id}/ban"
          summary="Ban the user. Revokes their key + blocks future redemptions of the same Discord ID."
          auth   ="Bearer"
        />
        <DocsTable rows={[{ name: 'reason', type: 'string', description: 'Visible to the user on the unban screen. Default empty.' }]} />

        <DocsEndpoint
          method ="POST"
          path   ="/api/v3/projects/{project_uuid}/users/{id}/unban"
          summary="Lift the ban set by /ban. The user's old key stays revoked; they need a fresh one."
          auth   ="Bearer"
        />

        <DocsEndpoint
          method ="POST"
          path   ="/api/v3/projects/{project_uuid}/users/{id}/reset-hwid"
          summary="Clear the user's bound HWID. Next execution binds the new device."
          auth   ="Bearer"
        />

        <DocsEndpoint
          method ="GET"
          path   ="/api/v3/projects/{project_uuid}/users/{id}/stats"
          summary="Per-user execution counters broken down by script."
          auth   ="Bearer"
        />

        <DocsEndpoint
          method ="POST"
          path   ="/api/v3/projects/{project_uuid}/users/redeem"
          summary="Bot panel button → key redeem flow. Binds a key to the calling user's Discord ID and unlocks the script for them."
          auth   ="Bearer"
        />
        <DocsTable
          rows={[
            { name: 'discord_id', type: 'string', required: true, description: 'Discord snowflake of the redeemer.' },
            { name: 'key',        type: 'string', required: true, description: '32-char unused key (from /api/v3/keys/generate).' },
          ]}
        />
      </DocsSection>

      {/* ---------------- SESSIONS ---------------- */}
      <DocsSection id="sessions" title="Sessions">
        <p>
          A <em>session</em> is a single execution of a script by a user — one Roblox place instance, one HWID, one heartbeat loop. Sessions expire on their own; these endpoints let you cut one short.
        </p>

        <DocsEndpoint
          method ="GET"
          path   ="/api/v3/projects/{project_uuid}/sessions/{session_id}"
          summary="Fetch a single live session (place, executor, executions count, expiry)."
          auth   ="Bearer"
        />

        <DocsEndpoint
          method ="POST"
          path   ="/api/v3/projects/{project_uuid}/sessions/{session_id}/shutdown"
          summary="Force-end one session. Synchronous (waits for client ACK)."
          auth   ="Bearer"
        />
        <DocsTable rows={[{ name: 'message', type: 'string', description: 'Reason shown to the player.' }]} />

        <DocsEndpoint
          method ="POST"
          path   ="/api/v3/projects/{project_uuid}/sessions/{session_id}/message"
          summary="In-game toast to one specific session."
          auth   ="Bearer"
        />
      </DocsSection>

      {/* ---------------- KEYS ---------------- */}
      <DocsSection id="keys" title="Key check">
        <p>
          Read-only pre-flight for the public SDK library. Never mutates state. Returns one of <code>KEY_VALID</code>, <code>KEY_INCORRECT</code>, <code>KEY_HWID_LOCKED</code>, <code>KEY_EXPIRED</code>, <code>KEY_BANNED</code>.
        </p>

        <DocsEndpoint
          method ="GET"
          path   ="/api/v3/keys/check"
          summary="Reachable from inside Roblox via the SDK library, which signs the request with the executor's HWID-bound headers."
          auth   ="Signed (SDK-only)"
        />
        <DocsTable
          caption="query params"
          rows={[
            { name: 'script_id', type: 'string', required: true, description: '36-char script UUID.' },
            { name: 'key',       type: 'string', required: true, description: '32-char user key.' },
            { name: 'hwid',      type: 'string',                description: 'Raw HWID. Optional; if absent, HWID-lock check is skipped.' },
          ]}
        />

        <DocsCode
          lang ="json"
          label="200 OK · valid"
          code ={`{
  "success": true,
  "data": {
    "code":    "KEY_VALID",
    "message": "ok",
    "data": {
      "auth_expire":      1750000000,
      "total_executions": 42,
      "note":             "Ad Reward",
      "hwid_locked":      true
    }
  },
  "requestid": "01HV…"
}`}
        />

        <DocsCallout variant="info" title="This is not the security boundary">
          The loader at <code>loader.luaegis.net</code> is the actual gate. <code>/keys/check</code> is so your script can show a friendly &quot;key expired&quot; toast <em>before</em> handing off to the loader, instead of the loader silently kicking the player.
        </DocsCallout>

        <DocsEndpoint
          method ="POST"
          path   ="/api/v3/keys/generate"
          summary="Mint unused-key rows (the dashboard's Generate button). Hand the resulting strings out to your buyers."
          auth   ="Session"
        />
        <DocsTable
          rows={[
            { name: 'script_id', type: 'string', required: true, description: 'Script the keys unlock.' },
            { name: 'count',     type: 'number',                description: 'How many to mint at once. Default 1, max 1000.' },
            { name: 'note',      type: 'string',                description: 'Locked-in note copied onto each row (e.g. <code>July 2026 sale</code>).' },
          ]}
        />

        <DocsEndpoint
          method ="POST"
          path   ="/api/v3/keys/revoke"
          summary="Drop an unused (un-claimed) key. Already-claimed keys must be revoked via /users/{id}/ban or DELETE /users."
          auth   ="Session"
        />
      </DocsSection>

      {/* ---------------- INTEGRATIONS ---------------- */}
      <DocsSection id="integrations" title="Discord integration">
        <p>
          These endpoints power the Discord Bot tab in the dashboard. Each guild is bound to one Lua Aegis account via <code>/login</code> from inside Discord.
        </p>

        <DocsEndpoint
          method ="GET"
          path   ="/api/v3/integrations/discord/bots"
          summary="OAuth-driven detection. Lists Discord servers where you're an admin AND the bot is in the server."
          auth   ="Session"
        />

        <DocsEndpoint
          method ="GET"
          path   ="/api/v3/integrations/discord/guilds/{guild_id}"
          summary="Full per-guild detail: binding row + panels + channels + roles + bot member profile."
          auth   ="Session"
        />

        <DocsEndpoint
          method ="PATCH"
          path   ="/api/v3/integrations/discord/guilds/{guild_id}"
          summary="Update mod-log destination. Send exactly one of modlog_channel_id (channel) or modlog_webhook_url (raw Discord webhook)."
          auth   ="Session"
        />
        <DocsTable
          rows={[
            { name: 'modlog_channel_id',  type: 'string | null', description: 'Channel id; passing <code>null</code> clears it.' },
            { name: 'modlog_webhook_url', type: 'string | null', description: 'Discord webhook URL; passing <code>null</code> clears it.' },
          ]}
        />

        <DocsEndpoint
          method ="DELETE"
          path   ="/api/v3/integrations/discord/guilds/{guild_id}"
          summary="Soft logout. Clears the api-key fields on this guild's binding but keeps panels + mod-log settings. Re-login via /login restores access."
          auth   ="Session"
        />

        <DocsEndpoint
          method ="POST"
          path   ="/api/v3/integrations/discord/guilds/{guild_id}/bot-appearance"
          summary="Set per-guild avatar / banner / nickname for the bot. Max-plan only."
          auth   ="Session · Max plan"
        />
        <DocsTable
          rows={[
            { name: 'avatar', type: 'string | null', description: 'Data URL (PNG/JPG/GIF/WebP) or <code>null</code> to clear.' },
            { name: 'banner', type: 'string | null', description: 'Data URL or <code>null</code>.' },
            { name: 'nick',   type: 'string | null', description: 'Per-guild nickname (≤ 32 chars) or <code>null</code>.' },
          ]}
        />

        <DocsEndpoint
          method ="PATCH"
          path   ="/api/v3/integrations/discord/guilds/{guild_id}/panels/{panel_id}"
          summary="Edit a panel: linked project, manager + buyer roles, embed title / description, loader-script override."
          auth   ="Session"
        />

        <DocsEndpoint
          method ="DELETE"
          path   ="/api/v3/integrations/discord/guilds/{guild_id}/panels/{panel_id}"
          summary="Remove a panel and best-effort delete the Discord message that hosts it."
          auth   ="Session"
        />
      </DocsSection>

      {/* ---------------- RATE LIMITS ---------------- */}
      <DocsSection id="rate-limits" title="Rate limits">
        <p>
          Sliding-window per IP + per credential. Successful responses carry the standard headers; the moment you hit zero, the next request gets <code>429 RATE_LIMIT</code>.
        </p>

        <DocsCode
          lang ="http"
          label="response headers"
          code ={`X-RateLimit-Limit:     120
X-RateLimit-Remaining: 87
X-RateLimit-Reset:     1742284800`}
        />

        <DocsCallout variant="info" title="Buckets at a glance">
          Public endpoints: 60 req/min per IP. Authenticated (Bearer or session): 120 req/min per key. Sync ops (<code>/shutdown</code>, <code>/message</code>) have their own slower bucket — they're meant for one-off mod actions, not loops.
        </DocsCallout>
      </DocsSection>

      {/* ---------------- ERRORS ---------------- */}
      <DocsSection id="errors" title="Errors">
        <p>
          Every error carries a stable <code>code</code>. The <code>error</code> string is human-readable and may change between versions; <code>code</code> won't.
        </p>

        <DocsCode
          lang ="json"
          label="error envelope"
          code ={`{
  "success":   false,
  "error":     "Invalid API key",
  "code":      "UNAUTHORIZED",
  "requestid": "01HV…"
}`}
        />

        <DocsTable
          caption="common codes"
          rows={[
            { name: 'UNAUTHORIZED',  type: '401', description: 'Missing or wrong Bearer key. Cookie missing for session endpoints.' },
            { name: 'FORBIDDEN',     type: '403', description: 'Authenticated, but lacks the scope or plan for this action.' },
            { name: 'NOT_FOUND',     type: '404', description: 'The resource does not exist or does not belong to your account.' },
            { name: 'BAD_REQUEST',   type: '400', description: 'Body or query failed validation. Read <code>error</code> for the field.' },
            { name: 'RATE_LIMIT',    type: '429', description: 'Wait until <code>X-RateLimit-Reset</code> (unix seconds) and try again.' },
            { name: 'PLAN_EXPIRED',  type: '402', description: 'Your account lapsed. Renew from the dashboard.' },
            { name: 'PLAN_REQUIRED', type: '402', description: 'This endpoint needs a higher plan (e.g. bot-appearance is Max-only).' },
            { name: 'INTERNAL',      type: '500', description: 'Our side. Send us the <code>requestid</code> and we will trace it.' },
          ]}
        />
      </DocsSection>
    </DocsPage>
  )
}
