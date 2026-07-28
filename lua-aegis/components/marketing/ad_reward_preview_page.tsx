'use client'

// - inert visual repro of the public /ad-reward/[slug] page (landing.client.tsx) for the marketing  - \\
// -  Ad Reward section. the real page is a stateful client; this rebuilds its split visual with fixed  - \\
// -  mock data. dark-locked via the `dark` wrapper so the `rdark:` halves resolve. the right panel      - \\
// -  AUTO-CYCLES through the page's states (no keys → issued → blacklisted → incognito → blocked) with  - \\
// -  a slide+fade — the same flow the real panel runs — so the "issued" surface lives here as a state,  - \\
// -  not a separate card. painting (left) stays put. non-interactive — the composite owns `inert`.      - \\
import { useEffect, useState }                  from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import Image                                    from 'next/image'
import { Gift, Copy, ConfoundedSquare }         from '@solar-icons/react'
import { Table }                                from '@hui-component/table'
import { Chip }                                 from '@hui-component/chip'
import { Button }                               from '@hui-component/button'
import { AegisLogo }                            from '@/components/icons/aegis_logo'
import { public_asset_path }                    from '@/lib/public_asset_url'
import { discord_avatar_url }                   from '@/lib/discord_avatar'

// - tokens mirror landing.client.tsx; kept local so marketing doesn't reach into the ad-reward route. - \\
const __t_head  = 'text-[#1b1b1b] rdark:text-white'
const __t_sub   = 'text-[#8d8d8d] rdark:text-white/50'
const __t_soft  = 'text-[#6c6c6c] rdark:text-white/60'
const __t_faint = 'text-[#9a9a9a] rdark:text-white/40'
const __pill    = 'bg-[#2d2d2d] text-white rdark:bg-white rdark:text-[#1a1a1a]'

const __squircle          : React.CSSProperties = { cornerShape: 'squircle' } as React.CSSProperties
const __photo_text_shadow : React.CSSProperties = { textShadow: '0 1px 16px rgba(0,0,0,0.45)' }

// - mock identity shared with the hero dashboard preview (same Discord account, proxied via assets CDN). - \\
const __user = {
  username  : '7M Context',
  avatar_url: discord_avatar_url('1118453649727823974', 'dac85d9babedc968b00e1afb7625b910'),
}

// - real key format = 32-char mixed-case (canonical __key_alphabet), no "AEGIS-" prefix, like a whitelist key. - \\
const __mock_key = { script_key: 'Nv8KdQm3RyxPzWcHs9JfLtBa6eUgoiXq', time_left: '5d 23h' }

// - the panel states the page walks through, in order. 'empty' + 'issued' are the main Get-Key screen; - \\
// -  the rest are the terminal beats (each a centred icon + heading + message), mirroring the real page. - \\
const __states = ['empty', 'issued', 'blacklisted', 'incognito', 'blocked'] as const
type page_state = typeof __states[number]

const __dwell_ms = 2600
const __ease     : [number, number, number, number] = [0.22, 1, 0.36, 1]

/**
 * @description the main Get-Key panel (header + body + footer). body is the empty prompt or the
 *   issued-key table depending on `state`.
 * @param {{ state: 'empty' | 'issued' }} props
 * @returns {JSX.Element}
 */
