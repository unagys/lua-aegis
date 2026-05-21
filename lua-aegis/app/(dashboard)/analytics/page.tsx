// - analytics placeholder page - \\

export default function AnalyticsPage() {
  return (
    <div className="flex flex-col items-center justify-center py-32 gap-3 text-center">
      <div className="w-10 h-10 rounded-2xl border border-white/[0.07] bg-white/[0.03] flex items-center justify-center">
        <svg width="18" height="18" viewBox="0 0 16 16" fill="none">
          <path d="M2 12L5.5 8.5L8 11L11 7L14 4" stroke="rgba(255,255,255,0.2)" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      </div>
      <div>
        <p className="text-[15px] font-semibold text-white/25" style={{ letterSpacing: '-0.3px' }}>Analytics</p>
        <p className="text-[12px] text-white/15 mt-1">Deep analytics coming soon</p>
      </div>
    </div>
  )
}
