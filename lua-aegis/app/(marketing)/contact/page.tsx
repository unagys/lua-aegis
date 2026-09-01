import type { Metadata }         from 'next'
import { MarketingResourcePage } from '@/components/marketing/resource_page'
import { __contact_resource }    from '@/lib/marketing_resource_content'

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const unstable_instant = false;

export const metadata: Metadata = {
  title      : 'Contact',
  description: 'Contact ATOMIC LANCAR JAYA, the registered business operating Lua Aegis, for product, billing, or account support.',
  alternates : { canonical: 'https://luaegis.net/contact' },
}

/**
 * @description /contact public support page on the marketing surface.
 * @returns {JSX.Element}
 */
export default function ContactPage() {

  return <MarketingResourcePage page={__contact_resource} />

}