function PanelMain({ state }: { state: 'empty' | 'issued' }) {

  return (
    <>
      {/* HEADER */}
      <div className="shrink-0 px-14 pt-12">
        <h1 className={`truncate text-[30px] font-medium tracking-[-1px] ${__t_head}`}>Get Key for Free Access</h1>
        <p className="mt-1.5 truncate text-[18px] text-[#8d8d8d] rdark:text-white/55">Signed in as {__user.username}</p>
      </div>

      {/* BODY */}
      <div className="min-h-0 flex-1 overflow-hidden px-14 py-6">
        {state === 'empty' ? (
          <div className="flex h-full min-h-[220px] items-center justify-center">
            <div className="flex flex-col items-start">
              <Gift size={38} color="currentColor" weight="Bold" className={__t_head} aria-hidden />
              <p className={`mt-4 text-[18px] ${__t_head}`}>No keys yet. Press Start to earn one.</p>
            </div>
          </div>
        ) : (
          <Table
            aria-label="Your reward keys"
            className ="reward-keys-table [&_table]:bg-transparent [&_th]:bg-transparent [&_th]:text-[#8d8d8d] rdark:[&_th]:text-white/45 [&_th]:font-normal [&_th]:text-[12px] [&_th]:normal-case [&_td]:align-middle [&_td]:border-black/[0.06] rdark:[&_td]:border-white/[0.06] [&_tr]:bg-transparent"
          >
            <Table.ScrollContainer>
              <Table.Content aria-label="Your keys">
                <Table.Header>
                  <Table.Column id="key" isRowHeader className="whitespace-nowrap">Key</Table.Column>
                  <Table.Column id="time_left" className="whitespace-nowrap">Time left</Table.Column>
                  <Table.Column id="status" className="whitespace-nowrap">Status</Table.Column>
                  <Table.Column id="actions" className="whitespace-nowrap text-right">Actions</Table.Column>
                </Table.Header>
                <Table.Body>
                  <Table.Row id={__mock_key.script_key}>
                    <Table.Cell>
                      <span className="group inline-flex max-w-[260px] items-center gap-2 text-left text-white/45">
                        <Copy size={14} color="currentColor" weight="Linear" className="shrink-0" aria-hidden />
                        <span className="min-w-0 truncate font-mono text-[13px] text-white/85">{__mock_key.script_key}</span>
                      </span>
                    </Table.Cell>
                    <Table.Cell><span className="text-[13px] tabular-nums text-white/70">{__mock_key.time_left}</span></Table.Cell>
                    <Table.Cell><Chip size="sm" variant="soft" color="success">Active</Chip></Table.Cell>
                    <Table.Cell><div className="flex justify-end"><Button size="sm" variant="secondary">+6h 0m</Button></div></Table.Cell>
                  </Table.Row>
                </Table.Body>
              </Table.Content>
            </Table.ScrollContainer>
          </Table>
        )}
      </div>

      {/* FOOTER */}
      <div className="flex shrink-0 items-center justify-between gap-4 px-14 pb-12">
        <span className={`inline-flex items-center justify-center rounded-full px-8 py-3.5 text-[16px] font-medium ${__pill}`}>Start</span>
        <div className="flex items-center gap-2.5">
          <div className="flex min-w-0 flex-col items-end leading-tight">
            <span className={`max-w-[180px] truncate text-[16px] ${__t_faint}`}>Good evening</span>
            <span className={`max-w-[180px] truncate text-[15px] ${__t_soft}`}>{__user.username}</span>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={__user.avatar_url} alt="" width={44} height={44} className="shrink-0 rounded-full ring-1 ring-white/15" />
        </div>
      </div>
    </>
  )

}

/**
 * @description a terminal beat — LEFT-aligned icon + heading + message — matching the real page's
 *   blocked / blacklisted / incognito walls exactly (flex-col justify-center px-14, no centering).
 * @param {{ icon: React.ReactNode; heading: string; message: React.ReactNode }} props
 * @returns {JSX.Element}
 */
function PanelTerminal({ icon, heading, message }: { icon: React.ReactNode; heading: string; message: React.ReactNode }) {

  return (
    <div className="flex flex-1 flex-col justify-center px-14">
      {icon}
      <h1 className={`mt-4 text-[24px] font-medium tracking-[-1px] ${__t_head}`}>{heading}</h1>
      <p className={`mt-2 max-w-[420px] text-[17px] ${__t_sub}`}>{message}</p>
    </div>
  )

}

/**
 * @description renders the panel content for a given state.
 * @param {{ state: page_state }} props
 * @returns {JSX.Element}
 */
