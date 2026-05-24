// - /docs/macros/luraph — real Luraph macro reference. names come straight from Luraph's macrosdk repo - \\
// - (https://github.com/Luraph/macrosdk). dashboard tier names cross-checked against v14 docs.          - \\
import { DocsHero }      from '@/components/docs/docs_hero'
import { DocsPage }      from '@/components/docs/docs_page'
import { DocsSection }   from '@/components/docs/docs_section'
import { DocsCode }      from '@/components/docs/docs_code'
import { DocsCallout }   from '@/components/docs/docs_callout'
import { DocsTable }     from '@/components/docs/docs_table'

export default function LuraphMacrosPage() {
  return (
    <DocsPage>
      <DocsHero
        eyebrow ="Roblox Tooling"
        title   ="Luraph macros"
        subtitle="The real LPH_* macros from Luraph's own SDK. What each one does, when to use it, and the gotchas we've burned ourselves on."
      />

      <DocsSection id="overview" title="What macros are">
        <p>
          Luraph macros are compile-time hints recognised by Luraph's obfuscator. You sprinkle them across your source; at build time, Luraph rewrites the wrapped functions / values according to the macro. At runtime (when the obfuscated script is loaded), the macros are gone — the rewriter has already done its work.
        </p>

        <DocsCallout variant="info" title="Where the canonical list lives">
          The authoritative source is Luraph's <a href="https://github.com/Luraph/macrosdk" target="_blank" rel="noopener noreferrer">macrosdk repo</a> (<code>luraphsdk.lua</code>). Anything not listed there is third-party folklore. The dashboard tier names below come from Luraph's v14 docs.
        </DocsCallout>
      </DocsSection>

      <DocsSection id="string-and-number" title="String and number encryption">
        <p>
          Hide constants that an attacker would otherwise <code>grep</code> for. Decrypted at runtime via tiny helper functions Luraph inlines.
        </p>

        <DocsCode
          lang ="lua"
          label="LPH_ENCSTR / LPH_ENCNUM"
          code ={`local SECRET = LPH_ENCSTR("super-secret-string")    -- constant only
local OFFSET = LPH_ENCNUM(0xDEADBEEF)                -- constant only

-- ❌ does NOT work: argument must be a literal at compile time
local x = LPH_ENCSTR(some_variable)                  -- build error`}
        />

        <DocsTable
          rows={[
            { name: 'LPH_ENCSTR(str)', type: 'macro', description: 'Encrypts a constant string. Aliases: <code>LPH_STRENC</code>.' },
            { name: 'LPH_ENCNUM(n)',   type: 'macro', description: 'Encrypts a constant number (int or double). Aliases: <code>LPH_NUMENC</code>.' },
          ]}
        />

        <DocsCallout variant="tip">
          Wrap every URL, license key, server-side magic number, and error string. Cost is near-zero; the security gain is large for the cheapest grep-resistant defence you can apply.
        </DocsCallout>
      </DocsSection>

      <DocsSection id="encfunc" title="Function encryption (LPH_ENCFUNC)">
        <p>
          The heaviest protection Luraph ships. The wrapped function (and everything inside it) is encrypted with 256-bit crypto. Decryption needs a runtime-supplied key — typically derived from your server's auth response, so a leaked script blob is dead without the key.
        </p>

        <DocsCode
          lang ="lua"
          label="LPH_ENCFUNC pattern"
          code ={`-- compile-time key: any 64-char hex literal. it must NOT appear anywhere else in the source.
local ENC_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

-- decryption key comes from your server at runtime.
local function load_protected(dec_key)
  return LPH_ENCFUNC(
    function()
      -- your sensitive logic
      do_the_thing()
    end,
    ENC_KEY,
    dec_key
  )
end`}
        />

        <DocsTable
          rows={[
            { name: 'fn',     type: 'function', required: true, description: 'Inline anonymous function. Variable references do not compile.' },
            { name: 'encKey', type: 'string (64-hex)', required: true, description: 'Compile-time key. Must be unique to this <code>LPH_ENCFUNC</code> call (no duplicates anywhere in the source).' },
            { name: 'decKey', type: 'string', required: true, description: 'Runtime key. Typically fetched from your auth server after a successful key check.' },
          ]}
        />

        <DocsCallout variant="warn" title="Build fails on duplicate encKey">
          If <code>ENC_KEY</code> shows up elsewhere in the source (e.g. you log it), Luraph rejects the build. Treat <code>encKey</code> as the literal you only type once.
        </DocsCallout>
      </DocsSection>

      <DocsSection id="no-virtualize" title="LPH_NO_VIRTUALIZE / LPH_JIT">
        <p>
          By default Luraph virtualises every function — translates the bytecode to a custom opcode set + executes it through an interpreter. Great for security, lousy for throughput. For hot paths (<code>RenderStepped</code>, <code>__namecall</code> hooks, ID lookup loops), opt out:
        </p>

        <DocsCode
          lang ="lua"
          label="hot loop"
          code ={`local on_step = LPH_NO_VIRTUALIZE(function(dt)
  -- runs ~60×/sec; virtualised would cost 10–40× more
  update_hud(dt)
  cull_distant_parts()
end)
RunService.RenderStepped:Connect(on_step)

-- LPH_JIT is the heavier native-compile path; pick it when you need raw speed.
local heavy = LPH_JIT(function() ... end)`}
        />

        <DocsTable
          rows={[
            { name: 'LPH_NO_VIRTUALIZE(fn)', type: 'macro', description: 'Compile <code>fn</code> natively. Keeps the rest of Luraph\'s protections (string enc, control flow) but skips the VM.' },
            { name: 'LPH_JIT(fn)',           type: 'macro', description: 'Heavier native-compile pass. Use when you need max throughput. Alias: <code>LPH_JIT_MAX</code>.' },
          ]}
        />

        <DocsCallout variant="warn" title="Inline only">
          Like <code>LPH_ENCFUNC</code>, these macros need an inline <code>function() … end</code>. Passing a function variable triggers a build error. Also: non-virtualised code runs on vanilla Lua syntax rules — Luraph extensions are off, and the standard register / local limits apply inside the block.
        </DocsCallout>
      </DocsSection>

      <DocsSection id="no-upvalues" title="LPH_NO_UPVALUES">
        <p>
          Virtualised functions carry a bunch of upvalues by default (the VM state). Some sandboxed environments / certain <code>getfenv</code> consumers choke on that. <code>LPH_NO_UPVALUES</code> wraps the function in a zero-upvalue proxy.
        </p>

        <DocsCode
          lang ="lua"
          label="upvalue-sensitive consumer"
          code ={`-- some sandbox check elsewhere fails on functions with > 0 upvalues
local clean_entry = LPH_NO_UPVALUES(function(arg)
  return run_main(arg)
end)`}
        />

        <DocsCallout variant="info">
          Requires the runtime to expose <code>setfenv</code>/<code>getfenv</code>. Works on Lua 5.1 and Luau; not on environments where these are stripped.
        </DocsCallout>
      </DocsSection>

      <DocsSection id="obfuscated" title="LPH_OBFUSCATED + dev-only branches">
        <p>
          A compile-time boolean — <code>true</code> when Luraph is obfuscating, otherwise <code>false</code>/absent. Luraph folds the dead branch and dead-code-eliminates everything inside it. Perfect for debug shims:
        </p>

        <DocsCode
          lang ="lua"
          label="dev shims that vanish in prod"
          code ={`if not LPH_OBFUSCATED then
  -- only runs in dev (unobfuscated). disappears entirely from the shipped script.
  function LPH_ENCSTR(s) return s end
  function LPH_ENCNUM(n) return n end
  function LPH_NO_VIRTUALIZE(f) return f end
  function LPH_CRASH() error("crash") end
end

-- now the rest of the file uses LPH_* freely; it works in both modes.
local API = LPH_ENCSTR("https://api.luaegis.net")`}
        />

        <DocsCallout variant="tip" title="Always-required pattern">
          Without the shim block, your unobfuscated dev script throws on every <code>LPH_*</code> call. Luraph has an official shim file too — see <a href="https://github.com/Luraph/macrosdk" target="_blank" rel="noopener noreferrer">macrosdk/luraphsdk.lua</a>.
        </DocsCallout>
      </DocsSection>

      <DocsSection id="crash" title="LPH_CRASH">
        <p>
          Hard-exits the script environment safely. Prefer it over <code>error("…")</code> or <code>while true do end</code> inside whitelist / HWID checks: it leaks no message string, it can't be <code>pcall</code>-bypassed, and it doesn't lock the executor up in a spin.
        </p>

        <DocsCode
          lang ="lua"
          label="hwid check"
          code ={`local valid, _reason = api.check_key(stored_key)
if not valid then
  LPH_CRASH()             -- attacker gets nothing useful
end`}
        />
      </DocsSection>

      <DocsSection id="dashboard-tiers" title="Dashboard option tiers (v14)">
        <p>
          The build dashboard exposes these settings on top of the macros. They apply to the whole script; macros let you override per-function.
        </p>

        <DocsTable
          caption="v14 dashboard options"
          rows={[
            { name: 'Virtualization',       type: 'core', description: 'Translate bytecode to a custom opcode set + interpreter loop. Highest secrecy. Default on.' },
            { name: 'Control Flow',         type: 'tier', description: 'Scramble basic-block ordering with a nested dispatcher. Static traces no longer follow original logic.' },
            { name: 'Constant Encryption',  type: 'tier', description: 'XOR-pack string / number constants; decode lazily at use site.' },
            { name: 'Mutations',            type: 'tier', description: 'Strip / randomise metadata + insert dead code and nil-filled decoys.' },
            { name: 'VM Compression',       type: 'premium', description: 'Up to ~50% size reduction. Premium plan.' },
            { name: 'Anti-Tamper',          type: 'tier', description: 'Runtime integrity checks; halt on detected modification or decompile attempt.' },
            { name: 'FFI Library',          type: 'perf', description: 'Enable the FFI standard library inside virtualised code. Speed boost, less portability.' },
            { name: 'Hardcode Globals',     type: 'perf', description: 'Inline well-known globals at build time. Trade flexibility for speed.' },
            { name: 'Static Environment',   type: 'perf', description: 'Disallow runtime env mutation. Speed boost; will break scripts that re-assign <code>game</code>, <code>workspace</code>, etc.' },
          ]}
        />

        <DocsCallout variant="tip" title="Sensible default for a Lua Aegis loader">
          Virtualization ON, Control Flow ON (tier 2), Constant Encryption ON, Mutations ON, Anti-Tamper ON. Leave FFI / Hardcode Globals / Static Environment off until you've benchmarked. <code>LPH_NO_VIRTUALIZE</code> the per-frame loop. <code>LPH_ENCFUNC</code> the auth handshake.
        </DocsCallout>
      </DocsSection>

      <DocsSection id="pitfalls" title="Common pitfalls">
        <ul>
          <li>Passing a function <strong>variable</strong> to <code>LPH_NO_VIRTUALIZE</code> / <code>LPH_JIT</code> / <code>LPH_ENCFUNC</code> — must be an inline <code>function() … end</code>.</li>
          <li><code>LPH_ENCFUNC</code> build fails because the literal <code>encKey</code> appears elsewhere (a log line, a comment, a duplicated paste).</li>
          <li><code>LPH_NO_VIRTUALIZE</code> blocks throwing &quot;weird&quot; syntax errors — you're back on vanilla Lua syntax rules + register limits inside that block.</li>
          <li>An unobfuscated dev run throwing on undefined <code>LPH_*</code> — fix with the <code>if not LPH_OBFUSCATED then</code> shim block.</li>
          <li>Some sandbox check failing on virtualised code that has too many upvalues — wrap the entry function in <code>LPH_NO_UPVALUES</code>.</li>
          <li>Toggling FFI / Static Environment / Hardcode Globals all at once when debugging — change one at a time so you know what regressed.</li>
        </ul>
      </DocsSection>
    </DocsPage>
  )
}
