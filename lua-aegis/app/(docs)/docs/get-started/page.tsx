// - /docs/get-started — real signup flow + minting a Bearer key + first call. - \\
import { DocsHero }              from '@/components/docs/docs_hero'
import { DocsPage }              from '@/components/docs/docs_page'
import { DocsSection }           from '@/components/docs/docs_section'
import { DocsCode }              from '@/components/docs/docs_code'
import { DocsCallout }           from '@/components/docs/docs_callout'
import { DocsEndpoint }          from '@/components/docs/docs_endpoint'
import { DocsImagePlaceholder }  from '@/components/docs/docs_image_placeholder'

export default function GetStartedPage() {
  return (
    <DocsPage>
      <DocsHero
        eyebrow ="Get Started"
        title   ="Get your API key"
        subtitle="Sign up, mint a Bearer token from the dashboard, make your first call. Total time: about five minutes."
      />

      <DocsSection id="sign-up" title="Sign up">
        <p>
          The dashboard runs on Discord OAuth + an invite code. You go to <code>https://luaegis.net/login</code>, sign in with Discord, then paste the invite code you bought (or were given) to finish provisioning the account.
        </p>

        <DocsImagePlaceholder
          hint   ="screenshot · /login"
          caption="The login screen showing Continue with Discord and the invite-code field."
        />

        <DocsCallout variant="info" title="No public sign-up yet">
          Accounts are still invite-only while we tune the abuse model. If you don't have an invite, ask a friend with a Max plan account or contact us in Discord.
        </DocsCallout>
      </DocsSection>

      <DocsSection id="create-key" title="Mint a Bearer key">
        <p>
          Once you're in the dashboard, head to <strong>Settings → API Tokens</strong> and click <strong>Generate</strong>. The key is shown once — copy it somewhere safe before closing the modal.
        </p>

        <DocsImagePlaceholder
          hint   ="screenshot · /settings/api_tokens"
          caption="The API Tokens page with a freshly-minted key visible (masked) and a Copy button."
        />

        <DocsEndpoint
          method ="POST"
          path   ="/api/v3/developers/apikey"
          summary="What the Generate button calls under the hood. Mints a new key, hashes the previous one (single-key-per-account model), returns the raw key once."
          auth   ="Session cookie"
        />

        <DocsCallout variant="warn" title="Treat the key like a password">
          The key is the only thing standing between the public internet and your projects, scripts, and users. Keep it server-side. If it ever leaks, hit <strong>Generate</strong> again — that invalidates the old one immediately.
        </DocsCallout>
      </DocsSection>

      <DocsSection id="first-call" title="Make your first call">
        <p>
          Send the key as a Bearer token. <code>/api/v3/me/account</code> returns the calling account's profile and plan — a safe smoke test.
        </p>

        <DocsCode
          lang ="bash"
          label="curl"
          code ={`curl https://api.luaegis.net/api/v3/me/account \\
  -H "Authorization: Bearer YOUR_API_KEY"`}
        />

        <p>You should get back:</p>

        <DocsCode
          lang ="json"
          label="200 OK"
          code ={`{
  "success": true,
  "data": {
    "id":               "acc_…",
    "username":         "your-handle",
    "email":            "you@example.com",
    "plan":             "max",
    "expiry_date_unix": 1750000000,
    "created_at":       "2026-01-12T08:42:11.123Z"
  },
  "requestid": "01HV…"
}`}
        />

        <p>
          That's the canonical envelope shape for every <code>/api/v3</code> endpoint. Errors swap <code>success</code> to <code>false</code> and replace <code>data</code> with an <code>error</code> string plus a stable <code>code</code> field your parser can branch on.
        </p>
      </DocsSection>

      <DocsSection id="list-projects" title="List your projects">
        <p>Next, see what's in your account:</p>

        <DocsEndpoint
          method ="GET"
          path   ="/api/v3/projects"
          summary="Returns every project on the calling account along with the scripts inside each one."
          auth   ="Bearer or session"
        />

        <DocsCode
          lang ="bash"
          label="curl"
          code ={`curl https://api.luaegis.net/api/v3/projects \\
  -H "Authorization: Bearer YOUR_API_KEY"`}
        />

        <DocsCode
          lang ="json"
          label="200 OK"
          code ={`{
  "success": true,
  "data": {
    "projects": [
      {
        "uuid":       "proj_…",
        "name":       "My Hub",
        "created_at": "2026-02-04T11:09:01Z",
        "scripts": [
          { "uuid": "scr_…", "name": "main", "status": "active", "version": 7 }
        ]
      }
    ]
  },
  "requestid": "01HV…"
}`}
        />

        <p>
          Hold on to a <code>project.uuid</code> and a <code>script.uuid</code> — every per-project endpoint (users, sessions, analytics) takes them as path segments.
        </p>
      </DocsSection>

      <DocsSection id="connect-discord" title="(Optional) Connect the Discord bot">
        <p>
          If you also run the Lua Aegis bot, link it to your account in two clicks. From the dashboard:
        </p>

        <ol>
          <li>Open <strong>Integrations → Discord Bot</strong>.</li>
          <li>Click <strong>Add to Discord</strong>. Pick a server you admin and authorize.</li>
          <li>When the bot lands, run <code>/login &lt;api_key&gt;</code> in any channel to bind the guild to your account.</li>
        </ol>

        <DocsImagePlaceholder
          hint   ="screenshot · discord /login"
          caption="A Discord channel showing the /login command being run and the bot's confirmation reply."
        />

        <DocsCallout variant="tip">
          The key is stored AES-256-GCM-encrypted on our side before it touches the database. Even if the DB leaks, the keys themselves don't.
        </DocsCallout>
      </DocsSection>

      <DocsSection id="next" title="Where to go next">
        <ul>
          <li><a href="/docs/api">API reference</a> — every endpoint, parameter, and error code.</li>
          <li><a href="/docs/sdk-key-check">SDK library</a> — what to paste into your Roblox script so it can check a key + load the protected loader.</li>
          <li><a href="/docs/ads">Ad rewards</a> — how to set up a reward flow that hands out keys after a player clears your checkpoints.</li>
          <li><a href="/docs/macros/luraph">Luraph macros</a> — the real <code>LPH_*</code> macros and which ones actually matter.</li>
        </ul>
      </DocsSection>
    </DocsPage>
  )
}
