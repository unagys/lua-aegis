import type { Metadata }           from 'next'
import { MarketingLegalShell }     from '@/components/marketing/legal_shell'
import { __cookies_doc }           from '@/lib/legal_content'

export const metadata: Metadata = {
  title      : 'Cookies Policy — Lua Aegis',
  description: 'How Lua Aegis uses cookies — what each one does and how to manage them.',
}

/**
 * @description /cookies — the Cookies Policy legal page on the marketing surface.
 * @returns {JSX.Element}
 */
export default function CookiesPage() {

  return <MarketingLegalShell doc={__cookies_doc} />

}
