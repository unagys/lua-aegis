import assert                       from 'node:assert/strict'
import test                         from 'node:test'
import { readFile }                 from 'node:fs/promises'
import { fileURLToPath }            from 'node:url'
import { dirname, resolve }         from 'node:path'
import { evaluate_origin }          from '@core/security/userscript_defense'
import { check_provider_link_host } from '@core/integrations/rewards/link_host'

const __test_dir = dirname(fileURLToPath(import.meta.url))
const __root     = resolve(__test_dir, '..')

async function source(path: string): Promise<string> {

  return readFile(resolve(__root, path), 'utf8')

}

test('provider host validation accepts every official Shrtfly short-link domain', () => {

  const hosts = [

    'shrtfly.com',
    'stfly.biz',
    'stfly.vip',
    'shrtslug.biz',
    'stly.link',
    'stfly.cc',
    'shrtlk.click',
    'srtslug.biz',

  ]

  for (const host of hosts) {
    assert.deepEqual(check_provider_link_host('Shrtfly', `https://${host}/example`), { ok: true })
  }

  assert.deepEqual(check_provider_link_host('Shrtfly', 'https://go.shrtslug.biz/example'), { ok: true })

})

test('provider host validation accepts the ShrinkEarn short-link domain', () => {

  assert.deepEqual(check_provider_link_host('ShrinkEarn', 'https://tpi.li/example'), { ok: true })
  assert.deepEqual(check_provider_link_host('ShrinkEarn', 'https://go.tpi.li/example'), { ok: true })

})

test('provider host validation still rejects lookalikes and unsafe urls', () => {

  const lookalikes = [

    ['Shrtfly', 'https://shrtslug.biz.example.com/example'],
    ['Shrtfly', 'https://notshrtslug.biz/example'],
    ['Shrtfly', 'https://shrtslug.biz@evil.example/example'],
    ['ShrinkEarn', 'https://tpi.li.example.com/example'],
    ['ShrinkEarn', 'https://nottpi.li/example'],

  ] as const

  for (const [provider, url] of lookalikes) {
    const result = check_provider_link_host(provider, url)

    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.reason, 'host_mismatch')
  }

  const unsafe    = check_provider_link_host('Shrtfly', 'javascript:alert(1)')
  const malformed = check_provider_link_host('ShrinkEarn', 'not a url')

  assert.equal(unsafe.ok, false)
  if (!unsafe.ok) assert.equal(unsafe.reason, 'not_http')
  assert.equal(malformed.ok, false)
  if (!malformed.ok) assert.equal(malformed.reason, 'unparseable')

})

test('Shrtfly accepts its new-context completion without relaxing known-unlocker blocking', () => {
  const completed = evaluate_origin({
    sfs              : 'none',
    referer          : '',
    provider         : 'Shrtfly',
    is_trust_redirect: true,
  })
  const bypassed  = evaluate_origin({
    sfs              : 'none',
    referer          : 'https://izen.lol/unlock',
    provider         : 'Shrtfly',
    is_trust_redirect: true,
  })
  const in_page   = evaluate_origin({
    sfs              : 'same-origin',
    referer          : 'https://luaegis.net/ad-reward/example',
    provider         : 'Shrtfly',
    is_trust_redirect: true,
  })

  assert.equal(completed.tier1, false)
  assert.equal(bypassed.tier1, true)
  assert.equal(bypassed.is_bypass, true)
  assert.equal(in_page.tier1, true)
})

test('trust-only callbacks fail closed when browser provenance is absent', () => {
  const verdict = evaluate_origin({
    sfs              : '',
    referer          : '',
    provider         : 'LootLabs',
    is_trust_redirect: true,
  })

  assert.equal(verdict.sfs_absent, true)
  assert.equal(verdict.tier1, true)
})

test('trust-only attestation is fail-closed when disabled, missing, or unavailable', async () => {
  const defense = await source('core/security/userscript_defense.ts')
  const section = defense.slice(
    defense.indexOf("probe_id: 'sv-step-issued'"),
    defense.indexOf("probe_id: 'sv-provider-origin'"),
  )

  assert.match(section, /triggered = is_trust_redirect === true/)
  assert.match(section, /triggered = is_trust_redirect === true \|\| attest_strict\(\)/)
})

test('Linkvertise consumes its short-lived proof before signal work and completion persistence', async () => {
  const controller = await source('controller/v3/rewards/v3.rewards_public.controller.ts')
  const callback_at = controller.indexOf('export async function handle_callback_opaque')
  const postback_at = controller.indexOf('export async function handle_postback', callback_at)
  const callback    = controller.slice(callback_at, postback_at)

  const idempotency_at = callback.indexOf('reward_completions.completion_exists')
  const early_at       = callback.indexOf('const __early_verify')
  const unavailable_at = callback.indexOf("if (__early_verify?.status === 'unavailable')")
  const rejected_at    = callback.indexOf("if (__early_verify?.status === 'rejected')")
  const signals_at     = callback.indexOf('await evaluate_signals')
  const completion_at  = callback.indexOf('await reward_completions.completion_insert')

  assert.ok(idempotency_at >= 0)
  assert.ok(early_at > idempotency_at)
  assert.ok(unavailable_at > early_at)
  assert.ok(rejected_at > unavailable_at)
  assert.ok(signals_at > rejected_at)
  assert.ok(completion_at > signals_at)
  assert.match(callback, /cp\.provider === 'Linkvertise'/)
})

test('provider callbacks serialize one-time proof consumption before verification', async () => {
  const controller  = await source('controller/v3/rewards/v3.rewards_public.controller.ts')
  const callback_at = controller.indexOf('export async function handle_callback_opaque')
  const postback_at = controller.indexOf('export async function handle_postback', callback_at)
  const callback    = controller.slice(callback_at, postback_at)

  const first_idempotency_at  = callback.indexOf('reward_completions.completion_exists')
  const gate_at               = callback.indexOf('callback_gate_acquire')
  const wait_at               = callback.indexOf('callback_gate_wait')
  const second_idempotency_at = callback.indexOf('reward_completions.completion_exists', gate_at)
  const verify_at             = callback.indexOf('const __early_verify')

  assert.ok(gate_at > first_idempotency_at)
  assert.ok(wait_at > gate_at)
  assert.ok(second_idempotency_at > gate_at)
  assert.ok(verify_at > second_idempotency_at)
  assert.match(callback, /callback_gate_release/)
})

test('Linkvertise checkpoint copy requires a Target-Link for Anti-Bypass', async () => {
  const modal = await source('app/(dashboard)/rewards/elements/edit_checkpoint_modal.tsx')
  const panel = modal.slice(modal.indexOf('Linkvertise: {'), modal.indexOf("'Work.ink': {"))

  assert.match(panel, /Target-Link/)
  assert.match(panel, /Paste-Links cannot be verified/)
})
