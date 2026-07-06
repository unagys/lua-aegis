'use client'

import Image                              from 'next/image'
import { useEffect }                      from 'react'
import { Modal as HuiModal,
         useOverlayState }                from '@hui-component/modal'
import { Button }                         from '@hui-component/button'
import { Xmark }                          from '@gravity-ui/icons'
import { public_asset_path }              from '@/lib/public_asset_url'

// - beta-info modal · auto-opens on first /rewards visit, dismissal persisted to localStorage so   - \\
// - returning users aren't nagged. HuiModal direct + liquid-glass-border + frosted-glass close.     - \\
// -                                                                                                    - \\
// - Banner bleeds edge-to-edge inside the dialog. HuiModal.Dialog is a SquircleDialog (see           - \\
// - components/ui/hero-ui/modal.tsx) so the banner's top corners ride the dialog's outer squircle    - \\
// - naturally; bottom meets content with a flat horizontal edge — standard iOS sheet header pattern.  - \\
// - Earlier versions used a padded inner Squircle, but on narrow mobile widths the inner curve ate    - \\
// - into the landscape art ("kepotong").                                                               - \\

const __seen_key = 'aegis_rewards_beta_seen'

/**
 * @description side-effect hook · opens the passed overlay state on mount when the user has not
 *   yet permanently dismissed the beta modal (no localStorage flag). safe to call unconditionally;
 *   bails out server-side and when localStorage access throws.
 * @param state - overlay state from useOverlayState()
 */
export function useRewardsBetaModalOnFirstVisit(state: ReturnType<typeof useOverlayState>): void {

  useEffect(() => {

    if (typeof window === 'undefined') return
    try {
      if (window.localStorage.getItem(__seen_key) === '1') return
    } catch { return }
    state.open()

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

}

/**
 * @description hero-style beta-info modal for the rewards page. dialog squircle + stroke handled
 *   by the codebase's SquircleDialog; we only add an inner Squircle on the banner. dismiss paths:
 *     · "Got it"      → persists dismissal · won't show again on this browser
 *     · "Maybe later" → session-only close · re-prompts on next visit
 *     · backdrop / X  → same as "Maybe later"
 * @param state - overlay state from useOverlayState()
 */
export function RewardsBetaInfoModal({ state }: { state: ReturnType<typeof useOverlayState> }) {

  const handle_got_it = () => {
    try { window.localStorage.setItem(__seen_key, '1') } catch { /* swallow · cookies blocked etc. */ }
    state.close()
  }

  return (

    <HuiModal state={state}>
      {/* - backdrop · default opaque dim killed via `!bg-transparent`; the gradient layers below paint - */}
      {/* - the dim + blur themselves. masking the backdrop directly would also mask the modal content   - */}
      {/* - nested inside it, so the gradient lives in sibling layers that render under the Container.   - */}
      <HuiModal.Backdrop
        isDismissable
        className="!bg-transparent"
        style    ={{ backdropFilter: 'none', WebkitBackdropFilter: 'none' }}
      >
        {/* - gradient backdrop-blur · top stays sharp, blur ramps in toward the bottom of the viewport - */}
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
        {/* - gentle gradient dim · same ramp, so the bottom of the page also darkens a little - */}
        <div
          aria-hidden ="true"
          className   ="fixed inset-0 pointer-events-none"
          style       ={{
            background: 'linear-gradient(to bottom, transparent 0%, transparent 20%, rgba(0,0,0,0.45) 100%)',
          }}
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

            {/* !!! banner · edge-to-edge, top corners ride the dialog's outer squircle, bottom flat !!! */}
            <div className="relative w-full aspect-[1740/812] overflow-hidden bg-default-soft shrink-0">
              <Image
                src      ={public_asset_path('/assets/rewards/asiangothic.png')}
                alt      ="Rewards system · beta"
                fill
                sizes    ="(max-width: 480px) 100vw, 440px"
                className="object-cover select-none pointer-events-none"
                priority
              />
            </div>

            {/* !!! title row · name + private-beta badge !!! */}
            <div className="px-5 pt-5">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h2 className="text-[20px] font-medium text-foreground leading-tight" style={{ letterSpacing: '-0.3px' }}>
                  Rewards system
                </h2>
                <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-danger-soft text-danger ring-1 ring-danger/25 whitespace-nowrap">
                  Private Beta
                </span>
              </div>
            </div>

            {/* !!! body copy !!! */}
            <div className="px-5 mt-2 mb-1">
              <p className="text-[13.5px] leading-relaxed text-foreground/55">
                This feature is currently in beta and may contain bugs or incomplete functionality. If you encounter any issues or have suggestions, please share them with the developer to help us improve.
              </p>
            </div>

            {/* !!! footer actions · left-aligned primary + plain secondary !!! */}
            <div className="px-5 pt-4 pb-5 flex items-center gap-3">
              <Button variant="primary" size="md" onPress={handle_got_it}>
                Got it
              </Button>
              <Button variant="ghost" size="md" onPress={state.close} className="text-foreground/55 hover:text-foreground/85">
                Maybe later
              </Button>
            </div>

          </HuiModal.Dialog>
        </HuiModal.Container>
      </HuiModal.Backdrop>
    </HuiModal>

  )

}
