'use client'

// - public storefront (account-level, native gateways). login-split panel: pick a plan, apply a promo   - \\
// - code, choose a payment method, then hand off to the gateway. Discord is gated when the seller asks. - \\

import { useCallback, useEffect, useState } from 'react'
import { useParams, useSearchParams }       from 'next/navigation'
import { createPortal }                     from 'react-dom'
import { Input }                            from '@heroui/react'
import { TestTubeMinimalistic }             from '@solar-icons/react'
import { AuthHeading, AuthPill,
         __t_sub, __t_faint }               from '@/app/(auth)/_auth_shell'
import { DiscordLogo }                      from '@/components/icons/discord_logo'

interface product { id: string; label: string; duration_days: number | null; amount_cents: number; currency: string }
interface gateway { id: string; label: string; currencies: string[] | null; mode: 'sandbox' | 'live' }
interface availability {
  enabled: boolean; require_discord: boolean; available: boolean
  products: product[]; gateways: gateway[]; discord: { connected: boolean; username: string | null }
  // - true when this page was opened with the owner's preview token, i.e. the store isn't published yet. - \\
  preview: boolean
}
interface applied { code: string; kind: 'free' | 'percent' | 'flat'; amount: number }

// - login-split tokens, copied 1:1 like /buy does. - \\
const __inset     = 'bg-black/[0.04] rdark:bg-white/[0.06]'
const __inset_hov = 'hover:bg-black/[0.06] rdark:hover:bg-white/[0.09]'
const __pill_soft = 'bg-black/[0.05] text-[#1b1b1b] hover:bg-black/[0.08] rdark:bg-white/[0.08] rdark:text-white rdark:hover:bg-white/[0.12]'
const __ease_cls  = 'ease-[cubic-bezier(0.32,0.72,0,1)]'
const __t_head    = 'text-[#1b1b1b] rdark:text-white'

const __zero_decimal = new Set(['IDR', 'JPY', 'KRW', 'VND'])

/**
 * @description format a minor-unit amount for display, respecting zero-decimal currencies.
 * @param {number} cents - amount in the currency's minor unit
 * @param {string} ccy - ISO currency code
 * @returns {string}
 */
function fmt_price(cents: number, ccy: string): string {

  const v = __zero_decimal.has(ccy.toUpperCase()) ? String(cents) : (cents / 100).toFixed(2)
  return `${v} ${ccy.toUpperCase()}`

}

/**
 * @description mirror of the server's percent/flat math so the buyer sees the price they'll actually pay.
 * @param {number} cents - list price in minor units
 * @param {applied | null} a - the applied discount, if any
 * @returns {number}
 */
function discounted_cents(cents: number, a: applied | null): number {

  if (!a) return cents
  if (a.kind === 'percent') return Math.max(0, Math.round(cents * (100 - a.amount) / 100))
  if (a.kind === 'flat')    return Math.max(0, cents - a.amount)
  return cents

}

/**
 * @description hide payment methods that can't charge the store's currency (e.g. Midtrans is IDR-only).
 * @param {gateway[]} gateways - every gateway the seller connected
 * @param {product[]} products - the listed tiers, for their currencies
 * @returns {gateway[]}
 */
function usable_gateways(gateways: gateway[], products: product[]): gateway[] {

  const currencies = Array.from(new Set(products.map(p => p.currency.toUpperCase())))
  if (currencies.length === 0) return gateways
  return gateways.filter(g => !g.currencies || currencies.some(c => g.currencies!.includes(c)))

}

/**
 * @description public storefront page — plan picker + promo code + gateway handoff.
 * @returns {JSX.Element}
 */
