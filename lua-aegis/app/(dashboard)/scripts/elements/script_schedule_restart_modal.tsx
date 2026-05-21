'use client'

// - schedule a future restart for a script — single DatePicker with granularity="minute" so the user picks - \\
// - date + time in one popover. submit converts the ZonedDateTime to unix seconds and posts to the same    - \\
// - /restart endpoint as the immediate variant. backend treats `at` as the new expires_at for every active  - \\
// - session of this script; loaders disconnect on the first heartbeat after that timestamp.                  - \\
import { useEffect, useState }    from 'react'
import { AppModal,
         useOverlayState }        from '@hui-component/modal'
import { Button }                 from '@hui-component/button'
import { toast }                  from '@hui-component/toast'
import { csrf_fetch }             from '@/lib/utils'
import { Calendar as HuiCalendar,
         DatePicker,
         DateField,
         TimeField }              from '@heroui/react'
import type { TimeValue }         from '@heroui/react'
import { ZonedDateTime,
         getLocalTimeZone,
         now,
         parseZonedDateTime,
         today }                  from '@internationalized/date'
import { Calendar }               from '@solar-icons/react'

// !!! TYPES !!! \\

export interface script_schedule_restart_modal_props {
  state       : ReturnType<typeof useOverlayState>
  script_uuid : string | null
  project_uuid: string | null
  script_name?: string
  on_done    ?: () => void
}

// !!! SCRIPT SCHEDULE RESTART MODAL !!! \\

/**
 * @description schedule a future restart for a script. one DatePicker (granularity="minute") covers
 *   both date and time in the user's local timezone. on submit we convert ZonedDateTime → unix seconds
 *   and post `{ at }` to /scripts/:uuid/restart — the same endpoint as immediate restart, just with a
 *   future timestamp. NOTE: only existing sessions get the new expires_at; sessions started between
 *   now and the scheduled time will NOT be auto-kicked.
 * @param {script_schedule_restart_modal_props} props
 * @returns {JSX.Element}
 */
