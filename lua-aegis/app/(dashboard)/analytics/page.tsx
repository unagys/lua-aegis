// - analytics placeholder page - \\

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const unstable_instant = false;

export default function AnalyticsPage() {
  return (
    <div className="flex flex-col items-center justify-center py-32 gap-3 text-center">
      <div className="w-10 h-10 rounded-2xl border border-foreground/[0.07] bg-foreground/[0.03] flex items-center justify-center">
        <svg width="18" height="18" viewBox="0 0 16 16" fill="none" className="text-foreground/20">
          <path d="M2 12L5.5 8.5L8 11L11 7L14 4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      </div>
      <div>
        <p className="text-[15px] font-semibold text-foreground/25" style={{ letterSpacing: '-0.3px' }}>Analytics</p>
        <p className="text-[12px] text-foreground/15 mt-1">Deep analytics coming soon</p>
      </div>
    </div>
  )
}
