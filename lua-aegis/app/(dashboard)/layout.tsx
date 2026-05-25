// - dashboard layout — sidebar + main content (topbar is in root layout) - \\
import { Suspense }           from 'react'
import { Sidebar }            from '@/components/layout/sidebar'
import { DashboardMobileNav } from '@/components/layout/dashboard_mobile_nav'

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-[#0c0c0e] text-white">
      <DashboardMobileNav />
      <div className="max-w-6xl mx-auto px-4 pt-20 pb-16 flex gap-7 items-start">
        {/* - Sidebar -> useResolvedNav -> useProjectSubNav reads useSearchParams; Next 16 requires a - \\
            - Suspense boundary above any client useSearchParams call site or the page bails out of   - \\
            - prerender entirely.                                                                       - */}
        <Suspense fallback={null}>
          <Sidebar />
        </Suspense>
        <main className="flex-1 min-w-0">
          {children}
        </main>
      </div>
    </div>
  )
}
