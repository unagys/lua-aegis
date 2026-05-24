// - /docs/sdk-key-check — the real SDK library at sdk.luaegis.net/sdk/library.lua. function names + - \\
// - shape match core/loader/sdk_library.lua. it's NOT a separate POST /sdk/keycheck endpoint — that   - \\
// - exists too (lighter pre-flight) but the proper SDK is the loadstring library.                     - \\
import { DocsHero }      from '@/components/docs/docs_hero'
import { DocsPage }      from '@/components/docs/docs_page'
import { DocsSection }   from '@/components/docs/docs_section'
import { DocsCode }      from '@/components/docs/docs_code'
import { DocsCallout }   from '@/components/docs/docs_callout'
import { DocsTable }     from '@/components/docs/docs_table'

export default function SdkKeyCheckPage() {
  return (
    <DocsPage>
      <DocsHero
        eyebrow ="Roblox Tooling"
        title   ="SDK library"
        subtitle="A 4-method library you paste into your Roblox script. Checks a key, server-syncs time, and loads the protected loader once the key is valid."
      />

      <DocsSection id="overview" title="What it is">
        <p>
          The SDK is a single Lua file served at <code>https://sdk.luaegis.net/sdk/library.lua</code>. You <code>loadstring</code> it and call methods on the returned table. Under the hood it talks to the same <code>/api/v3/keys/check</code> endpoint as everything else, but with a signed-request envelope so a forged direct call from a browser can't impersonate the SDK.
        </p>

        <DocsCallout variant="info" title="Two key-check surfaces, one purpose">
          <code>POST /sdk/keycheck</code> is a JSON-in / JSON-out lightweight pre-flight. The SDK library is the production-grade caller. Use the SDK library inside Roblox scripts; reach for <code>POST /sdk/keycheck</code> only if you're outside Roblox (custom launcher, web flow).
        </DocsCallout>
      </DocsSection>

      <DocsSection id="install" title="Drop it into your script">
        <p>
          One line to load, one assignment to point at your script, one call to gate execution:
        </p>

        <DocsCode
          lang ="lua"
          label="minimal usage"
          code ={`local api = loadstring(game:HttpGet("https://sdk.luaegis.net/sdk/library.lua"))()
api.script_id = "00000000-0000-0000-0000-000000000000"   -- your script UUID

local status = api.check_key(USER_KEY)
if status.code == "KEY_VALID" then
  api.load_script()
else
  -- show the user why
  warn(status.message)
end`}
        />

        <DocsCallout variant="tip">
          Wrap the <code>HttpGet</code> in <code>pcall</code> in production scripts. Roblox HTTP can fail; failing closed (refuse to load) is safer than ignoring the error.
        </DocsCallout>
      </DocsSection>

      <DocsSection id="api" title="The api.* surface">
        <DocsTable
          caption="public methods"
          rows={[
            { name: 'api.script_id', type: 'string (write-only setter)', description: 'Set this once, near the top of your script, with the 36-char UUID of the script you registered in the dashboard. Required before <code>check_key</code> or <code>load_script</code>.' },
            { name: 'api.check_key(key)', type: 'function', description: 'Validates a 32-char user key against your script. Returns a <code>{ code, message, data? }</code> table. Signs the request with the executor\'s HWID-bound headers; a forged browser call returns <code>KEY_INCORRECT</code>.' },
            { name: 'api.load_script()', type: 'function', description: 'Fetches and runs the protected loader for the current <code>script_id</code>. The loader takes it from there (HWID bind, session handshake, your code).' },
            { name: 'api.server_time()', type: 'function → number', description: 'Server-corrected unix seconds. Useful when you need a timestamp that survives a player\'s clock being skewed. Internally calls <code>/server/sync</code> once and caches the offset.' },
          ]}
        />

        <DocsCallout variant="warn" title="No more, no less">
          The returned table has <code>__metatable = false</code> — there are no other methods to discover. If you find a third-party library claiming <code>api.foo()</code>, it's not us.
        </DocsCallout>
      </DocsSection>

      <DocsSection id="check-key-codes" title="What check_key returns">
        <DocsCode
          lang ="lua"
          label="response shape"
          code ={`{
  code    = "KEY_VALID",                -- one of the codes below
  message = "ok",                       -- short human-readable hint
  data    = {                           -- present only on KEY_VALID
    auth_expire      = 1750000000,      -- unix s, 0 = permanent
    total_executions = 42,
    note             = "Ad Reward",     -- the key_note locked at generate time
    hwid_locked      = true,
  }
}`}
        />

        <DocsTable
          caption="possible codes"
          rows={[
            { name: 'KEY_VALID',        type: '✓', description: 'Call <code>api.load_script()</code>.' },
            { name: 'KEY_INCORRECT',    type: '✗', description: 'No such key for this script. Generic on purpose — we don\'t leak whether the key, script_id, or signature was wrong, so an attacker can\'t enumerate.' },
            { name: 'KEY_HWID_LOCKED',  type: '✗', description: 'The key is claimed by a different HWID. Player needs an HWID reset (from your bot, or Hwid reset rewards if you set them up).' },
            { name: 'KEY_EXPIRED',      type: '✗', description: 'Key is past <code>auth_expire</code>. Show the player when it expired so they can buy a renewal.' },
            { name: 'KEY_BANNED',       type: '✗', description: 'User is banned for this script. <code>message</code> contains the reason if you set one.' },
          ]}
        />
      </DocsSection>

      <DocsSection id="signing" title="How the SDK signs requests (curious only)">
        <p>
          Every <code>check_key</code> call carries three extra headers your code never has to set: <code>_clienttime</code>, <code>_7s</code>, <code>_z</code>. The first is the server-corrected timestamp; the other two are FNV-1a-style digests over <code>(key, script_id, time, version, salt)</code>. The server re-derives the same digests in <code>core/security/sdk_hash.ts</code> and rejects anything that doesn't match.
        </p>

        <DocsCallout variant="info" title="Why bother documenting this at all">
          So you don't waste an afternoon writing a custom Python client that pretends to be the SDK. It won't work. The signing logic is intentionally not portable — it relies on Roblox executor APIs to make replays inside-Roblox-only.
        </DocsCallout>
      </DocsSection>

      <DocsSection id="post-keycheck" title="POST /sdk/keycheck — the lightweight alternative">
        <p>
          For outside-Roblox callers (a custom launcher, a Discord bot, a web onboarding flow), there's a CORS-open JSON endpoint at <code>sdk.luaegis.net/sdk/keycheck</code>. It does a quick existence + status check without the SDK's signed envelope.
        </p>

        <DocsCode
          lang ="bash"
          label="curl"
          code ={`curl https://sdk.luaegis.net/sdk/keycheck \\
  -H 'Content-Type: application/json' \\
  -d '{"project":"PROJECT_UUID","key":"USER_KEY"}'`}
        />

        <DocsCode
          lang ="json"
          label="200 OK"
          code ={`{
  "success": true,
  "data": { "valid": true },
  "requestid": "01HV…"
}`}
        />

        <DocsTable
          caption="response.data.reason on failure"
          rows={[
            { name: 'not_found',   type: 'string', description: 'No such (project, key) pair. Also returned for bad shape, to prevent enumeration.' },
            { name: 'banned',      type: 'string', description: 'The user is banned on this project.' },
            { name: 'expired',     type: 'string', description: '<code>key_expire</code> is in the past.' },
            { name: 'bad_request', type: 'string', description: 'JSON body failed to parse.' },
          ]}
        />

        <DocsCallout variant="warn" title="Not the security boundary">
          This endpoint has no HWID check, no signing. It's for "should this player even bother with the loader" pre-flights from web/launcher code. The real security boundary remains the loader at <code>loader.luaegis.net</code>.
        </DocsCallout>
      </DocsSection>

      <DocsSection id="full-example" title="A real script template">
        <p>
          Here's how the SDK looks in a script you'd actually ship:
        </p>

        <DocsCode
          lang ="lua"
          label="ship-ready entry point"
          code ={`-- Bootstrap the SDK. Fail closed on network errors.
local ok, api = pcall(function()
  return loadstring(game:HttpGet("https://sdk.luaegis.net/sdk/library.lua"))()
end)
if not ok or not api then
  warn("[ - LUA AEGIS - ] sdk load failed")
  return
end

api.script_id = "REPLACE_WITH_YOUR_SCRIPT_UUID"

-- Prompt the user for a key however you like; here we read from a script setting.
local USER_KEY = "REPLACE_AT_RUNTIME_OR_PROMPT"

local status = api.check_key(USER_KEY)
if status.code ~= "KEY_VALID" then
  warn(("[ - LUA AEGIS - ] key rejected: %s — %s"):format(status.code, status.message))
  return
end

-- All clear — hand off to the protected loader.
api.load_script()`}
        />
      </DocsSection>
    </DocsPage>
  )
}
