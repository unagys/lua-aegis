import assert            from 'node:assert/strict'
import test              from 'node:test'
import { readFile }      from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

async function source(path: string): Promise<string> {

  return readFile(fileURLToPath(new URL(`../${path}`, import.meta.url)), 'utf8')

}

test('project panel resolver selects the newest valid target deterministically', async () => {

  const dal       = await source('core/database/dal/bot_guild_panels.ts')
  const resolver  = dal.slice(dal.indexOf('export async function bot_guild_panel_target_for_project'), dal.indexOf('/**', dal.indexOf('export async function bot_guild_panel_target_for_project') + 40))
  const project_at = resolver.indexOf(".eq('project_uuid', project_uuid)")
  const guild_at   = resolver.indexOf(".neq('guild_id', '')")
  const channel_at = resolver.indexOf(".neq('channel_id', '')")
  const updated_at = resolver.indexOf(".order('updated_at', { ascending: false })")
  const id_at      = resolver.indexOf(".order('id', { ascending: false })")
  const limit_at   = resolver.indexOf('.limit(1)')
  const valid_at   = resolver.indexOf('if (!target?.guild_id?.trim() || !target.channel_id?.trim()) return null')

  assert.ok(project_at >= 0)
  assert.ok(guild_at > project_at)
  assert.ok(channel_at > guild_at)
  assert.ok(updated_at > channel_at)
  assert.ok(id_at > updated_at)
  assert.ok(limit_at > id_at)
  assert.ok(valid_at > limit_at)
  assert.match(resolver, /return \{ guild_id: target\.guild_id, channel_id: target\.channel_id \}/)

})

test('invite config exposes panel readiness and blocks enabled programs without a panel', async () => {

  const controller = await source('controller/v3/invites/v3.invite_config.controller.ts')
  const schema      = controller.slice(controller.indexOf('const __config_schema'), controller.indexOf('const __payout_settle_schema'))
  const guard_at    = controller.indexOf('if (__enabled && !panel_target)')
  const save_at     = controller.indexOf('const saved = await invite_config_upsert')

  assert.doesNotMatch(schema, /invite_channel_id/)
  assert.match(controller, /panel_target\s+: target_status/g)
  assert.ok(guard_at >= 0)
  assert.ok(save_at > guard_at)
  assert.match(controller.slice(guard_at, save_at), /models\.err_response\('Set up a project panel before enabling Invite Rewards', 'PROJECT_PANEL_REQUIRED'\)/)

})

test('public invite creation preserves personal links and derives new links only from project panels', async () => {

  const controller = await source('controller/v3/invites/v3.invite_public.controller.ts')
  const link_handler = controller.slice(controller.indexOf('export async function handle_invite_link'), controller.indexOf('const __redeem_schema'))
  const existing_at  = link_handler.indexOf('const existing = await invite_link_get')
  const target_at    = link_handler.indexOf('await bot_guild_panel_target_for_project(cfg.project_id)')

  assert.ok(existing_at >= 0)
  assert.ok(target_at > existing_at)
  assert.doesNotMatch(link_handler, /bot_guild_configs|invite_channel_id|panel_channel_id/)
  assert.match(link_handler, /invite_link_upsert\(\{ invite_code: code, project_id: cfg\.project_id, guild_id: target\.guild_id/)

})
