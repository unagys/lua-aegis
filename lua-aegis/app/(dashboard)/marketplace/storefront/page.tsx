import { redirect } from 'next/navigation'

// - /marketplace/storefront has no page of its own — it opens on the Branding section. - \\
export default function StorefrontIndex() {

  redirect('/marketplace/storefront/branding')

}
