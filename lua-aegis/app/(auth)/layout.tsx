// - auth group layout — no navbar/sidebar, light bg - \\

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const unstable_instant = false;

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>
}
