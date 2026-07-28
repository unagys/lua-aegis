// - documentation sidebar nav data. groups → items. items can be plain page links or anchored - \\
// - links (href contains "#…") that point inside a multi-section page.                          - \\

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
      { href: '/docs',             label: 'Introduction',        exact: true },
      { href: '/docs/get-started', label: 'API key + first call'             },
      { href: '/docs/discord-bot', label: 'Discord bot'                      },
    ],
  },
  {
    title: 'User Manual',
    items: [
      { href: '/docs/user-manual',              label: 'Overview',           exact: true },
      { href: '/docs/user-manual/projects',     label: 'Projects & Scripts'              },
      { href: '/docs/user-manual/whitelisting', label: 'Whitelisting'                    },
      { href: '/docs/user-manual/hwid-reset',   label: 'HWID reset'                },
      { href: '/docs/user-manual/sessions',     label: 'Sessions'                  },
      { href: '/docs/user-manual/blacklist',                  label: 'Blacklist'                   },
      { href: '/docs/user-manual/key-freezing',               label: 'Freezing keys'               },
      { href: '/docs/user-manual/store',                      label: 'Store'                       },
      { href: '/docs/user-manual/invite-rewards',             label: 'Invite Rewards'              },
      { href: '/docs/user-manual/referrals',                  label: 'Referrals'                   },
      { href: '/docs/user-manual/discord-bot-configuration',  label: 'Discord bot configuration'   },
      { href: '/docs/user-manual/key-check-library',          label: 'Key Check Library'           },
      { href: '/docs/user-manual/faq',                        label: 'FAQ'                         },
    ],
  },
  {
    title: 'API Reference',
    items: [
      { href: '/docs/api-reference',                  label: 'Overview',                  exact: true },
      { href: '/docs/api-reference/account',          label: 'Account'                                },
      { href: '/docs/api-reference/projects',         label: 'Projects'                               },
      { href: '/docs/api-reference/users',            label: 'Users'                                  },
      { href: '/docs/api-reference/bans',             label: 'Ban / Unban'                            },
      { href: '/docs/api-reference/sessions',         label: 'Sessions'                               },
      { href: '/docs/api-reference/reset-hwid',       label: 'Reset HWID'                             },
      { href: '/docs/api-reference/user-stats',       label: 'User stats'                             },
      { href: '/docs/api-reference/redeem',           label: 'Redeem key'                             },
      { href: '/docs/api-reference/store',            label: 'Store'                                  },
      { href: '/docs/api-reference/invites',          label: 'Invite Rewards'                         },
      { href: '/docs/api-reference/analytics',        label: 'Analytics'                              },
    ],
  },
  {
    title: 'Macros',
    items: [
      { href: '/docs/macros/luraph',  label: 'Luraph Macros'  },
      { href: '/docs/macros/luaegis', label: 'Luaegis Macros' },
    ],
  },
]
