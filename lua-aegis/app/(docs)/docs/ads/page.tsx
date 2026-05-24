// - /docs/ads — the real reward flow: dashboard config → public landing → checkpoint progression → - \\
// - Discord OAuth gate (optional) → key mint at /finish → postback delivery (Lootlabs S2S).         - \\
import { DocsHero }      from '@/components/docs/docs_hero'
import { DocsPage }      from '@/components/docs/docs_page'
import { DocsSection }   from '@/components/docs/docs_section'
import { DocsCode }      from '@/components/docs/docs_code'
import { DocsCallout }   from '@/components/docs/docs_callout'
import { DocsEndpoint }  from '@/components/docs/docs_endpoint'
import { DocsTable }     from '@/components/docs/docs_table'
import { DocsImagePlaceholder } from '@/components/docs/docs_image_placeholder'

export default function AdsPage() {
  return (
    <DocsPage>
      <DocsHero
        eyebrow ="Ad Rewards"
        title   ="How rewards hand out keys"
        subtitle="Configure checkpoints, point players at the share link, collect a fresh key per completion. Lootlabs, Linkvertise, Work.ink, and Mobile Whitelist supported out of the box."
      />

      <DocsSection id="overview" title="The whole flow at a glance">
        <ol>
          <li>You configure a <strong>reward</strong> on the dashboard (name, checkpoints, providers, gates).</li>
          <li>The dashboard gives you a public share link at <code>ads.luaegis.net/ad-reward/&lt;slug&gt;</code>.</li>
          <li>Players hit that link, optionally sign in with Discord, and clear N checkpoints (one ad provider per checkpoint).</li>
          <li>When the last checkpoint lands, the server mints a fresh script key and shows it on the success screen.</li>
          <li>Optional: a Lootlabs S2S postback fires so you can record the conversion in your own analytics.</li>
        </ol>

        <DocsCallout variant="info" title="Everything reward-shaped lives on ads.luaegis.net">
          The reward subdomain is intentionally separate from <code>luaegis.net</code> so you can hand out the link without leaking the dashboard hostname. Hard-coding <code>luaegis.net/ad-reward/…</code> still works — it 301s to the right host — but prefer the canonical URL.
        </DocsCallout>
      </DocsSection>

      <DocsSection id="dashboard" title="Configure a reward">
        <p>
          From the dashboard, open <strong>Rewards</strong> and click <strong>Create</strong>. The form covers four blocks:
        </p>

        <DocsTable
          caption="reward fields"
          rows={[
            { name: 'name',                 type: 'string',  required: true, description: 'Display name shown on the landing page and in the dashboard list.' },
            { name: 'script_id',            type: 'uuid',    required: true, description: 'Which script the minted key unlocks.' },
            { name: 'checkpoint_count',     type: 'number',                  description: 'Auto-derived from the checkpoints you add (1–6 typical).' },
            { name: 'duration_seconds',     type: 'number',                  description: 'How long the issued key lives. 0 / null = permanent.' },
            { name: 'require_dc_oauth2',    type: 'boolean',                 description: 'Force Discord OAuth before the first checkpoint. Needed if you blacklist by Discord ID.' },
            { name: 'block_vpn',            type: 'boolean',                 description: 'Reject visitors whose IP looks proxied/VPN. Powered by ipapi + heuristics.' },
            { name: 'block_incognito',      type: 'boolean',                 description: 'Reject visitors in private windows. Reduces multi-account abuse.' },
            { name: 'min_browser_age_days', type: 'number',                  description: 'Reject brand-new browser fingerprints (fresh emulators).' },
          ]}
        />

        <DocsImagePlaceholder
          hint   ="screenshot · dashboard /rewards"
          caption="Dashboard Rewards page with one reward configured, showing its checkpoints, share link, and recent analytics."
        />
      </DocsSection>

      <DocsSection id="checkpoints" title="Checkpoints + providers">
        <p>
          A reward is a series of <em>checkpoints</em>. Each checkpoint points at one ad provider; clearing it advances the player to the next one. The order, position, and provider config live in the <code>reward_checkpoints</code> table.
        </p>

        <DocsTable
          caption="reward_checkpoints"
          rows={[
            { name: 'position',     type: 'number',  required: true, description: '0-indexed. Players walk them in order.' },
            { name: 'provider',     type: 'enum',    required: true, description: 'One of <code>lootlabs</code>, <code>linkvertise</code>, <code>workink</code>, <code>mobile_whitelist</code>.' },
            { name: 'credentials',  type: 'object',                  description: 'Provider-specific config (target URL, API key, postback URL). Stored encrypted.' },
            { name: 'anti_bypass',  type: 'boolean',                 description: 'Tighter referrer + duration checks. Recommend <code>true</code> for paid placements.' },
          ]}
        />

        <DocsCallout variant="tip" title="Anti-bypass is a server check, not client">
          When a checkpoint is marked anti-bypass, the <code>/ads/callback</code> handler verifies the provider's signature server-side AND enforces a minimum elapsed time vs the click row. A player who reverse-engineers the callback URL can't skip it; they'd need a fresh click row each time.
        </DocsCallout>

        <DocsImagePlaceholder
          hint   ="screenshot · /ad-reward landing"
          caption="The public landing page a player sees: reward name, checkpoint count, the first Continue button."
        />
      </DocsSection>

      <DocsSection id="discord-gate" title="Discord OAuth gate (optional)">
        <p>
          If you flip <code>require_dc_oauth2</code> on, the landing page won't even mint the first click row until the player has signed in with Discord. The OAuth handshake stamps a JWT cookie (<code>__aegis_rwd_dc_user</code>) that's read at every step + carried into the final key-mint row.
        </p>

        <DocsEndpoint
          method ="GET"
          path   ="/api/v3/r/{slug}/oauth/discord/start"
          summary="Redirects the player to Discord's authorize endpoint. We use scope identify + guilds.join (the latter only if your reward also adds them to a server)."
          auth   ="Public"
        />

        <DocsEndpoint
          method ="GET"
          path   ="/api/v3/r/{slug}/oauth/discord/callback"
          summary="Discord redirects back here. We mint the cookie and bounce the player back to /ad-reward/&lt;slug&gt;."
          auth   ="Public"
        />

        <DocsCallout variant="info" title="Why bother">
          Two reasons: (1) you can blacklist Discord IDs from your reward (one ID stays blacklisted even if they swap IPs / browsers); (2) the key row is bound to the Discord ID so you can later look them up in <code>/api/v3/projects/{`{uuid}`}/users</code> by discord_id.
        </DocsCallout>
      </DocsSection>

      <DocsSection id="key-mint" title="Where the key actually gets minted">
        <p>
          The moment of truth is <code>POST /api/v3/r/{`{slug}`}/finish</code>. The endpoint:
        </p>

        <ol>
          <li>Reads the click row by <code>start_token</code>.</li>
          <li>Verifies <code>checkpoint_completions = reward.checkpoint_count</code> (every step was cleared).</li>
          <li>Velocity floor: if the click row started &lt; N seconds ago, reject. (Anti-bot.)</li>
          <li>Compare-and-swap on <code>click.status</code> from <code>in_progress</code> → <code>processing</code>. If someone else already advanced it, abort here so we never mint two keys for one flow.</li>
          <li>Call <code>generate_script_key()</code> (32-char hex) → insert a row in <code>users</code> with <code>status='no_hwid'</code>, the reward id, the Discord id (if any), the expiry derived from <code>duration_seconds</code>.</li>
          <li>Encrypt the response and return <code>{`{ script_key, expires_at }`}</code>.</li>
        </ol>

        <DocsEndpoint
          method ="POST"
          path   ="/api/v3/r/{slug}/finish"
          summary="Mint the key and end the reward flow. Only the last screen of the landing page calls this — never your own bot."
          auth   ="Click-scoped (in-flow)"
        />

        <DocsCallout variant="warn" title="The key is shown once">
          Same rule as the dashboard: the raw key surfaces on the success screen exactly once. If the player closes the tab without copying it, they need to start over. We never email or re-issue.
        </DocsCallout>
      </DocsSection>

      <DocsSection id="postbacks" title="Postbacks (Lootlabs S2S)">
        <p>
          For Lootlabs specifically, you can register an S2S (server-to-server) postback URL in Lootlabs' Advanced panel. Lootlabs hits that URL when a player finishes; we record the row in <code>reward_postbacks</code> for dispute resolution + analytics.
        </p>

        <DocsEndpoint
          method ="POST"
          path   ="/ads/postback/{postback_token}"
          summary="Lootlabs server-to-server callback. The token comes from your reward credentials; do not share it publicly."
          auth   ="Token (URL-scoped)"
        />
        <DocsTable
          caption="query params (sent by Lootlabs)"
          rows={[
            { name: 'click_id',   type: 'string', description: 'The Lootlabs click id you passed when generating the link.' },
            { name: 'ip',         type: 'string', description: 'Lootlabs-side captured IP.' },
            { name: 'unique_id',  type: 'string', description: 'Lootlabs unique identifier for the visitor.' },
          ]}
        />

        <DocsCode
          lang ="json"
          label="200 OK"
          code ={`{ "success": true, "data": { "received": true }, "requestid": "01HV…" }`}
        />

        <DocsCallout variant="info" title="Postback is for analytics, not the key">
          The key is minted at <code>/finish</code>, not at postback time. Postback exists so you have a tamper-proof receipt of the conversion when Lootlabs eventually pays out — even if the player closed the tab before <code>/finish</code> ran.
        </DocsCallout>
      </DocsSection>

      <DocsSection id="blacklist" title="Blacklist a visitor">
        <p>
          The reward blacklist applies before <code>/start</code> even mints a click. You can ban by visitor fingerprint, IP hash, or Discord ID.
        </p>

        <DocsEndpoint
          method ="POST"
          path   ="/api/v3/rewards/{uuid}/{reward_id}/blacklist"
          summary="Add an entry to reward_blacklist."
          auth   ="Session (owner)"
        />
        <DocsTable
          rows={[
            { name: 'discord_id', type: 'string', description: 'Discord snowflake. Picks up any future flow even with a fresh device.' },
            { name: 'ip_hash',    type: 'string', description: 'Hashed IP (we never store raw). Pull from the click row.' },
            { name: 'visitor_id', type: 'string', description: 'Long-lived fingerprint cookie. Survives IP changes within a browser.' },
            { name: 'reason',     type: 'string', description: 'Visible only to you, in the dashboard.' },
            { name: 'expires_at', type: 'iso8601 | null', description: 'Permanent if null.' },
          ]}
        />
      </DocsSection>
    </DocsPage>
  )
}
