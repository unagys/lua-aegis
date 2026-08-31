'use client'

// - inert visual repro of the public /store/[account_uuid] checkout for the marketing Storefront      - \\
// -  section. the real page fetches availability, applies promo codes and hands off to a gateway, so it - \\
// -  can't run here; this rebuilds its split visual with fixed mock data. dark-locked via the `dark`    - \\
// -  wrapper so the `rdark:` halves resolve. the surface is a STILL preview — it is frozen on one beat  - \\
// -  and never animates. non-interactive — the composite owns `inert`.                                  - \\
import Image                  from 'next/image'
import { ArrowRight, Ticket } from '@solar-icons/react'
import { Input }              from '@heroui/react'
import { AegisLogo }          from '@/components/icons/aegis_logo'
import { public_asset_path }  from '@/lib/public_asset_url'

// - tokens mirror the real storefront panel; kept local so marketing doesn't reach into the store route. - \\
const __t_head    = 'text-[#1b1b1b] rdark:text-white'
const __t_sub     = 'text-[#8d8d8d] rdark:text-white/50'
const __t_faint   = 'text-[#9a9a9a] rdark:text-white/40'
const __inset     = 'bg-black/[0.04] rdark:bg-white/[0.06]'
const __pill      = 'bg-[#2d2d2d] text-white rdark:bg-white rdark:text-[#1a1a1a]'
const __pill_soft = 'bg-black/[0.05] text-[#1b1b1b] rdark:bg-white/[0.08] rdark:text-white'

const __squircle          : React.CSSProperties = { cornerShape: 'squircle' } as React.CSSProperties
const __photo_text_shadow : React.CSSProperties = { textShadow: '0 1px 16px rgba(0,0,0,0.45)' }

// - the seller's own lockup takes the painting's headline slot — the first-party Lua Aegis headline is - \\
// -  suppressed on a seller-owned surface, exactly like StoreShell does it.                             - \\
const __brand = { name: 'Atomic Hub', product: 'Premium Whitelist' }

// - mock tiers. `list` is the sticker price, `promo` the discounted one shown once the code lands. - \\
const __plans = [
  { id: 'w1', label: '7 Days',    sub: '7 days',    list: 'Rp49.000',  promo: 'Rp35.000'  },
  { id: 'w2', label: '30 Days',   sub: '30 days',   list: 'Rp129.000', promo: 'Rp90.000'  },
  { id: 'w3', label: 'Lifetime',  sub: 'Permanent', list: 'Rp389.000', promo: 'Rp272.000' },
]

// - the gateways a seller can connect. the active one shifts on the gateway beat. - \\
const __gateways = ['Stripe', 'PayPal', 'Midtrans', 'Xendit']

// - the beats the checkout can show. the preview is frozen on ONE of them; the list stays because it - \\
// -  is what `panel_state` is derived from and what `CheckoutBody` switches on.                       - \\
const __states = ['plans', 'promo', 'gateway'] as const
type panel_state = typeof __states[number]

// - the frozen beat. `gateway` is the richest single frame: tiers, the applied promo price and the - \\
// -  payment-method row are all on screen at once, so one still shot carries the whole story.       - \\
const __state: panel_state = 'promo'

/**
 * @description a single selectable plan row — radio dot + label/duration on the left, price on the
 *   right. when `discounted` the list price is struck through and the promo price sits beside it.
 * @param {{ plan: typeof __plans[number]; selected: boolean; discounted: boolean }} props
 * @returns {JSX.Element}
 */
function PlanRow({ plan, selected, discounted }: { plan: typeof __plans[number]; selected: boolean; discounted: boolean }) {

  return (
    <div className={`flex items-center gap-4 rounded-2xl px-5 py-4 ${__inset}`}>
      <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border ${selected ? 'border-white/70' : 'border-white/25'}`}>
        {selected && <span className="h-3 w-3 rounded-full bg-white" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block text-[19px] font-medium ${__t_head}`}>{plan.label}</span>
        <span className={`block text-[15px] ${__t_faint}`}>{plan.sub}</span>
      </span>
      <span className="shrink-0 text-right">
        {discounted ? (
          <>
            <s className={`mr-2 text-[15px] ${__t_faint}`}>{plan.list}</s>
            <span className="text-[18px] font-medium text-emerald-600 rdark:text-emerald-400">{plan.promo}</span>
          </>
        ) : (
          <span className={`text-[18px] font-medium ${__t_head}`}>{plan.list}</span>
        )}
      </span>
    </div>
  )

}

/**
 * @description the checkout panel body for a given beat — plan list, then the promo row or the gateway
 *   picker depending on `state`, then the CTA and its footnote.
 * @param {{ state: panel_state }} props
 * @returns {JSX.Element}
 */
