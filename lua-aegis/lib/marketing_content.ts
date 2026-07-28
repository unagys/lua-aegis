// - lua-aegis marketing copy. all sections live here as constants — components in components/        - \\
// -  marketing/ pull strings from this file so copy edits don't require touching JSX.                   - \\
// -  copy is value-led — outcomes over mechanisms. every numeric claim still maps to a real           - \\
// -  primitive in the codebase; the surface language stays high-level and platform-positioned.         - \\

// !!! HERO !!! \\

// - headline + brand on its own emerald line. line1 reads as a verb-phrase, line2_brand completes it. - \\
export const MARKETING_HERO = {
  headline : {
    line1     : 'Protect your Roblox scripts with',
    line2_brand: 'Lua Aegis',
  },
  // - subhead is platform-positioning: one product covering the full lifecycle of a Roblox script. - \\
  subhead  : 'Run your Roblox script like a real product. Protection, keys, dashboards, the lot.',
  primary  : { label: 'Get started', href: '/login?tab=signup' },
  secondary: { label: 'Sign in',     href: '/login'            },
}

// !!! IN-GAME MESSAGING (section 2) !!! \\

export const MARKETING_TELEMETRY = {
  headline_line1: 'Shutdown users.',
  headline_line2: 'Not your scripts.',
  subhead       : 'Kick a session with your own custom message. No script push, no redeploy.',

  preview: {
    src   : '/assets/rewards/landing/preview1.png',
    width : 1236,
    height: 811,
    alt   : 'Shutdown Session modal next to the matching in-game Roblox kick toast',
  },
}

// !!! SCRIPT MANAGEMENT (section 3) !!! \\

export const MARKETING_MANAGEMENT = {
  headline_line1: 'Your entire library.',
  headline_line2: 'In a single workspace.',
  subhead       : 'Every script you’ve published lives in one workspace. Push updates, flip settings, or shut something down without tab-hopping.',

  preview: {
    src   : '/assets/rewards/landing/wowtiah.svg',
    width : 1673,
    height: 1481,
    alt   : 'Projects dashboard with rotated Manage modal floating top-left and Overview modal bottom-right',
  },
}

// !!! USER MODERATION (section 4) !!! \\

export const MARKETING_USERS = {
  headline_line1: 'Know your audience.',
  headline_line2: 'Act on what you see.',
  subhead       : 'See what each user is doing and deal with the noisy ones from the dashboard.',

  preview: {
    src   : '/assets/rewards/landing/section3.png',
    width : 2130,
    height: 1767,
    alt   : 'Users dashboard with floating profile, manage, and active-sessions modal cards',
  },
}

// !!! AD REWARD (section 4.5) !!! \\

// - sits between Users and Analytics. pitch: monetize scripts via ad-gated key rewards — creators - \\
// -  set the access rules (the Edit Reward modal Access tab), visitors watch an ad to unlock a key   - \\
// -  (the public ad-reward page). the visual is a LIVE auto-cycling deck of those surfaces, built in - \\
// -  components/marketing/ad_reward_* — so there's no baked `preview` asset here.                    - \\
export const MARKETING_AD_REWARD = {
  headline_line1: 'Monetize your scripts.',
  headline_line2: 'They watch, you earn.',
  subhead       : 'Visitors unlock a key by watching an ad, and you earn from the traffic. Set the duration, cooldown, and exactly who qualifies, right down to country and browser.',
}

// !!! STOREFRONT (section 4.6) !!! \\

// - sits between Ad Reward and Invite Rewards, forming the monetisation cluster. pitch: sell keys - \\
// -  directly from a hosted storefront — the buyer picks a tier and pays, the owner defines the      - \\
// -  tiers in the New product modal. the visual is a LIVE auto-cycling deck built in                  - \\
// -  components/marketing/storefront_* — so there's no baked `preview` asset here.                    - \\
export const MARKETING_STOREFRONT = {
  headline_line1: 'Sell your scripts.',
  headline_line2: 'Straight from your own store.',
  subhead       : 'A hosted storefront with your branding, your prices, your gateway. Buyers pick a tier, pay, and get a key the moment it clears — no tickets, no manual whitelisting.',
}

