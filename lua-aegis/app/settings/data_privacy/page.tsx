'use client'

// - data & privacy settings tab — coming soon - \\
import { ShieldCheck, SettingsMinimalistic } from '@solar-icons/react'

/**
 * @description data & privacy settings page — placeholder
 * @returns {JSX.Element}
 */
export default function DataPrivacyPage() {

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2.5">
        <ShieldCheck size={16} color="rgba(255,255,255,0.45)" weight="Bold" />
        <span className="text-[15px] font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
          Data &amp; Privacy
        </span>
      </div>
      <div className="flex flex-col items-center justify-center py-32 gap-3 text-center">
        <div className="w-10 h-10 rounded-2xl border border-border/50 bg-foreground/[0.03] flex items-center justify-center">
          <SettingsMinimalistic size={18} color="rgba(255,255,255,0.2)" />
        </div>
        <div>
          <p className="text-[15px] font-medium text-foreground/25" style={{ letterSpacing: '-0.3px' }}>Data &amp; Privacy</p>
          <p className="text-[12px] text-foreground/15 mt-1">Coming soon</p>
        </div>
      </div>
    </div>
  )

}
