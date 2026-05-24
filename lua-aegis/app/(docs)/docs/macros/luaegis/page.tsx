// - /docs/macros/luaegis — the honest story: the loader is template-only, the lua_aegis.* namespace - \\
// - it sets up is INTERNAL (sealed via locals/upvalues), and user scripts don't actually call it.    - \\
// - users interact with the SDK library at sdk.luaegis.net/sdk/library.lua. this page exists to       - \\
// - dispel the assumption that there's a Lua Aegis "macro" surface for user code.                     - \\
import { DocsHero }      from '@/components/docs/docs_hero'
import { DocsPage }      from '@/components/docs/docs_page'
import { DocsSection }   from '@/components/docs/docs_section'
import { DocsCode }      from '@/components/docs/docs_code'
import { DocsCallout }   from '@/components/docs/docs_callout'
import { DocsTable }     from '@/components/docs/docs_table'

export default function LuaegisLoaderPage() {
  return (
    <DocsPage>
      <DocsHero
        eyebrow ="Roblox Tooling"
        title   ="Loader internals"
        subtitle="No, we don't expose LA_* macros to your script. Here's what the loader actually does, and why the SDK library is the surface you want."
      />

      <DocsSection id="myth" title="The myth and the reality">
        <p>
          A lot of key-system providers expose a runtime namespace inside your script — <code>LA_GetKey()</code>, <code>LA_Heartbeat()</code>, etc. Lua Aegis deliberately doesn't. Anything visible to your script is visible to the executor's debug console, the dump, and the next reverse-engineer who comes along.
        </p>

        <DocsCallout variant="info" title="So how do you actually call the API from inside Roblox?">
          You use the <a href="/docs/sdk-key-check">SDK library</a> at <code>sdk.luaegis.net/sdk/library.lua</code>. It's <code>loadstring</code>'d, gives you <code>api.check_key</code>, <code>api.load_script</code>, <code>api.server_time</code>, and that's it. Everything else lives behind the loader.
        </DocsCallout>
      </DocsSection>

      <DocsSection id="what-loader-does" title="What the loader does, step by step">
        <p>
          When a player runs your script, the loader at <code>loader.luaegis.net/scripts/v4/loaders/&#123;script_uuid&#125;.lua</code> goes through a fixed sequence before your code touches anything:
        </p>

        <ol>
          <li><strong>Config seal.</strong> The serve endpoint inlines the script's per-build config (script uuid, base URL, HMAC key, heartbeat cadence) and seals them as upvalues that close over a single chunk-load. Nothing in your script can read them after.</li>
          <li><strong>Service capture.</strong> Roblox services (<code>Players</code>, <code>RunService</code>, <code>HttpService</code>, <code>UserInputService</code>) are captured into private locals before any code runs, so an executor that later patches them can't redirect the loader.</li>
          <li><strong>Anti-tamper sweep.</strong> Checks for hooked functions, loadstring proxies, and a few executor-specific quirks. Hard-exits on tamper signals.</li>
          <li><strong>Key bind.</strong> Reads the player's key from wherever the SDK left it, sends an AK1-encrypted <code>/v9/auth_init</code> with the HWID hash.</li>
          <li><strong>Session handshake.</strong> <code>/v9/auth_start</code> upgrades the init into a session, returns a session token + ws token.</li>
          <li><strong>Script fetch.</strong> <code>/v9/script_serve</code> delivers your obfuscated source, decrypted with the session key.</li>
          <li><strong>Heartbeat loop.</strong> Every ~30s, <code>/v9/heartbeat</code> proves the session is still alive. Any shutdown / message the dashboard sent rides back on the response.</li>
          <li><strong>Hand off.</strong> Your code runs.</li>
        </ol>
      </DocsSection>

      <DocsSection id="namespace" title="The lua_aegis.* namespace (internal)">
        <p>
          The loader template builds a <code>lua_aegis</code> table during its own setup, but every entry on it is either consumed immediately or wrapped in <code>newcclosure</code> / sealed inside an upvalue chain. By the time your script gets the environment, those entries are gone or shadowed.
        </p>

        <DocsTable
          caption="loader-internal (NOT user-callable)"
          rows={[
            { name: 'lua_aegis.config',       type: 'table',     description: 'Sealed per-build config (script_uuid, heartbeat_interval, base_url, hmac_key). Read once at chunk load.' },
            { name: 'lua_aegis.hwid',         type: 'namespace', description: '<code>.get()</code> / <code>.set(hash)</code> — bind the executor fingerprint to the session.' },
            { name: 'lua_aegis.ak1',          type: 'namespace', description: 'AK1 cipher: <code>.encrypt()</code> / <code>.decrypt()</code> / <code>.decrypt_b64()</code>.' },
            { name: 'lua_aegis.hmac_sha256',  type: 'namespace', description: 'HMAC-SHA256: <code>.hex(key, msg)</code> + constant-time <code>.eq_ct(a, b)</code>.' },
            { name: 'lua_aegis.http',         type: 'namespace', description: '<code>.get_encrypted()</code>, <code>.get_v9()</code>, <code>.post()</code>, <code>.get_raw()</code> — transport for loader endpoints.' },
            { name: 'lua_aegis.security',     type: 'namespace', description: '<code>.anti_tamper()</code> + <code>.loadstring_probe()</code> sweeps.' },
            { name: 'lua_aegis.services',     type: 'table',     description: 'Frozen references to Roblox services captured before user code runs.' },
            { name: 'lua_aegis.server_time()', type: 'function', description: 'Server-corrected unix time (<code>os.time() + __clock_offset</code>).' },
          ]}
        />

        <DocsCallout variant="warn" title="Don't touch this from your code">
          We change the internal layout between loader versions without warning. Anything that depends on <code>lua_aegis.*</code> at runtime is one deploy away from breaking. Use the SDK library — it's the contract we keep stable.
        </DocsCallout>
      </DocsSection>

      <DocsSection id="what-you-get" title="What your script does see">
        <p>
          By the time your obfuscated code runs, the environment looks roughly like a vanilla Roblox script's environment, with two practical differences:
        </p>

        <ul>
          <li><strong>The heartbeat loop is already running.</strong> If the dashboard fires a <code>/users/&#123;id&#125;/shutdown</code>, the next heartbeat will receive the kick command and tear your script down. You don't have to handle that yourself.</li>
          <li><strong>Toasts you sent via <code>/users/&#123;id&#125;/message</code></strong> appear via the loader's own UI component (the same one we ship as <code>scripts/v4/req/_ui.message.luau</code>). You don't render them.</li>
        </ul>

        <DocsCallout variant="info" title="If you want to know who's executing">
          The loader doesn't pass the player's Discord ID or key into your script's environment. If you need that information at runtime (e.g. for a per-user feature toggle), call <code>api.check_key</code> from the SDK — its response includes the data block from <code>/api/v3/keys/check</code>.
        </DocsCallout>
      </DocsSection>

      <DocsSection id="next" title="Next">
        <ul>
          <li><a href="/docs/sdk-key-check">SDK library</a> — what your script actually pastes in.</li>
          <li><a href="/docs/macros/luraph">Luraph macros</a> — what the loader pairs well with at obfuscation time.</li>
          <li><a href="/docs/api#keys">API reference: Key check</a> — the endpoint behind <code>api.check_key</code>.</li>
        </ul>
      </DocsSection>
    </DocsPage>
  )
}