// !!! INVITE REWARDS (section 4.7) !!! \\

// - closes the monetisation cluster. pitch: members bring members and earn what the owner sets — - \\
// -  the public invite page (link + progress + leaderboard) plus the owner's config modal. LIVE    - \\
// -  deck in components/marketing/invite_* — no baked `preview` asset here either.                  - \\
export const MARKETING_INVITE = {
  headline_line1: 'Your users bring users.',
  headline_line2: 'You decide what they earn.',
  subhead       : 'Every member gets an invite link and earns on each qualified invite — whitelist days, free keys, Discord roles, points, or cash. Budget caps and fraud checks are built in.',
}

// !!! ANALYTICS (section 5) !!! \\

// - one logo/flag entry inside an icon-row stat cell. `src` is a public-path asset. - \\
export interface MarketingStatIcon {
  src: string
  alt: string
}

export interface MarketingAnalyticsStat {
  label      : string
  color_class: string
  // - text value for the default cell. omitted on icon-row cells. - \\
  value?     : string
  // - cell render mode. default → text value. 'platforms' → OS glyphs.                  - \\
  // -  'logos' → rounded app-icon tiles (games / executors). 'flags' → circular flags.   - \\
  kind?      : 'platforms' | 'logos' | 'flags'
  // - icon set for the 'logos' / 'flags' kinds, rendered with a dashboard-style back-glow. - \\
  icons?     : MarketingStatIcon[]
  // - 'logos' cells default to a framed tile. set false for bare marks (icon + glow only). - \\
  framed?    : boolean
}

export const MARKETING_ANALYTICS = {
  headline_line1: 'Analytics',
  headline_line2: 'From every angle.',
  subhead       : 'Where your users are, what they’re playing, and which executor they’re using. Per user, per script, per day.',

  axis: ['60 days ago', '30 days ago', 'Today'],

  // - 4 dimensions surfaced in the dashboard. labels stay product-honest about what's rendered. - \\
  // -  cells 2-4 showcase real game / executor / region marks instead of placeholder text.       - \\
  stats: [
    { label: 'Device Split',   color_class: 'text-white',        value: 'Desktop / Mobile', kind: 'platforms' },
    { label: 'Top Games',      color_class: 'text-emerald-400',  kind: 'logos', icons: [
      { src: '/assets/marketing/games/bloxfruits.png',   alt: 'Blox Fruits'           },
      { src: '/assets/marketing/games/fishit.png',       alt: 'Fish It'               },
      { src: '/assets/marketing/games/growagarden.png',  alt: 'Grow a Garden'         },
      { src: '/assets/marketing/games/sailorpiece.png',  alt: 'Sailor Piece'          },
      { src: '/assets/marketing/games/cdid.png',         alt: 'Car Driving Indonesia' },
    ] },
    { label: 'Top Executors',  color_class: 'text-violet-400',   kind: 'logos', framed: false, icons: [
      { src: '/assets/marketing/executors/potassium.png', alt: 'Potassium' },
      { src: '/assets/marketing/executors/wave.png',      alt: 'Wave'      },
      { src: '/assets/marketing/executors/delta.png',     alt: 'Delta'     },
      { src: '/assets/marketing/executors/volt_icon.svg', alt: 'Volt'      },
      { src: '/assets/marketing/executors/codex.png',     alt: 'Codex'     },
    ] },
    { label: 'Top Regions',    color_class: 'text-amber-400',    kind: 'flags', icons: [
      { src: '/assets/marketing/flags/id.svg', alt: 'Indonesia'     },
      { src: '/assets/marketing/flags/us.svg', alt: 'United States' },
      { src: '/assets/marketing/flags/kr.svg', alt: 'South Korea'   },
      { src: '/assets/marketing/flags/sg.svg', alt: 'Singapore'     },
      { src: '/assets/marketing/flags/br.svg', alt: 'Brazil'        },
    ] },
  ] satisfies MarketingAnalyticsStat[],
}

