import { redirect } from 'next/navigation'

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const unstable_instant = false;

// - /settings → /settings/profile - \\
export default function SettingsPage() {
  redirect('/settings/profile')
}
