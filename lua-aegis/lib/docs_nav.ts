// - documentation sidebar nav data. groups → items. items can be plain page links or anchored - \\
// - links (href contains "#…") that point inside a multi-section page like /docs/api.            - \\

export interface docs_nav_item {
  href  : string
  label : string
  exact?: boolean
}

export interface docs_nav_group {
  title: string
  items: docs_nav_item[]
}

export const __docs_nav: docs_nav_group[] = [
  {
    title: 'Get Started',
    items: [
      { href: '/docs',             label: 'Introduction', exact: true },
      { href: '/docs/get-started', label: 'API key + first call' },
    ],
  },
  {
    title: 'API Reference',
    items: [
      { href: '/docs/api#overview',       label: 'Overview' },
      { href: '/docs/api#auth',           label: 'Authentication' },
      { href: '/docs/api#account',        label: 'Account' },
      { href: '/docs/api#projects',       label: 'Projects' },
      { href: '/docs/api#scripts',        label: 'Scripts' },
      { href: '/docs/api#users',          label: 'Users (per project)' },
      { href: '/docs/api#sessions',       label: 'Sessions' },
      { href: '/docs/api#keys',           label: 'Key check' },
      { href: '/docs/api#integrations',   label: 'Discord integration' },
      { href: '/docs/api#rate-limits',    label: 'Rate limits' },
      { href: '/docs/api#errors',         label: 'Errors' },
    ],
  },
  {
    title: 'Ad Rewards',
    items: [
      { href: '/docs/ads#overview',     label: 'How rewards work' },
      { href: '/docs/ads#dashboard',    label: 'Create a reward' },
      { href: '/docs/ads#checkpoints',  label: 'Checkpoints + providers' },
      { href: '/docs/ads#discord-gate', label: 'Discord OAuth gate' },
      { href: '/docs/ads#key-mint',     label: 'Where the key is minted' },
      { href: '/docs/ads#postbacks',    label: 'Postbacks (Lootlabs)' },
    ],
  },
  {
    title: 'Roblox Tooling',
    items: [
      { href: '/docs/sdk-key-check',  label: 'SDK library' },
      { href: '/docs/macros/luraph',  label: 'Luraph macros' },
      { href: '/docs/macros/luaegis', label: 'Loader internals' },
    ],
  },
]
