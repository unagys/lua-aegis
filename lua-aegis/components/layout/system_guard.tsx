'use client'

import { useEffect, useState, useCallback, useRef } from 'react'
import { AppModal, Button, useOverlayState }         from '@hui-component/modal'

interface health_response {
  apiversion: string
  isdown    : boolean
  message   : string
}

interface maintenance_entry {
  id       : string
  message  : string
  starts_at: number
  ends_at  : number
}

interface schedule_response {
  success             : boolean
  maintenance_schedule: maintenance_entry[]
}

// - minimum ms between automatic re-checks (manual retry bypasses this) - \\
const __CHECK_COOLDOWN_MS = 30_000

/**
 * @description resolve active maintenance entry — active if now is within [starts_at, ends_at]
 * @param {maintenance_entry[]} schedule
 * @returns {maintenance_entry | undefined}
 */
function __active_entry(schedule: maintenance_entry[]): maintenance_entry | undefined {

  const now = Date.now()
  return schedule.find(e => now >= e.starts_at && now <= e.ends_at)

}

/**
 * @description fetch /system/health and /system/schedule in parallel, resolve blocked state
 * @returns {Promise<boolean>} true = blocked
 */
async function __check_system(): Promise<boolean> {

  const [health_res, schedule_res] = await Promise.all([
    fetch('/system/health',   { cache: 'no-store' }),
    fetch('/system/schedule', { cache: 'no-store' }),
  ])

  const health: health_response     = await health_res.json()
  const schedule: schedule_response = await schedule_res.json()

  if (health.isdown) return true

  const active = __active_entry(schedule.maintenance_schedule)
  return !!active

}

/**
 * @description SystemGuard — shows a non-dismissable modal when the API is down
 *   or a maintenance window is active. re-checks on mount, tab focus, visibilitychange.
 *   automatic re-checks are throttled to once per 30s to prevent spam.
 * @param children - react subtree to render beneath the guard
 * @returns JSX.Element
 */
export function SystemGuard({ children }: { children: React.ReactNode }) {

  const modal                      = useOverlayState()
  const [checking, set_checking]   = useState(false)
  const in_flight_ref              = useRef(false)
  const last_check_ref             = useRef(0)
  const modal_ref                  = useRef(modal)
  modal_ref.current                = modal

  const run_check = useCallback(async (is_manual = false) => {

    // - skip if another check is already running - \\
    if (in_flight_ref.current) return

    // - throttle automatic checks — manual retry always runs - \\
    if (!is_manual && Date.now() - last_check_ref.current < __CHECK_COOLDOWN_MS) return

    in_flight_ref.current = true
    set_checking(true)

    try {
      const blocked = await __check_system()
      last_check_ref.current = Date.now()
      if (blocked) modal_ref.current.open()
      else         modal_ref.current.close()
    } catch {
      // - network failure — fail open - \\
      modal_ref.current.close()
    } finally {
      in_flight_ref.current = false
      set_checking(false)
    }

  }, [])

  useEffect(() => {

    run_check()

    const on_visible = () => {
      if (document.visibilityState === 'visible') run_check()
    }

    document.addEventListener('visibilitychange', on_visible)
    window.addEventListener('focus', on_visible)

    return () => {
      document.removeEventListener('visibilitychange', on_visible)
      window.removeEventListener('focus', on_visible)
    }

  }, [run_check])

  return (
    <>
      {children}

      <AppModal
        state           = {modal}
        dismissable     = {false}
        size            = "sm"
        title           = "Under Maintenance"
        icon            = {
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
            <line x1="12" y1="9"  x2="12"    y2="13" />
            <line x1="12" y1="17" x2="12.01" y2="17" />
          </svg>
        }
        icon_class_name = "bg-warning/10 text-warning"
        footer          = {
          <Button
            onPress    = {() => run_check(true)}
            isDisabled = {checking}
            size       = "sm"
            variant    = "secondary"
            className  = "w-full"
          >
            {checking ? 'Checking...' : 'Retry'}
          </Button>
        }
      >
        <p className="text-[13px] text-foreground/50 leading-relaxed">
          The system is temporarily unavailable. Please wait while we restore service.
        </p>
      </AppModal>
    </>
  )

}