function StatePanel({ state }: { state: page_state }) {

  if (state === 'empty' || state === 'issued') return <PanelMain state={state} />

  if (state === 'blacklisted') {
    return (
      <PanelTerminal
        icon   ={<ConfoundedSquare size={50} color="currentColor" weight="Bold" className={`${__t_head} opacity-80`} aria-hidden />}
        heading="Blacklisted for 24 Hours!"
        message={<>You&apos;re blacklisted for 24 hours due to <span className="text-[#4a4a4a] rdark:text-white/70">&lsquo;suspicious&rsquo;</span> activity.</>}
      />
    )
  }

  if (state === 'incognito') {
    return (
      <PanelTerminal
        icon   ={
          // - hat + glasses glyph, inline like the real page (Solar has no incognito icon). - \\
          <svg width="50" height="50" viewBox="0 0 24 24" fill="currentColor" aria-hidden className={__t_head}>
            <path d="M7.7 9.3l.8-3C8.8 5 9.7 4.3 11 4.3h2c1.3 0 2.2.7 2.5 2l.8 3z" />
            <rect x="3.5" y="9.4" width="17" height="1.7" rx="0.85" />
            <circle cx="7.8" cy="15" r="2.9" />
            <circle cx="16.2" cy="15" r="2.9" />
            <rect x="10.4" y="14" width="3.2" height="1.5" rx="0.75" />
          </svg>
        }
        heading="Open this in a regular tab!"
        message={<>This reward can&apos;t run in a private or incognito window. Switch to a normal tab and reload to continue.</>}
      />
    )
  }

  return (
    <PanelTerminal
      icon   ={<ConfoundedSquare size={50} color="currentColor" weight="Bold" className={`${__t_head} opacity-80`} aria-hidden />}
      heading="Browser Blocked!"
      message={<>This browser (<span className="text-[#4a4a4a] rdark:text-white/70">Chrome</span>) is blocked by this reward&apos;s owner. Switch to a different browser to continue.</>}
    />
  )

}

/**
 * @description the right content panel — auto-cycles through `__states` with a slide+fade between each,
 *   mirroring the real page's per-state transition. paused under reduced-motion.
 * @returns {JSX.Element}
 */
function CyclingPanel() {

  const [__i, __set_i] = useState(0)
  const __reduce       = useReducedMotion()

  useEffect(() => {

    if (__reduce) return
    const __id = setInterval(() => __set_i(p => (p + 1) % __states.length), __dwell_ms)
    return () => clearInterval(__id)

  }, [__reduce])

  const state = __states[__i]

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <AnimatePresence mode="wait">
        <motion.div
          key       ={state}
          className ="flex min-h-0 flex-1 flex-col"
          initial   ={__reduce ? { opacity: 0 } : { opacity: 0, x: 22, scale: 0.985 }}
          animate   ={__reduce ? { opacity: 1 } : { opacity: 1, x: 0,  scale: 1 }}
          exit      ={__reduce ? { opacity: 0 } : { opacity: 0, x: -16, scale: 0.99 }}
          transition={{ duration: __reduce ? 0.2 : 0.45, ease: __ease }}
        >
          <StatePanel state={state} />
        </motion.div>
      </AnimatePresence>
    </section>
  )

}

/**
 * @description inert visual reproduction of the public ad-reward page, dark-locked: the Monet split
 *   hero (left, static) + the content panel (right) which auto-cycles through the page's states.
 * @returns {JSX.Element}
 */
export function AdRewardPreviewPage() {

  return (
    <div
      className="dark relative flex h-full w-full overflow-hidden bg-[#0e0e0e] text-white"
      style    ={{ letterSpacing: '-0.5px' }}
    >
      {/* LEFT HERO — the Monet painting fills a rounded card; brand + greeting + legal sit on top. */}
      <section
        style    ={__squircle}
        className="relative isolate h-full w-1/2 shrink-0 select-none overflow-hidden rounded-tr-[52px] rounded-br-[52px]"
      >
        {/* the painting slot is ~half of the design card, scaled down — so a fixed hint, not 50vw. */}
        <Image src={public_asset_path('/assets/content/reward.bg.png')} alt="" fill sizes="(min-width: 1024px) 460px, 45vw" className="pointer-events-none object-cover" />
        <div className="pointer-events-none absolute inset-0 bg-black/15" />

        <div className="relative z-10 flex h-full flex-col p-12">
          <div className="flex items-center gap-3" style={__photo_text_shadow}>
            <AegisLogo className="h-7 w-6 shrink-0 text-white" />
            <span className="whitespace-nowrap text-[19px] font-medium text-white">Lua Aegis - Ad Reward</span>
          </div>

          <h1
            style    ={__photo_text_shadow}
            className="mt-[20%] max-w-full break-words text-[58px] font-medium leading-[1.04] tracking-[-2px] text-white"
          >
            Good evening,<br />{__user.username}.
          </h1>

          <div className="mt-auto flex items-center gap-6 text-[15px]" style={__photo_text_shadow}>
            <span className="text-white/85">Terms of Service</span>
            <span className="text-white/85">Privacy Policy</span>
          </div>
        </div>
      </section>

      {/* RIGHT — cycling content panel */}
      <CyclingPanel />
    </div>
  )

}
