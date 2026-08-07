import assert            from 'node:assert/strict'
import { readFile }      from 'node:fs/promises'
import test              from 'node:test'
import { fileURLToPath } from 'node:url'

const __config_path = fileURLToPath(new URL('../app/(dashboard)/rewards/elements/invite_rewards_config.tsx', import.meta.url))
const __overview_path = fileURLToPath(new URL('../app/(dashboard)/rewards/elements/invite_rewards_overview.tsx', import.meta.url))
const __page_path = fileURLToPath(new URL('../app/(dashboard)/rewards/invite/page.tsx', import.meta.url))
const __public_path = fileURLToPath(new URL('../app/invite/[slug]/invite.client.tsx', import.meta.url))
const __controller_path = fileURLToPath(new URL('../controller/v3/invites/v3.invite_config.controller.ts', import.meta.url))

test('Invite Rewards setup derives Discord readiness from the project panel', async () => {

  const source = await readFile(__config_path, 'utf8')

  assert.match(source, /panel_target\s+: panel_target/)
  assert.match(source, /isDisabled=\{!panel_ready\}/)
  assert.match(source, /Project panel connected/)
  assert.match(source, /Project panel required/)
  assert.doesNotMatch(source, /Invite channel ID/)
  assert.doesNotMatch(source, /invite_channel_id\s*:/)

})

test('cash setup uses ISO major units and validates the payout limit before submission', async () => {

  const source = await readFile(__config_path, 'utf8')
  const validation_at = source.indexOf("if (cash_errors.reward || cash_errors.budget) return")
  const request_at    = source.indexOf('await csrf_fetch', validation_at)

  assert.match(source, /invite_currency_options\(\)/)
  assert.match(source, /invite_currency_major_to_minor\(cash_reward, cfg\.cash_currency_code\)/)
  assert.match(source, /invite_currency_major_to_minor\(cash_budget, cfg\.cash_currency_code\)/)
  assert.match(source, /Maximum total payout/)
  assert.match(source, /Maximum total payout must cover at least one reward\./)
  assert.ok(validation_at >= 0)
  assert.ok(request_at > validation_at)
  assert.doesNotMatch(source, /minor units/)

})

test('advanced settings replace the former Overview and Settings split', async () => {

  const source = await readFile(__config_path, 'utf8')

  assert.match(source, /<Accordion/)
  assert.match(source, /Advanced settings/)
  assert.doesNotMatch(source, /defaultSelectedKey="overview"/)
  assert.doesNotMatch(source, /<Tabs\.Tab id="settings">/)

})

test('cash overview formats stored integers with their ISO currency', async () => {

  const source = await readFile(__overview_path, 'utf8')

  assert.match(source, /invite_currency_format_minor/)
  assert.match(source, /r\.currency_code \?\? currency_code/)
  assert.match(source, /p\.currency_code \?\? currency_code/)
  assert.match(source, /economy_amount\(u\.balance, is_cash, currency_code\)/)

})

test('cash currency is validated and locked from immutable distribution history', async () => {

  const source = await readFile(__controller_path, 'utf8')

  assert.match(source, /cash_currency_code\s+: z\.string\(\)/)
  assert.match(source, /invite_currency_codes\(\)\.includes\(value\)/)
  assert.match(source, /invite_cash_distribution_exists\(project\.id\)/)
  assert.match(source, /'CASH_CURRENCY_LOCKED'/)
  assert.match(source, /'INVALID_CASH_RATE'/)
  assert.match(source, /'INVALID_CASH_BUDGET'/)

})

test('project and public invite surfaces format cash using the stored ISO code', async () => {

  const [page, public_page] = await Promise.all([
    readFile(__page_path, 'utf8'),
    readFile(__public_path, 'utf8'),
  ])

  assert.match(page, /invite_currency_format_minor\(c\.rate_per_invite, c\.cash_currency_code\)/)
  assert.match(page, /distributed_text\(c\.budget_spent, c\.reward_type, c\.cash_currency_code\)/)
  assert.match(public_page, /invite_currency_format_minor\(amount, cash_currency_code\)/)
  assert.match(public_page, /invite_currency_format_minor\(wallet\.balance, cash_currency_code\)/)
  assert.doesNotMatch(page, /rate_per_invite\}¢/)

})