// !!! SECURITY / WORLDWIDE (section 5.5) !!! \\

// - sits right after Analytics. copy is a reworded take on "a stability-first approach to whitelist - \\
// -  security" — leans on the world-map visual: worldwide edge regions, always-online, nearest-node.  - \\
export const MARKETING_SECURITY = {
  headline_line1: 'Stable by design.',
  headline_line2: 'Secure by default.',
  subhead       : 'Your whitelist runs from regions worldwide, so every user connects to the nearest node. It stays fast and online wherever they execute.',
}

// !!! PRICING (section 6) !!! \\

// - 4 tiers (Starter / Pro / Pro+ / Max), Pro+ highlighted as "Popular". each tier surfaces both       - \\
// -  USD and IDR prices (lua-aegis is ID-first, IDR is the friendlier number for local creators).      - \\
// -  layout uses borderless cards in a 4-col grid with vertical dividers + an "All X features, plus:"   - \\
// -  inheritance line on tiers 2-4. limits below are the planned tier ceilings — keep this copy in sync  - \\
// -  with the rollout schedule.                                                                          - \\

export type MarketingPricingFeatureIcon =
  | 'key' | 'shield' | 'code' | 'folder' | 'server' | 'link'
  | 'user-block' | 'crown' | 'infinity' | 'bolt' | 'headphones' | 'shop'

export interface MarketingPricingFeature {
  icon : MarketingPricingFeatureIcon
  label: string
}

export interface MarketingPricingTier {
  name         : string
  description  : string
  // - billable-plan key for the paid tiers — the price is read from PLAN_PRICING (lib/pricing.ts) so   - \\
  // -  the landing surface shows the same discounted + struck-through price as /buy. null = Free tier.  - \\
  plan         : 'pro' | 'pro_plus' | 'max' | null
  price_usd    : number
  price_idr    : string
  highlighted  : boolean
  inherits_from: string | null
  cta_label    : string
  cta_href     : string
  cta_variant  : 'ghost' | 'emerald' | 'white'
  features     : MarketingPricingFeature[]
}

export const MARKETING_PRICING = {
  headline_line1: 'Plans for every stage.',
  headline_line2: 'Pick what fits.',
  subhead       : 'Start small and upgrade when you outgrow it. Every plan ships with the full toolkit; the ceilings are what change.',

  tiers: [
    {
      name         : 'Free',
      description  : 'Solo creators getting started — free, no card needed.',
      plan         : null,
      price_usd    : 0,
      price_idr    : 'Free',
      highlighted  : false,
      inherits_from: null,
      cta_label    : 'Start for free',
      cta_href     : '/login?tab=signup',
      cta_variant  : 'ghost',
      features     : [
        { icon: 'key',      label: '500 active keys'         },
        { icon: 'infinity', label: '20 obfuscations / month' },
        { icon: 'code',     label: '4 active scripts'        },
        { icon: 'folder',   label: '1 project folder'        },
        { icon: 'server',   label: 'Full developer access'   },
        { icon: 'link',     label: 'Webhook integrations'    },
      ],
    },
    {
      name         : 'Pro',
      description  : 'Developers running a growing catalog.',
      plan         : 'pro',
      price_usd    : 11,
      price_idr    : 'Rp 179K',
      highlighted  : false,
      inherits_from: 'Everything in Free, plus:',
      cta_label    : 'Upgrade to Pro',
      cta_href     : '/buy',
      cta_variant  : 'ghost',
      features     : [
        { icon: 'key',        label: '2,000 active keys'        },
        { icon: 'infinity',   label: 'Unlimited obfuscations'   },
        { icon: 'code',       label: '10 active scripts'        },
        { icon: 'folder',     label: '5 project folders'        },
        { icon: 'crown',      label: 'Free-For-All mode'        },
        { icon: 'user-block', label: 'Custom shutdown messages' },
        { icon: 'shop',       label: 'Storefront + payments'    },
        { icon: 'bolt',       label: 'REST API — 60 / 20s'      },
      ],
    },
    {
      name         : 'Pro+',
      description  : 'Studios with paying customers and a real community.',
      plan         : 'pro_plus',
      price_usd    : 22,
      price_idr    : 'Rp 359K',
      highlighted  : true,
      inherits_from: 'Everything in Pro, plus:',
      cta_label    : 'Upgrade to Pro+',
      cta_href     : '/buy',
      cta_variant  : 'emerald',
      features     : [
        { icon: 'key',      label: '15,000 active keys'     },
        { icon: 'infinity', label: 'Unlimited obfuscations' },
        { icon: 'code',     label: '25 active scripts'      },
        { icon: 'folder',   label: '15 project folders'     },
        { icon: 'bolt',     label: 'REST API — 120 / 20s'   },
      ],
    },
    {
      name         : 'Max',
      description  : 'Studios pushing serious traffic every day.',
      plan         : 'max',
      price_usd    : 45,
      price_idr    : 'Rp 735K',
      highlighted  : false,
      inherits_from: 'Everything in Pro+, plus:',
      cta_label    : 'Get Max',
      cta_href     : '/buy',
      cta_variant  : 'white',
      features     : [
        { icon: 'key',        label: '150,000 active keys'         },
        { icon: 'infinity',   label: 'Unlimited obfuscations'      },
        { icon: 'folder',     label: 'Unlimited scripts + folders' },
        { icon: 'server',     label: 'REST API — no rate limit'    },
        { icon: 'bolt',       label: 'Priority developer access'   },
        { icon: 'headphones', label: 'Priority support'            },
      ],
    },
  ] satisfies MarketingPricingTier[],
}