export default function StorefrontPage() {

  const params  = useParams()
  const search  = useSearchParams()
  const account = typeof params.account_uuid === 'string' ? params.account_uuid : ''
  // - the owner's preview token rides along on every call, otherwise a store that isn't published yet - \\
  // - answers "closed" to the very person testing it. - \\
  const preview = search?.get('preview') ?? ''
  const q       = preview ? `?preview=${encodeURIComponent(preview)}` : ''

  const [loading,  set_loading]  = useState(true)
  const [data,     set_data]     = useState<availability | null>(null)
  const [gateway,  set_gateway]  = useState('')
  const [selected, set_selected] = useState('')
  const [busy,     set_busy]     = useState(false)
  const [error,    set_error]    = useState<string | null>(null)
  const [code,     set_code]     = useState('')
  const [applied,  set_applied]  = useState<applied | null>(null)

  useEffect(() => {
    if (!account) return
    fetch(`/api/v3/store/s/${account}/availability${q}`)
      .then(r => r.json())
      .then(json => {
        if (!json.success) return
        const d = json.data as availability
        set_data(d)
        const usable = usable_gateways(d.gateways ?? [], d.products ?? [])
        if (usable.length) set_gateway(usable[0].id)
        if (d.products?.length) set_selected(d.products[0].id)
      })
      .catch(() => {})
      .finally(() => set_loading(false))
  }, [account, q])

  const apply_code = useCallback(async () => {
    set_error(null)
    if (!code.trim()) return
    try {
      const res  = await fetch(`/api/v3/store/s/${account}/discount${q}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: code.trim() }) })
      const json = await res.json()
      if (!res.ok || !json.success) { set_applied(null); set_error(json.error ?? 'Invalid code'); return }
      set_applied({ code: code.trim().toUpperCase(), kind: json.data.kind, amount: json.data.amount ?? 0 })
    } catch { set_error('Something went wrong') }
  }, [account, code, q])

  const act = useCallback(async () => {
    if (!selected) return
    set_error(null); set_busy(true)
    try {
      const free = applied?.kind === 'free'
      const path = free ? 'redeem' : 'intent'
      const body = free ? { product_id: selected, code: applied?.code } : { product_id: selected, gateway, code: applied?.code }
      const res  = await fetch(`/api/v3/store/s/${account}/${path}${q}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const json = await res.json()
      if (res.status === 401 && json.code === 'DISCORD_REQUIRED') { window.location.href = `/api/v3/store/s/${account}/oauth/start`; return }
      if (!res.ok || !json.success) { set_error(json.error ?? 'Something went wrong'); return }
      if (free) { window.location.href = json.data.claim_url as string; return }
      if (!json.data.redirect_url) { set_error('Could not start checkout'); return }
      window.location.href = json.data.redirect_url as string
    } catch { set_error('Something went wrong. Please try again.') }
    finally { set_busy(false) }
  }, [account, applied, gateway, q, selected])

  if (loading) return (
    <div className="animate-pulse space-y-3">
      <div className={`h-7 w-44 rounded-full ${__inset}`} />
      <div className={`h-4 w-60 rounded-full ${__inset}`} />
      <div className={`mt-6 h-[68px] w-full rounded-2xl ${__inset}`} />
      <div className={`h-[68px] w-full rounded-2xl ${__inset}`} />
      <div className={`mt-4 h-12 w-full rounded-full ${__inset}`} />
    </div>
  )

  if (!data || !data.enabled) return (
    <AuthHeading title="Store unavailable" subtitle="This storefront isn’t open right now — check back later." />
  )

  const free       = applied?.kind === 'free'
  const gateways   = usable_gateways(data.gateways, data.products)
  const no_gateway = gateways.length === 0
  const blocked    = (!data.available && !free) || (data.require_discord && !data.discord.connected) || (!free && no_gateway)
  // - a purchase is a rehearsal when the store isn't published yet, or when the chosen method charges a - \\
  // - sandbox account. saying so up front stops anyone mistaking a test key for a bought one.            - \\
  const picked     = gateways.find(g => g.id === gateway) ?? null
  const test_run   = data.preview || (!free && picked?.mode === 'sandbox')

  // - DISCORD GATE — when the seller requires it, connecting comes FIRST as its own panel step, the same - \\
  // - way the ad-reward landing gates behind sign-in. showing plans the buyer can't act on just teases    - \\
  // - them with a dead button.                                                                            - \\
  if (data.require_discord && !data.discord.connected) return (
    <div>
      <AuthHeading
        title   ="Connect Discord first"
        subtitle="This seller delivers your key to your Discord account, so you'll need to connect it before you can buy."
      />

      <div className="mb-7 space-y-2.5">
        <GateStep n={1} label="Connect your Discord account" active />
        <GateStep n={2} label="Pick a plan and check out" />
      </div>

      <a
        href={`/api/v3/store/s/${account}/oauth/start`}
        className={`flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#5865F2] text-[13.5px] font-medium text-white transition-[transform,background-color] duration-150 ${__ease_cls} hover:bg-[#4752c4] active:scale-[0.97]`}
      >
        <DiscordLogo size={17} />
        Continue with Discord
      </a>

      <p className={`mt-4 text-center text-[11px] ${__t_faint}`}>
        Only your Discord username and ID are shared with the seller.
      </p>
    </div>
  )

  return (
    <div>
      <AuthHeading title="Purchase" subtitle="Pick a plan and check out — your key is issued the moment payment clears." />

      {test_run && (
        <TestModeNote
          text={data.preview
            ? 'Test mode — this store isn’t published yet. No real payment is taken and the order won’t count as a sale.'
            : `Test mode — ${picked?.label ?? 'this payment method'} is running in sandbox. No real payment is taken.`}
        />
      )}

      {data.require_discord && (
        <div className={`mb-4 rounded-2xl px-4 py-3 ${__inset}`}>
          <span className={`text-[12.5px] ${__t_sub}`}>Connected as <span className={`font-medium ${__t_head}`}>{data.discord.username}</span></span>
        </div>
      )}

      {/* - plan picker — one selection, one CTA, matching the login single-action rhythm. - */}
      <div className="space-y-2">
        {data.products.length === 0 && <p className={`py-8 text-center text-[13px] ${__t_faint}`}>No plans available yet.</p>}
        {data.products.map(p => {
          const on   = selected === p.id
          const cut  = discounted_cents(p.amount_cents, applied)
          return (
            <button
              key={p.id} type="button" onClick={() => set_selected(p.id)}
              className={`flex w-full items-center gap-3 rounded-2xl px-4 py-3.5 text-left outline-1 transition-[background-color,outline-color,transform] duration-200 ${__ease_cls} active:scale-[0.99] ${__inset} ${on ? 'outline-black/25 rdark:outline-white/30' : `${__inset_hov} outline-transparent`}`}
            >
              <span className={`grid h-4 w-4 shrink-0 place-items-center rounded-full border transition-colors duration-200 ${on ? 'border-[#2d2d2d] rdark:border-white' : 'border-black/20 rdark:border-white/25'}`}>
                {on && <span className="h-2 w-2 rounded-full bg-[#2d2d2d] rdark:bg-white" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className={`block truncate text-[14px] font-medium ${__t_head}`}>{p.label}</span>
                <span className={`block text-[11.5px] ${__t_faint}`}>{p.duration_days == null ? 'Permanent' : `${p.duration_days} days`}</span>
              </span>
              {!free && (
                <span className={`shrink-0 text-[13px] ${__t_sub}`}>
                  {cut !== p.amount_cents
                    ? <><s className={`mr-1.5 ${__t_faint}`}>{fmt_price(p.amount_cents, p.currency)}</s><span className="text-emerald-600 rdark:text-emerald-400">{fmt_price(cut, p.currency)}</span></>
                    : fmt_price(p.amount_cents, p.currency)}
                </span>
              )}
            </button>
          )
        })}
      </div>

      {/* - promo code - */}
      <div className="mt-4 flex gap-2">
        <Input
          value={code} onChange={e => set_code(e.target.value.toUpperCase())}
          variant="secondary" fullWidth placeholder="Promo code" spellCheck={false} autoComplete="off"
          className="!h-[44px] !rounded-2xl !px-3.5 !text-[13.5px]"
        />
        <button
          type="button" onClick={apply_code}
          className={`h-[44px] shrink-0 rounded-2xl px-4 text-[13px] font-medium transition-[transform,background-color] duration-150 ${__ease_cls} active:scale-[0.97] ${__pill_soft}`}
        >
          Apply
        </button>
      </div>
      {applied && (
        <p className="mt-2 text-[11.5px] text-emerald-600 rdark:text-emerald-400">
          Code <span className="font-medium">{applied.code}</span> applied{free ? ' — free key' : applied.kind === 'percent' ? ` — ${applied.amount}% off` : ' — discount applied'}.
        </p>
      )}

      {/* - payment method — hidden for a free redeem or a single method - */}
      {!free && gateways.length > 1 && (
        <div className="mt-4">
          <p className={`mb-1.5 text-[11px] font-medium ${__t_sub}`}>Pay with</p>
          <div className={`flex rounded-full p-1 ${__inset}`}>
            {gateways.map(g => (
              <button
                key={g.id} type="button" onClick={() => set_gateway(g.id)}
                className={`flex-1 rounded-full py-2 text-[12.5px] font-medium transition-[transform,background-color,color,box-shadow] duration-200 ${__ease_cls} active:scale-[0.97] ${gateway === g.id ? 'bg-white text-[#1b1b1b] shadow-[0_1px_3px_rgba(0,0,0,0.12)] rdark:bg-white/[0.14] rdark:text-white' : `${__t_sub} hover:text-[#1b1b1b] rdark:hover:text-white/80`}`}
              >
                {g.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {no_gateway    && !free && <Banner tone="warn" text="No payment method available yet." />}
      {!data.available && !free && <Banner tone="warn" text="Temporarily unavailable. Please check back soon." />}
      {error && <Banner tone="err" text={error} />}

      <div className="mt-5">
        <AuthPill
          label={free ? 'Get your free key' : 'Continue to payment'}
          loading={busy}
          disabled={blocked || !selected}
          onClick={act}
          withArrow
        />
      </div>

      <p className={`mt-4 text-center text-[11px] ${__t_faint}`}>
        Payment is handled securely by the seller’s provider. Your key is issued automatically once it’s confirmed.
      </p>
    </div>
  )

}

/**
 * @description one numbered row in the Discord gate — the current step reads full-contrast, later steps
 *   sit muted. mirrors the ad-reward sign-in gate.
 * @param {{ n: number; label: string; active?: boolean }} props
 * @returns {JSX.Element}
 */
function GateStep({ n, label, active }: { n: number; label: string; active?: boolean }) {

  return (
    <div className={`flex items-center gap-2.5 text-[13.5px] ${active ? __t_head : __t_faint}`}>
      <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-medium ${active ? 'bg-black/[0.08] text-[#1b1b1b] rdark:bg-white/15 rdark:text-white/90' : `${__inset} ${__t_faint}`}`}>{n}</span>
      {label}
    </div>
  )

}

/**
 * @description inline status banner — same shape/scale as the login banners.
 * @param {{ tone: 'warn' | 'err' | 'test'; text: string }} props
 * @returns {JSX.Element}
 */
function Banner({ tone, text }: { tone: 'warn' | 'err' | 'test'; text: string }) {

  const cls = tone === 'warn'
    ? 'border-amber-500/25 bg-amber-500/[0.08] text-amber-700 rdark:text-amber-300/90'
    : tone === 'test'
      ? 'border-sky-500/25 bg-sky-500/[0.08] text-sky-700 rdark:text-sky-300/90'
      : 'border-red-500/25 bg-red-500/[0.08] text-red-600 rdark:text-red-300/90'
  return <div className={`mt-4 rounded-2xl border px-3.5 py-2.5 text-[12px] ${cls}`}>{text}</div>

}

/**
 * @description test-mode footnote — icon + text pinned to the page's bottom-left corner. it states a fact
 *   about the checkout rather than blocking it, so it stays out of the plan picker's flow. the sky tone
 *   matches the 'test' Banner variant so both test-mode surfaces read as the same signal.
 * @param {{ text: string }} props
 * @returns {JSX.Element | null}
 */
function TestModeNote({ text }: { text: string }) {

  const [mounted, set_mounted] = useState(false)

  // - portalled to <body>: the shell wraps the panel in a transformed motion.div, which would otherwise - \\
  // - anchor a fixed child to the panel instead of the viewport. - \\
  useEffect(() => { set_mounted(true) }, [])

  if (!mounted) return null

  return createPortal(
    <p className="pointer-events-none fixed bottom-4 left-5 z-20 flex max-w-[min(340px,60vw)] items-start gap-1.5 text-[11.5px] leading-snug text-sky-700 sm:bottom-5 sm:left-7 lg:left-9 rdark:text-sky-300/90">
      <TestTubeMinimalistic weight="Linear" className="mt-px size-3.5 shrink-0" aria-hidden />
      <span>{text}</span>
    </p>,
    document.body,
  )

}
