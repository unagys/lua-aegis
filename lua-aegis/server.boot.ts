import { loadEnvConfig } from '@next/env'

loadEnvConfig(process.cwd(), process.env.NODE_ENV !== 'production')

import('./server').catch((err) => {

  console.error(err)
  process.exit(1)

})
