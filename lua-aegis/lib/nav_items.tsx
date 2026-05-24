// - lua-aegis sidebar nav items shared across layout + mobile trigger - \\
import { Widget, FolderWithFiles,
         UserRounded, Gift,
         LinkCircle,
         Notebook, PenNewSquare,
         History, WalletMoney,
         Key, UsersGroupRounded,
         ShieldCheck }              from '@solar-icons/react'
import type { nav_item }            from '@/components/layout/sidebar'

export const __nav_items: nav_item[] = [
  {
    href : '/dashboard',
    label: 'Overview',
    exact: true,
    icon : (a) => <Widget         size={16} color={a ? '#fff' : 'rgba(255,255,255,0.35)'} weight="Bold" />,
  },
  {
    href : '/scripts',
    label: 'Projects',
    exact: false,
    icon : (a) => <FolderWithFiles size={16} color={a ? '#fff' : 'rgba(255,255,255,0.35)'} weight="Bold" />,
  },
  {
    href : '/users',
    label: 'Users',
    exact: false,
    icon : (a) => <UserRounded     size={16} color={a ? '#fff' : 'rgba(255,255,255,0.35)'} weight="Bold" />,
  },
  {
    href : '/rewards',
    label: 'Rewards',
    exact: false,
    icon : (a) => <Gift            size={16} color={a ? '#fff' : 'rgba(255,255,255,0.35)'} weight="Bold" />,
  },
  {
    href         : '/integrations/discord',
    label        : 'Discord Bot',
    section_title: 'Integrations',
    exact        : false,
    icon         : (a) => <LinkCircle    size={16} color={a ? '#fff' : 'rgba(255,255,255,0.35)'} weight="Bold" />,
  },
]

// - secondary "resources" group — shown in the dashboard mobile drawer below the main nav - \\
export const __resource_items: nav_item[] = [
  {
    href : '/docs',
    label: 'Docs',
    exact: false,
    icon : (a) => <Notebook        size={16} color={a ? '#fff' : 'rgba(255,255,255,0.35)'} weight="Bold" />,
  },
  {
    href : '/blog',
    label: 'Blog',
    exact: false,
    icon : (a) => <PenNewSquare    size={16} color={a ? '#fff' : 'rgba(255,255,255,0.35)'} weight="Bold" />,
  },
  {
    href : '/changelogs',
    label: 'Changelogs',
    exact: false,
    icon : (a) => <History         size={16} color={a ? '#fff' : 'rgba(255,255,255,0.35)'} weight="Bold" />,
  },
]

// - /settings sidebar items — mirrors the desktop settings sidebar, surfaced in the mobile drawer - \\
export const __settings_items: nav_item[] = [
  {
    href : '/settings/profile',
    label: 'Profile',
    exact: false,
    icon : (a) => <UserRounded       size={16} color={a ? '#fff' : 'rgba(255,255,255,0.35)'} weight="Bold" />,
  },
  {
    href : '/settings/billing',
    label: 'Billing',
    exact: false,
    icon : (a) => <WalletMoney       size={16} color={a ? '#fff' : 'rgba(255,255,255,0.35)'} weight="Bold" />,
  },
  {
    href : '/settings/api_tokens',
    label: 'API tokens',
    exact: false,
    icon : (a) => <Key               size={16} color={a ? '#fff' : 'rgba(255,255,255,0.35)'} weight="Bold" />,
  },
  {
    href : '/settings/referral',
    label: 'Referral',
    exact: false,
    icon : (a) => <UsersGroupRounded size={16} color={a ? '#fff' : 'rgba(255,255,255,0.35)'} weight="Bold" />,
  },
  {
    href : '/settings/data_privacy',
    label: 'Data & Privacy',
    exact: false,
    icon : (a) => <ShieldCheck       size={16} color={a ? '#fff' : 'rgba(255,255,255,0.35)'} weight="Bold" />,
  },
]