function CheckoutBody({ state }: { state: panel_state }) {

  const discounted = state === 'promo'
  // - the selected tier moves to Lifetime on the gateway beat so the deck shows a second choice. - \\
  const selected   = state === 'gateway' ? 'w3' : 'w2'

  return (
    <>
      {/* HEADING */}
      <div className="mb-8 space-y-2">
        <h2 className={`text-[34px] font-medium tracking-[-1px] ${__t_head}`}>Purchase</h2>
        <p className={`text-[17px] ${__t_sub}`}>Pick a plan and check out — your key is issued the moment payment clears.</p>
      </div>

      {/* PLANS */}
      <div className="space-y-3">
        {__plans.map(plan => (
          <PlanRow key={plan.id} plan={plan} selected={plan.id === selected} discounted={discounted} />
        ))}
      </div>

      {/* PROMO ROW — becomes the gateway picker on the last beat. */}
      {state === 'gateway' ? (
        <div className="mt-5">
          <p className={`mb-2 text-[15px] ${__t_faint}`}>Payment method</p>
          <div className={`flex rounded-full p-1.5 ${__inset}`}>
            {__gateways.map(name => (
              <span
                key      ={name}
                className={`flex-1 rounded-full px-3 py-2 text-center text-[15px] ${
                  name === 'Stripe'
                    ? 'bg-white text-[#1b1b1b] shadow-[0_1px_3px_rgba(0,0,0,0.12)] rdark:bg-white/[0.14] rdark:text-white'
                    : __t_faint
                }`}
              >
                {name}
              </span>
            ))}
          </div>
        </div>
      ) : (
        <div className="mt-5">
          <div className="flex items-center gap-2.5">
            <div className="min-w-0 flex-1">
              <Input aria-label="Promo code" variant="secondary" fullWidth defaultValue={discounted ? 'LAUNCH30' : ''} placeholder="Promo code" readOnly className="!h-[52px] !rounded-2xl !px-4 !text-[16px]" />
            </div>
            <span className={`shrink-0 rounded-2xl px-6 py-3.5 text-[16px] font-medium ${__pill_soft}`}>Apply</span>
          </div>
          {discounted && (
            <p className="mt-2.5 flex items-center gap-1.5 text-[15px] text-emerald-600 rdark:text-emerald-400">
              <Ticket size={15} color="currentColor" weight="Bold" aria-hidden />
              LAUNCH30 applied — 30% off every tier.
            </p>
          )}
        </div>
      )}

      {/* CTA */}
      <span className={`mt-7 flex w-full items-center justify-center gap-2 rounded-full px-8 py-4 text-[18px] font-medium ${__pill}`}>
        Continue to payment
        <ArrowRight size={18} color="currentColor" weight="Linear" aria-hidden />
      </span>

      <p className={`mt-4 text-center text-[14px] ${__t_faint}`}>
        Your key is delivered here the moment the payment clears.
      </p>
    </>
  )

}

/**
 * @description the left checkout panel, held on the single frozen beat in `__state`. no timers and no
 *   motion — this surface is a still UI preview, not a demo that plays.
 * @returns {JSX.Element}
 */
function CheckoutPanel() {

  return (
    <section className="relative flex min-h-0 min-w-0 flex-1 flex-col justify-center overflow-hidden px-12">
      <div className="mx-auto w-full max-w-[500px]">
        <CheckoutBody state={__state} />
      </div>
    </section>
  )

}

/**
 * @description inert visual reproduction of the public storefront checkout, dark-locked: the frozen
 *   purchase panel (left) plus the seller-branded painting (right, matching the auth split's row-reverse).
 * @returns {JSX.Element}
 */
export function StorefrontPreviewPage() {

  return (
    <div
      className="dark relative flex h-full w-full flex-row-reverse overflow-hidden bg-[#0e0e0e] text-white"
      style    ={{ letterSpacing: '-0.5px' }}
    >
      {/* RIGHT PAINTING — the seller's lockup replaces the first-party headline. */}
      <section
        style    ={__squircle}
        className="relative isolate h-full w-1/2 shrink-0 select-none overflow-hidden rounded-tl-[52px] rounded-bl-[52px]"
      >
        <Image src={public_asset_path('/assets/content/reward.bg.png')} alt="" fill sizes="(min-width: 1024px) 460px, 45vw" className="pointer-events-none object-cover" />
        <div className="pointer-events-none absolute inset-0 bg-black/15" />

        <div className="relative z-10 flex h-full flex-col p-12">
          <div className="flex items-center gap-3" style={__photo_text_shadow}>
            <AegisLogo className="h-7 w-6 shrink-0 text-white" />
            <span className="whitespace-nowrap text-[19px] font-medium text-white">Lua Aegis</span>
          </div>

          {/* seller lockup: logo left, store name inline beside it, product on a second line. */}
          <div className="mt-[20%] flex flex-col gap-2.5" style={__photo_text_shadow}>
            <div className="flex items-center gap-3">
              <Image
                src      ={public_asset_path('/assets/avatar/template/2.png')} alt=""
                width    ={80}
                height   ={80}
                className="h-10 w-10 shrink-0 rounded-full object-cover ring-1 ring-white/20 shadow-[0_2px_18px_rgba(0,0,0,0.35)]"
              />
              <span className="text-[40px] font-medium leading-[1.05] tracking-[-1.5px] text-white">{__brand.name}</span>
            </div>
            <span className="text-[17px] text-white/60">{__brand.product}</span>
          </div>

          <div className="mt-auto" style={__photo_text_shadow}>
            <p className="text-[13px] text-white/55">By continuing you agree to our</p>
            <div className="mt-1.5 flex items-center gap-3 text-[15px] font-medium">
              <span className="text-white/90">Terms of Service</span>
              <span className="text-white/30">·</span>
              <span className="text-white/90">Privacy Policy</span>
            </div>
          </div>
        </div>
      </section>

      {/* LEFT — checkout panel, frozen on one beat */}
      <CheckoutPanel />
    </div>
  )

}
