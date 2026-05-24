'use client'

import Link                               from 'next/link'
import { useEffect }                      from 'react'
import { Modal as HuiModal,
         useOverlayState }                from '@hui-component/modal'
import { Button }                         from '@hui-component/button'
import { DangerTriangle }                 from '@solar-icons/react'

// - pre-expiry warning modal · shows N days before the account plan lapses so owners have time     - \\
// - to renew without hitting the read-only gate. same dismiss-per-calendar-day pattern as           - \\
// - ExpiredAccountModal. amber/gold tone (warning, not danger — the account still works).           - \\

const __snooze_key = 'aegis_expiring_modal_snoozed'

function __today(): string {

  const d = new Date()
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`

}

function __snoozed_today(): boolean {

  try { return window.localStorage.getItem(__snooze_key) === __today() } catch { return false }

}

function __snooze_today(): void {

  try { window.localStorage.setItem(__snooze_key, __today()) } catch { /* private mode */ }

}

/**
 * @description pre-expiry warning modal. auto-opens once per calendar day when `visible` is true.
 * @param {{ days_left: number; visible: boolean }} props
 * @returns {JSX.Element | null}
 */
export function ExpiringSoonModal({ days_left, visible }: { days_left: number; visible: boolean }) {

  const state = useOverlayState({
    onOpenChange: (open) => { if (!open) __snooze_today() },
  })

  useEffect(() => {
    if (visible && !__snoozed_today()) state.open()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible])

  if (!visible) return null

  const __label = days_left <= 0
    ? 'less than a day'
    : days_left === 1
      ? '1 day'
      : `${days_left} days`

  return (

    <HuiModal state={state}>
      <HuiModal.Backdrop
        isDismissable
        className="!bg-black/40"
      >
        <HuiModal.Container placement="center">
          <HuiModal.Dialog className="!p-0 overflow-hidden sm:!max-w-[440px] border border-amber-500/30 bg-[#1a1708]">

            <div className="px-5 pt-5 pb-4">
              <div className="flex items-start gap-3">
                <div className="shrink-0 mt-0.5">
                  <DangerTriangle size={22} color="#D4A017" />
                </div>
                <div>
                  <h2 className="text-[17px] font-medium text-amber-200 leading-tight">
                    Account expiring soon
                  </h2>
                  <p className="text-[13.5px] leading-relaxed text-amber-200/60 mt-1.5">
                    {__label} left before your account expires. Renew now to keep full access to your scripts, users, and rewards.
                  </p>
                </div>
              </div>
            </div>

            <div className="px-5 pb-5 flex items-center gap-3">
              <Link href="/settings/billing" onClick={state.close}>
                <Button variant="primary" size="sm" className="bg-amber-600 hover:bg-amber-500 text-white">
                  Renew plan
                </Button>
              </Link>
              <Button variant="ghost" size="sm" onPress={state.close} className="text-amber-200/40 hover:text-amber-200/70">
                Remind me later
              </Button>
            </div>

          </HuiModal.Dialog>
        </HuiModal.Container>
      </HuiModal.Backdrop>
    </HuiModal>

  )

}
