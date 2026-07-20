import assert                               from 'node:assert/strict'
import test                                 from 'node:test'
import { has_workspace_permission }         from '@/lib/workspace_permissions'
import { plan_collaborators_cap }           from '@/lib/plan_limits'
import { create_workspace_invitation_token,
         hash_workspace_invitation_token }  from '@core/security/workspace_invitation'
import { workspace_owner_summary }          from '@core/database/dal/workspaces'
import type { workspace_context,
              workspace_permission }        from '@/models'

function context(input: Partial<workspace_context> = {}): workspace_context {
  return {
    actor_id   : '00000000-0000-4000-8000-000000000001',
    owner_id   : '00000000-0000-4000-8000-000000000002',
    owner_name : 'Workspace',
    owner_email: 'owner@example.com',
    plan       : 'pro',
    is_owner   : false,
    scope_type : 'account',
    project_ids: [],
    permissions: [],
    ...input,
  }
}

test('owner access is implicit for every workspace permission', () => {
  const permissions: workspace_permission[] = [
    'projects_manage', 'scripts_manage', 'users_manage', 'keys_manage',
    'rewards_manage', 'integrations_manage', 'analytics_view', 'audit_view',
    'executions_clear',
  ]
  for (const permission of permissions) {
    const owner = context({ is_owner: true })
    assert.equal(has_workspace_permission(owner.is_owner, owner.permissions, permission), true)
  }
})

test('the implicit owner workspace does not depend on membership rows', () => {
  const summary = workspace_owner_summary({
    id      : '00000000-0000-4000-8000-000000000001',
    username: 'Owner',
    email   : 'owner@example.com',
    plan    : 'max',
    avatar           : null,
    discord_id       : null,
    custom_avatar_url: null,
  })
  // - avatar_url is a resolved (env-dependent) url, so assert it is a non-empty string separately. - \\
  const { avatar_url, ...rest } = summary
  assert.deepEqual(rest, {
    owner_id   : '00000000-0000-4000-8000-000000000001',
    owner_name : 'Owner',
    owner_email: 'owner@example.com',
    plan       : 'max',
    is_owner   : true,
  })
  assert.equal(typeof avatar_url, 'string')
  assert.ok(avatar_url.length > 0)
})

test('manage capabilities imply their matching view capability only', () => {
  const pairs: [workspace_permission, workspace_permission][] = [
    ['projects_manage', 'projects_view'],
    ['scripts_manage', 'scripts_view'],
    ['users_manage', 'users_view'],
    ['keys_manage', 'keys_view'],
    ['rewards_manage', 'rewards_view'],
    ['integrations_manage', 'integrations_view'],
  ]
  for (const [manage, view] of pairs) {
    const member = context({ permissions: [manage] })
    assert.equal(has_workspace_permission(member.is_owner, member.permissions, view), true)
    const viewer = context({ permissions: [view] })
    assert.equal(has_workspace_permission(viewer.is_owner, viewer.permissions, manage), false)
  }
})

test('collaborator plan seat caps match the product matrix', () => {
  assert.equal(plan_collaborators_cap('free'), 0)
  assert.equal(plan_collaborators_cap('starter'), 1)
  assert.equal(plan_collaborators_cap('pro'), 5)
  assert.equal(plan_collaborators_cap('pro_plus'), 15)
  assert.equal(plan_collaborators_cap('max'), Infinity)
})

test('invitation tokens are random and only stable after hashing', () => {
  const first  = create_workspace_invitation_token()
  const second = create_workspace_invitation_token()
  assert.notEqual(first, second)
  assert.equal(hash_workspace_invitation_token(first), hash_workspace_invitation_token(first))
  assert.notEqual(hash_workspace_invitation_token(first), hash_workspace_invitation_token(second))
  assert.match(hash_workspace_invitation_token(first), /^[a-f0-9]{64}$/)
})
