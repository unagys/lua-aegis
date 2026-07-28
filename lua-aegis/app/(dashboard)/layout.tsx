// - dashboard layout — sidebar + main content (topbar is in root layout) - \\
// - Sidebar owns its own Suspense boundary (useSearchParams via useProjectSubNav). - \\
import { Sidebar }            from '@/components/layout/sidebar'
import { DashboardMobileNav } from '@/components/layout/dashboard_mobile_nav'
import { OnboardingBanner }   from '@/components/layout/onboarding_banner'
import { AvatarEditProvider } from '@/components/avatar/avatar_editor'
import { WorkspaceProvider }  from '@/components/layout/workspace_provider'

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const unstable_instant = false;

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <AvatarEditProvider>
      <WorkspaceProvider>
        <div className="min-h-screen bg-background text-foreground">
          <DashboardMobileNav />
          <div className="max-w-6xl mx-auto px-4 pt-20 pb-16 flex gap-7 items-start">
            <Sidebar />
            <main className="flex-1 min-w-0">
              <OnboardingBanner />
              {children}
            </main>
          </div>
        </div>
      </WorkspaceProvider>
    </AvatarEditProvider>
  )
}
