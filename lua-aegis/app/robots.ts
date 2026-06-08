// - robots.ts — served as /robots.txt by Next.js. docs subdomain = fully open to crawlers.          - \\
// - all other subdomains disallow everything (no public indexing of the dashboard or API).           - \\

import type { MetadataRoute } from 'next'
import { env }                from '@/lib/env'
import { headers }            from 'next/headers'

/**
 * @description generate robots.txt content. docs subdomain allows all crawlers;
 *   everything else disallows to keep dashboard + API pages out of search indexes.
 * @returns {MetadataRoute.Robots}
 */
export default async function robots(): Promise<MetadataRoute.Robots> {

  const h    = await headers()
  const host = h.get('host') ?? ''
  const __docs_host = new URL(env.docs_url).host

  if (host === __docs_host) {
    return {
      rules : [{ userAgent: '*', allow: '/' }],
      sitemap: `${env.docs_url}/sitemap.xml`,
    }
  }

  return {
    rules: [{ userAgent: '*', disallow: '/' }],
  }

}
