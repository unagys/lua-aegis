'use client'

import Image                              from 'next/image'
import Link                               from 'next/link'
import { useEffect }                      from 'react'
import { Modal as HuiModal,
         useOverlayState }                from '@hui-component/modal'
import { Button }                         from '@hui-component/button'
import { Xmark }                          from '@gravity-ui/icons'
import { public_asset_path }              from '@/lib/public_asset_url'

// - account-expired / read-only modal · mirrors RewardsBetaInfoModal (edge-to-edge banner inside a   - \\
// - SquircleDialog). the server already rejects every write — this just explains why + points to     - \\
// - renewal. dismissing it snoozes the modal for the rest of the calendar day (per-day localStorage   - \\
// - stamp); it auto-opens again on the next day.                                                       - \\

const __snooze_key = 'aegis_expired_modal_snoozed'

// - local calendar date (YYYY-M-D) — once dismissed for this date, don't auto-open again until the - \\
// - date rolls over. local (not UTC) so "next day" matches the user's clock.                        - \\
function __today(): string {
  const d = new Date()
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`
}
function __snoozed_today(): boolean {
  try { return window.localStorage.getItem(__snooze_key) === __today() } catch { return false }
}
function __snooze_today(): void {
  try { window.localStorage.setItem(__snooze_key, __today()) } catch { /* private mode etc. */ }
}

/**
 * @description global read-only notice. renders nothing unless `read_only`; otherwise auto-opens a
 *   modal (once per calendar day) explaining the account has expired, with a Renew CTA.
 * @param {{ read_only: boolean }} props
 * @returns {JSX.Element | null}
 */
export function ExpiredAccountModal({ read_only }: { read_only: boolean }) {

  // - any close path (backdrop / X / Dismiss / Renew) routes through onOpenChange → snooze for today. - \\
  const state = useOverlayState({
    onOpenChange: (open) => { if (!open) __snooze_today() },
  })

  useEffect(() => {
    if (read_only && !__snoozed_today()) state.open()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [read_only])

  if (!read_only) return null

  return (

    <HuiModal state={state}>
      <HuiModal.Backdrop
        isDismissable
        className="!bg-transparent"
        style    ={{ backdropFilter: 'none', WebkitBackdropFilter: 'none' }}
      >
        {/* - gradient backdrop-blur · sharp top, blur ramps in toward the bottom - */}
        <div
          aria-hidden ="true"
          className   ="fixed inset-0 pointer-events-none"
          style       ={{
            backdropFilter      : 'blur(16px)',
            WebkitBackdropFilter: 'blur(16px)',
            maskImage           : 'linear-gradient(to bottom, transparent 0%, transparent 20%, rgba(0,0,0,1) 100%)',
            WebkitMaskImage     : 'linear-gradient(to bottom, transparent 0%, transparent 20%, rgba(0,0,0,1) 100%)',
          }}
        />
        <div
          aria-hidden ="true"
          className   ="fixed inset-0 pointer-events-none"
          style       ={{ background: 'linear-gradient(to bottom, transparent 0%, transparent 20%, rgba(0,0,0,0.45) 100%)' }}
        />
        <HuiModal.Container placement="center">
          <HuiModal.Dialog className="!p-0 overflow-hidden liquid-glass-border sm:!max-w-[440px] max-h-[calc(100dvh-2rem)] flex flex-col">

            {/* !!! frosted-glass close button !!! */}
            <Button
              isIconOnly
              variant   ="ghost"
              size      ="sm"
              aria-label="Close"
              onPress   ={state.close}
              className ="absolute top-3 right-3 z-20 bg-default/40 backdrop-blur-md hover:bg-default/65 liquid-glass-border"
            >
              <Xmark />
            </Button>

            {/* !!! banner · edge-to-edge !!! */}
            <div className="relative w-full aspect-[1740/812] overflow-hidden bg-default-soft shrink-0">
              <Image
                src      ={public_asset_path('/assets/accounts/banner.expiry.png')}
                alt      ="Plan expired"
                fill
                sizes    ="(max-width: 480px) 100vw, 440px"
                className="object-cover select-none pointer-events-none"
                priority
              />
            </div>

            {/* !!! title row !!! */}
            <div className="px-5 pt-5">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h2 className="text-[20px] font-medium text-foreground leading-tight" style={{ letterSpacing: '-0.3px' }}>
                  Your plan has expired
                </h2>
                <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-danger-soft text-danger ring-1 ring-danger/25 whitespace-nowrap">
                  Read-only
                </span>
              </div>
            </div>

            {/* !!! body copy !!! */}
            <div className="px-5 mt-2 mb-1">
              <p className="text-[13.5px] leading-relaxed text-foreground/55">
                Your account is in read-only mode — you can&apos;t create, edit, or delete anything (scripts, users, keys, rewards) until you renew. Scripts that are already running keep working.
              </p>
            </div>

            {/* !!! footer actions !!! */}
            <div className="px-5 pt-4 pb-5 flex items-center gap-3">
              <Link href="/settings/billing" onClick={state.close}>
                <Button variant="primary" size="md">
                  Renew plan
                </Button>
              </Link>
              <Button variant="ghost" size="md" onPress={state.close} className="text-foreground/55 hover:text-foreground/85">
                Dismiss
              </Button>
            </div>

          </HuiModal.Dialog>
        </HuiModal.Container>
      </HuiModal.Backdrop>
    </HuiModal>

  )

}
