// - /buy is a full-screen checkout takeover (login-styled AuthShell) — no dashboard chrome. mirrors  - \\
// - the (auth) group layout: pass children straight through, opt out of Cache Components.             - \\
export const unstable_instant = false

export default function BuyLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>
}