// !!! PRICING COMPARISON TABLE (pricing page only) !!! \\

// - side-by-side feature matrix shown under the tier cards on `/pricing`. column order tracks  - \\
// -  MARKETING_PRICING.tiers (Starter, Pro, Pro+, Max). a cell is either a literal string, `true`  - \\
// -  (included → check), or `false` (not included → dash). every value here is derived from the      - \\
// -  tier feature lists above — keep the two in sync when limits change.                              - \\

export type MarketingComparisonCell = string | boolean

export interface MarketingComparisonRow {
  label : string
  values: [MarketingComparisonCell, MarketingComparisonCell, MarketingComparisonCell, MarketingComparisonCell]
}

export const MARKETING_PRICING_COMPARISON = {
  // - short qualifier under each tier name in the table header. tracks the tier descriptions. - \\
  taglines: ['Solo', 'Growing', 'Studio', 'Heavy traffic'] as const,

  rows: [
    { label: 'Active keys',             values: ['500', '2,000', '15,000', '150,000']                },
    { label: 'Obfuscations / month',    values: ['20', 'Unlimited', 'Unlimited', 'Unlimited']       },
    { label: 'Active scripts',          values: ['4', '10', '25', 'Unlimited']                       },
    { label: 'Project folders',         values: ['1', '5', '15', 'Unlimited']                        },
    { label: 'Reward checkpoints',      values: ['15', '50', '70', 'Unlimited']                      },
    { label: 'Free-For-All mode',       values: [false, true, true, true]                            },
    { label: 'Webhook integrations',    values: [true, true, true, true]                             },
    { label: 'Custom shutdown message', values: [false, true, true, true]                            },
    { label: 'Dashboard access',        values: ['Full', 'Full', 'Full', 'Priority']                 },
    { label: 'REST API access',         values: [false, true, true, true]                            },
    { label: 'API rate limit',          values: [false, '60 / 20s', '120 / 20s', 'No limit']         },
    { label: 'Priority support',        values: [false, false, false, true]                          },
  ] satisfies MarketingComparisonRow[],
}

// !!! FAQ (section 7) !!! \\

export interface MarketingFAQItem {
  question: string
  answer  : string
}

