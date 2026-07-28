'use client'

// - inert visual repro of the public /invite/[slug] page (invite.client.tsx) for the marketing Invite  - \\
// -  Rewards section. the real page fires five /api/v3/invites/* calls on mount, so it can't run on a    - \\
// -  public landing; this rebuilds its split visual with fixed mock data. dark-locked via the `dark`     - \\
// -  wrapper so the `rdark:` halves resolve. the surface is a STILL preview — it is frozen on one beat   - \\
// -  and never animates. the first-party Lua Aegis headline is suppressed — this surface belongs to the  - \\
// -  community owner, not to us. non-interactive — the composite owns `inert`.                           - \\
import Image                                      from 'next/image'
import { ArrowRight, ClockCircle, Copy, Gift,
         Ranking, ShieldCheck, UsersGroupRounded } from '@solar-icons/react'
import { Input }                                   from '@heroui/react'
import { AegisLogo }                               from '@/components/icons/aegis_logo'
import { DiscordLogo }                             from '@/components/icons/discord_logo'
import { public_asset_path }                       from '@/lib/public_asset_url'
import { discord_avatar_url }                      from '@/lib/discord_avatar'

// - tokens mirror the real invite panel; kept local so marketing doesn't reach into the invite route. - \\
const __t_head  = 'text-[#1b1b1b] rdark:text-white'
const __t_sub   = 'text-[#8d8d8d] rdark:text-white/50'
const __t_faint = 'text-[#9a9a9a] rdark:text-white/40'
const __inset   = 'bg-black/[0.04] rdark:bg-white/[0.06]'
const __hairline = 'border border-black/[0.06] rdark:border-white/[0.08]'
const __pill    = 'bg-[#2d2d2d] text-white rdark:bg-white rdark:text-[#1a1a1a]'

const __squircle          : React.CSSProperties = { cornerShape: 'squircle' } as React.CSSProperties
const __photo_text_shadow : React.CSSProperties = { textShadow: '0 1px 16px rgba(0,0,0,0.45)' }

// - mock identity, duplicated locally so the Ad Reward preview never has to be touched. - \\
const __user = {
  username  : '7M Context',
  avatar_url: discord_avatar_url('1118453649727823974', 'dac85d9babedc968b00e1afb7625b910'),
}

const __project = 'Atomic Hub'

// - the three reward-term rows the real page renders above the CTA. - \\
const __terms = [
  { icon: Gift,        label: '+7 whitelist days',    desc: 'Paid out for every friend who qualifies.' },
  { icon: ShieldCheck, label: 'Fraud checks running', desc: 'Alt accounts and self-invites never count.' },
  { icon: ClockCircle, label: 'Qualifies after 24h',  desc: 'Your friend has to stay active for a day.' },
]

// - mock leaderboard; the signed-in visitor is flagged so their row reads "(you)". - \\
const __leaders = [
  { rank: 1, name: 'ravenbyte',   count: 34, you: false },
  { rank: 2, name: '7M Context',  count: 21, you: true  },
  { rank: 3, name: 'kaizo.dev',   count: 17, you: false },
  { rank: 4, name: 'nullpointer', count: 12, you: false },
]

// - the beats the invite page can show. the preview is frozen on ONE of them; the list stays because - \\
// -  it is what `panel_state` is derived from.                                                        - \\
const __states = ['rules', 'link', 'leaderboard'] as const
type panel_state = typeof __states[number]

// - the frozen beat. `link` is the one that carries the pitch: the member's own invite link plus the - \\
// -  qualified / pending / earned counters right under it.                                            - \\
const __state: panel_state = 'link'

/**
 * @description the panel heading block — same scale and spacing as the real invite page, bumped up for
 *   the scaled-down marketing canvas.
 * @param {{ title: string; subtitle: string }} props
 * @returns {JSX.Element}
 */
function Heading({ title, subtitle }: { title: string; subtitle: string }) {

  return (
    <div className="mb-7 space-y-2">
      <h2 className={`text-[32px] font-medium leading-[1.12] tracking-[-1px] ${__t_head}`}>{title}</h2>
      <p className={`text-[17px] ${__t_sub}`}>{subtitle}</p>
    </div>
  )

}

/**
 * @description RULES beat — the reward terms, the requirements block, and the Discord sign-in CTA.
 * @returns {JSX.Element}
 */
function RulesBody() {

  return (
    <>
      <Heading
        title   ={`Invite friends to ${__project}`}
        subtitle="Earn +7 whitelist days for every friend you bring in — no cap, paid out automatically."
      />

      <div className="space-y-3">
        {__terms.map(({ icon: Icon, label, desc }) => (
          <div key={label} className={`flex items-start gap-3.5 rounded-2xl px-4.5 py-3.5 ${__inset}`}>
            <Icon size={19} color="currentColor" weight="Bold" className={`mt-0.5 shrink-0 ${__t_faint}`} aria-hidden />
            <div className="min-w-0">
              <p className={`text-[17px] ${__t_head}`}>{label}</p>
              <p className={`text-[14px] ${__t_faint}`}>{desc}</p>
            </div>
          </div>
        ))}
      </div>

      <div className={`mt-4 rounded-2xl px-4.5 py-3.5 ${__hairline}`}>
        <p className={`text-[15px] font-medium ${__t_head}`}>Rules &amp; Requirements</p>
        <p className={`mt-1 text-[14px] leading-relaxed ${__t_faint}`}>
          One reward per unique person. Invites from the same device or a VPN are rejected.
        </p>
      </div>

      <span className={`mt-6 flex w-full items-center justify-center gap-2.5 rounded-full px-8 py-4 text-[18px] font-medium ${__pill}`}>
        <DiscordLogo className="h-5 w-5 shrink-0" />
        Sign in with Discord
        <ArrowRight size={18} color="currentColor" weight="Linear" aria-hidden />
      </span>
    </>
  )

}

