export type marketing_resource_icon = 'discord' | 'docs'

export interface marketing_resource_action {

  label   : string
  href    : string
  icon    : marketing_resource_icon
  external: boolean

}

export interface marketing_resource_item {

  title       : string
  description : string
  action      : marketing_resource_action

}

export interface marketing_resource_detail {

  label: string
  value: string
  href ?: string

}

export interface marketing_resource_page {

  label       : string
  title       : string
  description : string
  actions     : readonly marketing_resource_action[]
  details?    : readonly marketing_resource_detail[]
  items?      : readonly marketing_resource_item[]

}

const __discord_action = {
  label   : 'Open Discord',
  href    : 'https://redirect.luaegis.net/discord',
  icon    : 'discord',
  external: true,
} as const satisfies marketing_resource_action

const __docs_action = {
  label   : 'Read the docs',
  href    : '/docs',
  icon    : 'docs',
  external: false,
} as const satisfies marketing_resource_action

export const __contact_resource: marketing_resource_page = {

  label      : 'Contact',
  title      : 'Need help with Lua Aegis?',
  description: 'Lua Aegis is operated by ATOMIK LANCAR JAYA. Reach the business team for product, billing, or account questions.',
  actions    : [__discord_action, __docs_action],
  details    : [

    {
      label: 'Registered business',
      value: 'ATOMIK LANCAR JAYA (Sole Proprietorship), operating the Lua Aegis brand',
    },
    {
      label: 'Registered business address',
      value: 'Kampung Gunungsari, RT 003/RW 003, Bojongmanggu, Pameungpeuk, Bandung Regency, West Java 40376, Indonesia',
    },
    {
      label: 'Monitored business email',
      value: 'nurlaelapermana1202@gmail.com',
      href : 'mailto:nurlaelapermana1202@gmail.com',
    },
    {
      label: 'Monitored phone',
      value: '+62 895-4184-25934',
      href : 'tel:+62895418425934',
    },
    {
      label: 'Support availability',
      value: 'Monday–Friday, 09:00–18:00 WIB. Discord and email messages may receive replies outside these hours.',
    },
    {
      label: 'Platform notice',
      value: 'Lua Aegis is independent and is not affiliated with, sponsored by, or endorsed by Roblox Corporation.',
    },

  ],
  items      : [

    {
      title      : 'Documentation',
      description: 'Find setup steps and product guidance in the docs.',
      action     : __docs_action,
    },

  ],

}
