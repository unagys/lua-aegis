// - barrel — `import * as aegis from '@integrations/api/aegis.api'` keeps every existing call site   - \\
// -  working after the per-endpoint split. each endpoint lives in its own file under api/<area>/       - \\
// -  <area>.<action>.ts; this file just re-exports the public surface. shared http + auth live in      - \\
// -  _http.ts. when you add a new endpoint, create the file under the matching folder, then add a      - \\
// -  `export * from '...'` line here.                                                                   - \\

// !!! shared infra !!! \\
export * from './_http'

// !!! invite codes !!! \\
export * from './invite/invite.generate'
export * from './invite/invite.generate_batch'

// !!! license keys !!! \\
export * from './keys/key.generate'
export * from './keys/key.revoke'

// !!! health !!! \\
export * from './health/health.ping'

// !!! accounts (platform admin) !!! \\
export * from './accounts/account.get'
export * from './accounts/account.list'
export * from './accounts/account.setplan'
export * from './accounts/account.ban'
export * from './accounts/account.unban'