export const MARKETING_FAQ = {
  headline_line1: 'Common questions.',
  headline_line2: 'Clear answers.',
  subhead       : 'Stuff people ask before signing up.',

  items: [
    {
      question: 'How are my scripts protected?',
      answer  : 'Every script runs through Luraph before it ships. We don’t roll our own.',
    },
    {
      question: 'What happens to my source code?',
      answer  : 'It’s deleted the moment obfuscation finishes. We keep the protected build, not your source.',
    },
    {
      question: 'Do you store my source anywhere?',
      answer  : 'No. Only the obfuscated output stays on our servers.',
    },
    {
      question: 'Where are your servers?',
      answer  : 'Singapore, US East, and Europe. Your requests go to whichever one is closest.',
    },
    {
      question: 'Can I sell keys directly?',
      answer  : 'Yes. Your storefront takes payments through Stripe, PayPal, Midtrans, or Xendit, and hands the buyer a key the moment the payment clears.',
    },
    {
      question: 'Can my users earn rewards for inviting people?',
      answer  : 'Yes. Every member gets an invite link, and you set what a qualified invite pays — whitelist days, a free key, a Discord role, points, or cash.',
    },
  ] satisfies MarketingFAQItem[],
}

// !!! FOOTER !!! \\

// - combined closing-CTA + footer card. one big gradient-mesh card closes the page: oversized CTA      - \\
// -  headline + button up top, then the footer row (newsletter, link columns, socials) below, with     - \\
// -  copyright + legal links centered at the very bottom.                                                - \\
// -                                                                                                      - \\
// - link routing notes:                                                                                  - \\
// -   - #pricing / #faq are anchors and require id="pricing" / id="faq" on those section components.    - \\
// -   - /api, /about, /discord, /contact are confirmed routes in app/.                                    - \\
// -   - /privacy-policy, /terms, /cookies are the marketing legal pages (app/(marketing)/*), rendered    - \\
// -     by MarketingLegalShell from data in lib/legal_content.ts.                                          - \\

export interface MarketingFooterLink {
  label: string
  href : string
}

export interface MarketingFooterColumn {
  heading: string
  links  : MarketingFooterLink[]
}

export type MarketingFooterSocialIcon = 'discord'

export interface MarketingFooterSocial {
  label: string
  href : string
  icon : MarketingFooterSocialIcon
}

// - vanity short-link served on redirect.luaegis.net. one place to change the destination if the - \\
// -  invite ever rotates. used by footer Discord chip + Company → Contact + any other "Join our   - \\
// -  Discord" CTA on the marketing surface.                                                       - \\
const __discord_redirect = 'https://redirect.luaegis.net/discord'

export const MARKETING_FOOTER = {
  brand      : 'Lua Aegis',
  copyright  : `© ${new Date().getFullYear()} by.Synced Code Corp. All rights reserved.`,

  // - closing CTA that sits at the top of the footer card. two stacked display lines + one button. - \\
  cta: {
    line1 : 'Ready to lock down',
    line2 : 'your scripts?',
    button: { label: 'Get started', href: '/login?tab=signup' },
  },

  // - Discord link routes through redirect.luaegis.net so the invite URL can be rotated server-side - \\
  // - without touching any client code. middleware handles the 302 → discord.gg/qeMAFDWrn6.          - \\
  socials: [
    { label: 'Discord', href: __discord_redirect, icon: 'discord' },
  ] satisfies MarketingFooterSocial[],

  columns: [
    {
      heading: 'Product',
      links  : [
        { label: 'Pricing',        href: '/#pricing'         },
        { label: 'Store',          href: '/#store'           },
        { label: 'Invite Rewards', href: '/#invite-rewards'  },
        { label: 'FAQ',            href: '/#faq'             },
        { label: 'Get started',    href: '/login?tab=signup' },
      ],
    },
    {
      heading: 'Resources',
      links  : [
        { label: 'API References', href: '/docs/api-reference' },
        { label: 'User Manual',    href: '/docs/user-manual'   },
      ],
    },
    {
      heading: 'Company',
      links  : [
        { label: 'Contact', href: __discord_redirect },
      ],
    },
  ] satisfies MarketingFooterColumn[],

  legal_links: [
    { label: 'Privacy Policy',   href: '/privacy-policy' },
    { label: 'Terms of Service', href: '/terms'          },
    { label: 'Cookies Settings', href: '/cookies'        },
  ] satisfies MarketingFooterLink[],
}