export function ScriptScheduleRestartModal({
  state, script_uuid, project_uuid, script_name, on_done,
}: script_schedule_restart_modal_props) {

  const [dt,   set_dt]   = useState<ZonedDateTime | null>(null)
  const [busy, set_busy] = useState(false)

  // - default to "tomorrow at 00:00" in the user's local timezone every time the modal opens for a (new) script - \\
  useEffect(() => {
    if (!state.isOpen) return
    const __tz       = getLocalTimeZone()
    const __tomorrow = today(__tz).add({ days: 1 })
    set_dt(parseZonedDateTime(`${__tomorrow.toString()}T00:00:00[${__tz}]`))
  }, [state.isOpen, script_uuid])

  const handle_confirm = async () => {

    if (!script_uuid || !project_uuid || !dt) return

    // - ZonedDateTime → unix seconds (timezone-aware, second precision) - \\
    const __at  = Math.floor(dt.toDate().getTime() / 1000)
    const __now = Math.floor(Date.now() / 1000)
    if (__at <= __now) {
      toast.danger('Scheduled time must be in the future')
      return
    }

    set_busy(true)
    try {
      const res = await csrf_fetch(
        `/api/v3/projects/${project_uuid}/scripts/${script_uuid}/restart`,
        {
          method : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body   : JSON.stringify({ at: __at }),
        },
      )
      const json = await res.json().catch(() => ({})) as { success?: boolean; data?: { kicked?: number }; error?: string }
      if (!json.success) {
        toast.danger(json.error ?? 'Failed to schedule restart')
        return
      }
      const __kicked   = json.data?.kicked ?? 0
      const __when_str = new Date(__at * 1000).toLocaleString()
      toast.success(__kicked === 0
        ? `Scheduled — no active sessions yet, but new ones started before ${__when_str} won't be auto-kicked`
        : `Scheduled — ${__kicked} session${__kicked === 1 ? '' : 's'} will disconnect at ${__when_str}`,
      )
      on_done?.()
      state.close()
    } catch {
      toast.danger('Network error')
    } finally {
      set_busy(false)
    }

  }

  return (
    <AppModal
      state  ={state}
      title  ="Schedule Restart"
      size   ="sm"
      scroll ="outside"
      footer ={
        <>
          <Button slot="close" variant="secondary" isDisabled={busy}>Cancel</Button>
          <Button variant="primary" isDisabled={busy || !dt} onPress={handle_confirm}>
            {busy ? 'Scheduling...' : 'Schedule'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-foreground/55 leading-relaxed">
          <span className="text-foreground/85 font-medium">{script_name ?? 'This script'}</span> will be restarted at the
          chosen date and time (local timezone). Only sessions that are active at that moment get kicked.
        </p>

        <div className="flex flex-col gap-1.5">
          <label className="text-xs text-muted">Restart at</label>
          <div className="flex items-center gap-3 rounded-xl bg-default/50 border border-separator px-3 py-2.5">
            <Calendar size={15} color="currentColor" weight="Bold" className="shrink-0 text-foreground/45" />
            <DatePicker
              aria-label  ="Scheduled restart datetime"
              value       ={dt}
              onChange    ={(v) => set_dt(v as ZonedDateTime)}
              granularity ="minute"
              hourCycle   ={24}
              hideTimeZone
              minValue    ={now(getLocalTimeZone())}
              className   ="flex-1"
              name        ="schedule_dt"
            >
              {({ state: __ps }) => (
                <>
                  <DateField.Group fullWidth>
                    <DateField.Input>
                      {(segment) => <DateField.Segment segment={segment} />}
                    </DateField.Input>
                    <DateField.Suffix>
                      <DatePicker.Trigger>
                        <DatePicker.TriggerIndicator />
                      </DatePicker.Trigger>
                    </DateField.Suffix>
                  </DateField.Group>
                  <DatePicker.Popover className="flex flex-col gap-3" style={{ minWidth: '288px' }}>
                    <HuiCalendar aria-label="Scheduled restart date">
                      <HuiCalendar.Header>
                        <HuiCalendar.YearPickerTrigger>
                          <HuiCalendar.YearPickerTriggerHeading />
                          <HuiCalendar.YearPickerTriggerIndicator />
                        </HuiCalendar.YearPickerTrigger>
                        <HuiCalendar.NavButton slot="previous" />
                        <HuiCalendar.NavButton slot="next" />
                      </HuiCalendar.Header>
                      <HuiCalendar.Grid>
                        <HuiCalendar.GridHeader>
                          {(day) => <HuiCalendar.HeaderCell>{day}</HuiCalendar.HeaderCell>}
                        </HuiCalendar.GridHeader>
                        <HuiCalendar.GridBody>
                          {(d) => <HuiCalendar.Cell date={d} />}
                        </HuiCalendar.GridBody>
                      </HuiCalendar.Grid>
                      <HuiCalendar.YearPickerGrid>
                        <HuiCalendar.YearPickerGridBody>
                          {({ year }) => <HuiCalendar.YearPickerCell year={year} />}
                        </HuiCalendar.YearPickerGridBody>
                      </HuiCalendar.YearPickerGrid>
                    </HuiCalendar>
                    <div className="flex items-center justify-between px-3 pb-2">
                      <span className="text-xs text-muted">Time</span>
                      <TimeField
                        aria-label  ="Scheduled restart time"
                        granularity ="minute"
                        hideTimeZone
                        hourCycle   ={24}
                        value       ={__ps.timeValue}
                        onChange    ={(v) => __ps.setTimeValue(v as TimeValue)}
                      >
                        <TimeField.Group variant="secondary">
                          <TimeField.Input>
                            {(segment) => <TimeField.Segment segment={segment} />}
                          </TimeField.Input>
                        </TimeField.Group>
                      </TimeField>
                    </div>
                  </DatePicker.Popover>
                </>
              )}
            </DatePicker>
          </div>
        </div>

        <p className="text-xs text-foreground/35 leading-relaxed">
          Sessions that join after now but before the scheduled time won&apos;t be auto-restarted —
          they keep running until they expire normally.
        </p>
      </div>
    </AppModal>
  )

}
