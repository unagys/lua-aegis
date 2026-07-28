import type { Metadata }           from 'next'
import { MarketingLegalShell }     from '@/components/marketing/legal_shell'
import { __privacy_doc }           from '@/lib/legal_content'

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const unstable_instant = false;

export const metadata: Metadata = {
  title      : 'Privacy Policy — Lua Aegis',
  description: 'What information Lua Aegis collects, how we use it, and the choices you have.',
}

/**
 * @description /privacy-policy — the Privacy Policy legal page on the marketing surface.
 * @returns {JSX.Element}
 */
export default function PrivacyPolicyPage() {

  return <MarketingLegalShell doc={__privacy_doc} />

}
