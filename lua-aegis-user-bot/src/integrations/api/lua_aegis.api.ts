// - barrel — `import * as aegis from '@integrations/api/lua_aegis.api'` keeps every existing call    - \\
// -  site working after the per-endpoint split. each endpoint lives in its own file under api/<area>/  - \\
// -  <area>.<action>.ts; this file just re-exports the public surface.                                 - \\
// - shared http + envelope live in _http.ts. when you add a new endpoint, create the file under the   - \\
// -  matching folder, then add a `export * from '...'` line here.                                      - \\

// !!! shared infra !!! \\
export * from './_http'

// !!! /me !!! \\
export * from './me/me.account'
export * from './me/me.projects'

// !!! /users — v3 redesign !!! \\
export * from './users/user.create'
export * from './users/user.bulk'
export * from './users/user.update'
export * from './users/user.delete'
export * from './users/user.list'
export * from './users/user.get'
export * from './users/user.keys'
export * from './users/user.get_sessions'
export * from './users/user.sessions'
export * from './users/user.stats'
export * from './users/user.shutdown'
export * from './users/user.message'
export * from './users/user.reset_hwid'
export * from './users/user.redeem'
export * from './users/user.ban'
export * from './users/user.unban'

// !!! /keys !!! \\
export * from './keys/key.bulk_generate'

// !!! /sessions !!! \\
export * from './sessions/session.shutdown'
export * from './sessions/session.message'

// !!! /projects (per-project add-ons) !!! \\
export * from './projects/project.analytics'
export * from './projects/project.webhooks_get'
export * from './projects/project.webhooks_update'

// !!! /invites (invite rewards attribution) !!! \\
export * from './invites/invite.attribute'
export * from './invites/invite.reverse'
