// - public storefront + claim shell. reuses the login / ad-reward "painting + panel" split so the buyer - \\
// - surface reads identically to /login and /buy. no dashboard chrome.                                   - \\

import { StoreShell } from './_store_shell'

export default function StoreLayout({ children }: { children: React.ReactNode }) {

  return <StoreShell>{children}</StoreShell>

}
