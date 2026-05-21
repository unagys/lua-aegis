import Link             from 'next/link'
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title  : '403 — Forbidden',
  robots : { index: false, follow: false },
}

// - full-screen overlay so it covers the root-layout topbar without touching the layout tree. - \\
export default function ForbiddenPage() {

  return (
    <div className="fixed inset-0 z-[9999] bg-black text-white">
      <div className="min-h-screen w-full flex items-center px-6">
        <div className="max-w-xl ml-[8%] sm:ml-[18%]">
          <p className="text-[64px] sm:text-[72px] font-semibold leading-none tracking-tight mb-6">
            403
          </p>
          <p className="text-[#9a9a9a] text-[15px] leading-relaxed mb-1">
            You are not allowed to view this page, or your client is not recognized.
          </p>
          <p className="text-[#9a9a9a] text-[15px] leading-relaxed mb-8">
            Are you sure you are in the right place?
          </p>
          <Link
            href     ="/"
            className="text-[15px] text-white/80 underline underline-offset-4 hover:text-white transition-colors"
          >
            Go back home →
          </Link>
        </div>
      </div>
    </div>
  )

}
