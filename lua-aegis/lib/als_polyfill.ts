// - ensure globalThis.AsyncLocalStorage exists before any Next.js server module loads - \\
// - running the custom server via tsx can evaluate Next's app-render storage modules  - \\
// - before Next installs this global, which throws the "AsyncLocalStorage accessed in - \\
// - runtime where it is not available" invariant. set it here and import this first.  - \\

import { AsyncLocalStorage } from 'node:async_hooks'

const __g = globalThis as { AsyncLocalStorage?: unknown }

if (typeof __g.AsyncLocalStorage === 'undefined') __g.AsyncLocalStorage = AsyncLocalStorage
