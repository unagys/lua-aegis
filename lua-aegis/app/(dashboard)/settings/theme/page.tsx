'use client'

// - theme settings tab — dashboard appearance (dark / light / system). picked via dropdown; the - \\
// - choice persists to a cookie and applies across the dashboard. marketing + sign-in stay dark.  - \\
import { Palette }       from '@solar-icons/react'
import { Card }          from '@hui-component/card'
import { ThemeDropdown } from '@/components/layout/theme'

/**
 * @description appearance settings page — choose the dashboard theme (Dark / Light / System).
 * @returns {JSX.Element}
 */
export default function ThemePage() {

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2.5">
        <Palette size={16} color="currentColor" weight="Bold" className="text-foreground/45" />
        <span className="text-[15px] font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
          Theme
        </span>
      </div>

      <Card>
        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div className="min-w-0">
            <p className="text-[13px] text-foreground/80">Appearance</p>
            <p className="mt-0.5 text-[12px] text-foreground/40">System follows your device setting.</p>
          </div>
          <ThemeDropdown className="shrink-0 w-36" />
        </div>
      </Card>

      <p className="text-[12px] text-foreground/20">
        Saved to this browser and applied across the dashboard. Marketing and sign-in pages always stay dark.
      </p>
    </div>
  )
}