/**
 * @description LINK beat — the personal invite link with its copy affordance, then the progress block
 *   as a sibling (never nested in a card of its own), then the signed-in footnote.
 * @returns {JSX.Element}
 */
function LinkBody() {

  return (
    <>
      <Heading
        title   ={`Invite friends to ${__project}`}
        subtitle="Share your link. Every friend who stays active for 24 hours pays out."
      />

      <div className={`rounded-2xl px-4.5 py-4 ${__inset}`}>
        <p className={`mb-2.5 flex items-center gap-2 text-[15px] ${__t_faint}`}>
          <UsersGroupRounded size={16} color="currentColor" weight="Bold" aria-hidden />
          Your invite link
        </p>
        <div className="flex items-center gap-2.5">
          <div className="min-w-0 flex-1">
            <Input aria-label="Your invite link" defaultValue="luaegis.net/invite/atomic-hub/7mctx" readOnly variant="secondary" fullWidth className="!h-[48px] !rounded-xl !px-3.5 !text-[15px]" />
          </div>
          <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-xl ${__pill}`}>
            <Copy size={18} color="currentColor" weight="Linear" aria-hidden />
          </span>
        </div>
      </div>

      <div className={`mt-3 rounded-2xl px-4.5 py-4 ${__hairline}`}>
        <p className={`text-[15px] ${__t_faint}`}>Your progress</p>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          {[
            { value: '21',      label: 'Qualified' },
            { value: '3',       label: 'Pending'   },
            { value: '147 days', label: 'Earned'   },
          ].map(({ value, label }) => (
            <div key={label}>
              <p className={`text-[24px] font-medium ${__t_head}`}>{value}</p>
              <p className={`text-[14px] ${__t_faint}`}>{label}</p>
            </div>
          ))}
        </div>
      </div>

      <p className={`mt-5 flex items-center gap-2.5 text-[15px] ${__t_faint}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={__user.avatar_url} alt="" width={24} height={24} className="shrink-0 rounded-full ring-1 ring-white/15" />
        Signed in as {__user.username}
      </p>
    </>
  )

}

/**
 * @description LEADERBOARD beat — the top inviters list, with the visitor's own row flagged.
 * @returns {JSX.Element}
 */
function LeaderboardBody() {

  return (
    <>
      <Heading
        title   ="Top inviters"
        subtitle="Updated live. Only qualified invites are counted here."
      />

      <div className={`overflow-hidden rounded-2xl ${__hairline}`}>
        <p className={`flex items-center gap-2 border-b border-black/[0.06] px-4.5 py-3 text-[15px] rdark:border-white/[0.08] ${__t_faint}`}>
          <Ranking size={16} color="currentColor" weight="Bold" aria-hidden />
          This month
        </p>
        <div className="divide-y divide-black/[0.06] rdark:divide-white/[0.08]">
          {__leaders.map(({ rank, name, count, you }) => (
            <div key={name} className="flex items-center gap-4 px-4.5 py-3.5 text-[16px]">
              <span className={`w-6 shrink-0 tabular-nums ${__t_faint}`}>{rank}</span>
              <span className={`min-w-0 flex-1 truncate ${__t_head}`}>
                {name}
                {you && <span className={__t_faint}> (you)</span>}
              </span>
              <span className={`shrink-0 tabular-nums ${__t_sub}`}>{count} invites</span>
            </div>
          ))}
        </div>
      </div>

      <p className={`mt-5 text-[15px] ${__t_faint}`}>
        Rewards are paid the moment an invite qualifies — you never have to claim them.
      </p>
    </>
  )

}

/**
 * @description the left invite panel, held on the single frozen beat in `__state`. no timers and no
 *   motion — this surface is a still UI preview, not a demo that plays.
 * @returns {JSX.Element}
 */
function InvitePanel() {

  return (
    <section className="relative flex min-h-0 min-w-0 flex-1 flex-col justify-center overflow-hidden px-12">
      <div className="mx-auto w-full max-w-[500px]">
        {__state === 'rules'       && <RulesBody />}
        {__state === 'link'        && <LinkBody />}
        {__state === 'leaderboard' && <LeaderboardBody />}
      </div>
    </section>
  )

}

/**
 * @description inert visual reproduction of the public invite page, dark-locked: the frozen invite
 *   panel (left) plus the painting (right, matching the auth split's row-reverse). no first-party
 *   headline — the surface is owned by the community running the invite programme.
 * @returns {JSX.Element}
 */
export function InvitePreviewPage() {

  return (
    <div
      className="dark relative flex h-full w-full flex-row-reverse overflow-hidden bg-[#0e0e0e] text-white"
      style    ={{ letterSpacing: '-0.5px' }}
    >
      {/* RIGHT PAINTING — brand mark + legal only; the marketing headline stays suppressed here. */}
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

      {/* LEFT — invite panel, frozen on one beat */}
      <InvitePanel />
    </div>
  )

}
