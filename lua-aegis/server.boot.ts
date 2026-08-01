import { loadEnvConfig } from '@next/env'

loadEnvConfig(process.cwd(), process.env.NODE_ENV !== 'production')

// - only this boot path installs the WebSocket upgrade handler. route code reads the flag at request - \
// - time and withholds ws_token when the app runs through plain next dev / next start.                 - \
process.env.LUA_AEGIS_WS_ENABLED = '1'

import('./server').catch((err) => {

  console.error(err)
  process.exit(1)

})
