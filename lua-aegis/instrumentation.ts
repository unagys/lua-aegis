// - Next.js global server-error net. onRequestError fires for every UNHANDLED error in App Router     - \\
// - route handlers, server components + server actions across the whole app — one hook covers all of   - \\
// - the backend (API v3/v4/v9, dashboard server-side). routes that CATCH their own errors and return   - \\
// - err_response(...) don't bubble here (by design) — those use targeted debug_event() calls instead.  - \\
// -                                                                                                     - \\
// - dynamic import keeps ioredis / the observability graph out of the instrumentation register path     - \\
// - (which can also load in the edge runtime); onRequestError itself runs in the node runtime.          - \\

interface __req_meta { path?: string, method?: string }
interface __err_ctx  { routerKind?: string, routePath?: string, routeType?: string, renderSource?: string }

/**
 * @description Next.js instrumentation hook: report unhandled server errors to the debug layer
 *   (Redis + owner DM). never throws — a failure here must not mask the original error.
 * @param {unknown} err - the thrown error
 * @param {__req_meta} request - request metadata (path, method)
 * @param {__err_ctx} context - Next routing context
 * @returns {Promise<void>}
 */
export async function onRequestError(err: unknown, request: __req_meta, context: __err_ctx): Promise<void> {

  try {
    const { debug_event } = await import('@core/observability/debug_event')
    const __e = err instanceof Error ? err : null
    const __path = request?.path?.split('?', 1)[0]
    debug_event({
      severity: 'error',
      domain  : 'api',
      event   : 'unhandled',
      message : __e?.message ?? 'unhandled server error',
      endpoint: __path,
      code    : context?.routeType,
      context : {
        method     : request?.method,
        router_kind: context?.routerKind,
        route_path : context?.routePath,
        render_src : context?.renderSource,
        stack      : typeof __e?.stack === 'string' ? __e.stack.slice(0, 4000) : undefined,
      },
    })
  } catch {
    // - instrumentation must never throw. - \\
  }

}
