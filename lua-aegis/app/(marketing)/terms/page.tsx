import type { Metadata }           from 'next'
import { MarketingLegalShell }     from '@/components/marketing/legal_shell'
import { __terms_doc }             from '@/lib/legal_content'

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const unstable_instant = false;

export const metadata: Metadata = {
  title      : 'Terms of Service — Lua Aegis',
  description: 'The terms that govern your use of Lua Aegis — accounts, plans, acceptable use, and your rights.',
}

/**
 * @description /terms — the Terms of Service legal page on the marketing surface.
 * @returns {JSX.Element}
 */
export default function TermsPage() {

  return <MarketingLegalShell doc={__terms_doc} />

}
