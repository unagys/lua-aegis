// - cross-browser incognito / private-mode detector. companion to the heavier _fingerprint.ts      - \\
// - __detect_private_mode probe; we OR the two signals so a visitor flagged by EITHER source counts. - \\
// -                                                                                                    - \\
// - the engine identifier `feid` reads the length of an error message JS engines produce when you     - \\
// - call .toFixed(-1) — that message has different word counts in V8 (Chromium), SpiderMonkey         - \\
// - (Firefox), JavaScriptCore (Safari). gives us a reliable engine tell without UA sniffing.            - \\
// -                                                                                                     - \\
// - per-engine probes:                                                                                   - \\
// -   Safari       : navigator.storage.getDirectory() throws "unknown transient reason" in private.     - \\
// -                  older Safari falls back to an indexedDB Blob store probe.                           - \\
// -   Chromium     : webkitTemporaryStorage.queryUsageAndQuota — quota cap is 2× JS heap limit in        - \\
// -                  incognito (always smaller than the normal-mode quota).                              - \\
// -   Firefox      : navigator.storage.getDirectory() throws "Security error" in private mode.           - \\
// -                  older Firefox: indexedDB open errors with InvalidStateError.                         - \\
// -   IE           : window.indexedDB === undefined indicates InPrivate.                                  - \\

declare global {
  interface Navigator {
    /** Brave-specific marker that's only present on Brave's chromium fork. */
    brave?: unknown
    /** legacy IE indicator. */
    msSaveBlob?: unknown
    /** chromium-only quota API used by the private-mode probe. */
    webkitTemporaryStorage?: {
      queryUsageAndQuota: (
        ok: (usage: number, quota: number) => void,
        err: (e: unknown) => void,
      ) => void
    }
  }
  interface Performance {
    memory?: { jsHeapSizeLimit?: number }
  }
}

export interface incognito_result {
  browser   : string
  is_private: boolean
}

function __engine_id(): number {
  let id = 0
  try {
    // - intentional: throws RangeError. the message text differs per engine; we use its length. - \\
    parseInt('-1').toFixed(parseInt('-1'))
  } catch (e) {
    id = (e as Error).message.length
  }
  return id
}

async function __safari_probe(): Promise<boolean> {

  // - modern Safari: OPFS api — throws in private mode. - \\
  if (typeof navigator.storage?.getDirectory === 'function') {
    try {
      await navigator.storage.getDirectory()
      return false
    } catch (e) {
      return (e as Error).message.includes('unknown transient reason')
    }
  }
  // - older Safari (13-18): indexedDB Blob store probe. - \\
  return new Promise<boolean>((resolve) => {
    const tmp = String(Math.random())
    const req = indexedDB.open(tmp, 1)
    req.onupgradeneeded = (ev) => {
      const db = (ev.target as IDBOpenDBRequest).result
      try {
        db.createObjectStore('t', { autoIncrement: true }).put(new Blob())
        resolve(false)
      } catch (err) {
        resolve((err as Error).message.includes('are not yet supported'))
      } finally {
        db.close()
        indexedDB.deleteDatabase(tmp)
      }
    }
    req.onerror = () => resolve(false)
  })

}

async function __chromium_probe(): Promise<boolean> {

  // - quota cap is 2× JS heap limit in incognito → always smaller than normal-mode quota. - \\
  return new Promise<boolean>((resolve, reject) => {
    if (!navigator.webkitTemporaryStorage) return resolve(false)
    navigator.webkitTemporaryStorage.queryUsageAndQuota(
      (_usage, quota) => {
        const heap_limit = window?.performance?.memory?.jsHeapSizeLimit ?? 1_073_741_824
        const quota_mib  = Math.round(quota / (1024 * 1024))
        const limit_mib  = Math.round(heap_limit / (1024 * 1024)) * 2
        resolve(quota_mib < limit_mib)
      },
      (e) => reject(e),
    )
  })

}

async function __firefox_probe(): Promise<boolean> {

  if (typeof navigator.storage?.getDirectory === 'function') {
    try {
      await navigator.storage.getDirectory()
      return false
    } catch (e) {
      return (e as Error).message.includes('Security error')
    }
  }
  return new Promise<boolean>((resolve) => {
    const req = indexedDB.open('inPrivate')
    req.onerror = (ev) => {
      if (req.error?.name === 'InvalidStateError') ev.preventDefault()
      resolve(true)
    }
    req.onsuccess = () => {
      indexedDB.deleteDatabase('inPrivate')
      resolve(false)
    }
  })

}

/**
 * @description detect whether the current browser is running in incognito / private mode. uses
 *   per-engine tricks (chromium quota cap, safari OPFS error, firefox security error). returns
 *   `is_private: false` on any unknown engine or detection failure — fail-open so legitimate
 *   visitors aren't blocked by detector bugs.
 * @returns {Promise<incognito_result>}
 */
export async function detect_incognito(): Promise<incognito_result> {

  const id = __engine_id()
  let browser = 'Unknown'

  try {
    // Safari (JavaScriptCore — engine ids 43 / 44 depending on Safari version)
    if (id === 44 || id === 43) {
      browser = 'Safari'
      return { browser, is_private: await __safari_probe() }
    }

    // Chromium family (V8 — engine id 51)
    if (id === 51) {
      const ua = navigator.userAgent
      if      (navigator.brave !== undefined) browser = 'Brave'
      else if (/Edg\//.test(ua))              browser = 'Edge'
      else if (/OPR\//.test(ua))              browser = 'Opera'
      else if (/Chrome\//.test(ua))           browser = 'Chrome'
      else                                    browser = 'Chromium'
      return { browser, is_private: await __chromium_probe() }
    }

    // Firefox (SpiderMonkey — engine id 25)
    if (id === 25) {
      browser = 'Firefox'
      return { browser, is_private: await __firefox_probe() }
    }

    // legacy IE
    if (navigator.msSaveBlob !== undefined) {
      browser = 'Internet Explorer'
      return { browser, is_private: typeof window.indexedDB === 'undefined' }
    }
  } catch { /* fail-open below */ }

  return { browser, is_private: false }

}
