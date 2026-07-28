import { redirect } from 'next/navigation'

// - /marketplace has no page of its own — it opens on the Storefront tab. - \\
export default function MarketplaceIndex() {

  redirect('/marketplace/storefront')

}
