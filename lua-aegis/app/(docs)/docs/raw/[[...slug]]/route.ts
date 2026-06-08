// - serves the raw .mdx source for a docs page. used by the right-rail "Copy as Markdown" and "View - \\
// - raw .mdx" actions, AND by the middleware content-negotiation rewrite so curl / AI crawlers       - \\
// - get readable markdown instead of a JS-shell. resolves the slug to                                - \\
// - `app/(docs)/docs/<slug>/page.mdx` on disk, with strict path-traversal protection.               - \\
// -                                                                                                   - \\
// - URLs:                                                                                              - \\
// -   /docs/raw            → app/(docs)/docs/page.mdx           (the landing page)                     - \\
// -   /docs/raw/get-started → app/(docs)/docs/get-started/page.mdx                                     - \\
import { promises as fs } from 'node:fs'
import path               from 'node:path'
import { env }            from '@/lib/env'

// - allow only slug segments that match this regex; rejects anything with traversal or unexpected chars - \\
const __safe_segment = /^[a-z0-9][a-z0-9_-]*$/i

// - root the docs source lives under. resolved relative to process.cwd() which Next.js sets to the    - \\
// - lua-aegis package root in dev AND inside the standalone build (next config outputs there).        - \\
const __docs_root = path.resolve(process.cwd(), 'app', '(docs)', 'docs')

interface route_ctx {
  params: Promise<{ slug?: string[] }>
}

/**
 * @description GET the raw MDX source for a docs page identified by slug segments.
 * @param _req   the incoming request (unused).
 * @param ctx    the route context (with the optional catch-all slug).
 * @returns      the raw .mdx body as text/markdown, or 404 when the page doesn't exist.
 */
export async function GET(_req: Request, ctx: route_ctx) {

  const { slug = [] } = await ctx.params

  // - validate every segment before touching the filesystem. - \\
  for (const seg of slug) {
    if (!__safe_segment.test(seg)) {
      return new Response('not_found', { status: 404 })
    }
  }

  const target = path.join(__docs_root, ...slug, 'page.mdx')

  // - belt + suspenders: even with the regex guard, ensure the resolved path is inside __docs_root. - \\
  // - protects against any future loosening of the segment regex.                                   - \\
  if (!target.startsWith(__docs_root + path.sep) && target !== path.join(__docs_root, 'page.mdx')) {
    return new Response('not_found', { status: 404 })
  }

  // - canonical HTML URL for this page (points at the rendered doc, not the raw endpoint). - \\
  const __html_path = slug.length ? `/docs/${slug.join('/')}` : '/docs'
  const __link      = `<${env.docs_url}${__html_path}>; rel="canonical"`

  try {
    const text = await fs.readFile(target, 'utf-8')
    return new Response(text, {
      status : 200,
      headers: {
        'Content-Type' : 'text/markdown; charset=utf-8',
        'Cache-Control': 'public, max-age=0, must-revalidate',
        'X-Robots-Tag' : 'all',
        'Link'         : __link,
      },
    })
  } catch {
    return new Response('not_found', { status: 404 })
  }
}
