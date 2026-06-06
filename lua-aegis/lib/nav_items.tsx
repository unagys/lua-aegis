// - lua-aegis sidebar nav items + shared nav_item type. single source of truth for desktop sidebar, - \\
// - mobile drawer, and any other surface that wants to render a parented nav (see useResolvedNav).   - \\
import { Widget, FolderWithFiles,
         UserRounded, Gift,
         LinkCircle, Settings,
         Notebook, PenNewSquare,
         History, Pulse2,
         CodeSquare, ServerSquare } from '@solar-icons/react'

export interface nav_item {
  href          : string
  label         : string
  icon          : (active: boolean) => React.ReactNode
  section_title?: string
  exact        ?: boolean
  // - operator-only items are filtered out unless the logged-in discord_id === __OPERATOR_DISCORD_ID. - \\
  operator_only?: boolean
}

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
  {
    href         : '/settings/profile',
    label        : 'Settings',
    section_title: 'Personal',
    exact        : false,
    icon         : (a) => <Settings      size={16} color={a ? '#fff' : 'rgba(255,255,255,0.35)'} weight="Bold" />,
  },
  {
    href         : '/sync/executor-fingerprinting/logs',
    label        : 'Logs',
    section_title: 'Operator',
    exact        : false,
    operator_only: true,
    icon         : (a) => <History       size={16} color={a ? '#fff' : 'rgba(255,255,255,0.35)'} weight="Bold" />,
  },
  {
    href         : '/sync/system',
    label        : 'System',
    exact        : false,
    operator_only: true,
    icon         : (a) => <Pulse2        size={16} color={a ? '#fff' : 'rgba(255,255,255,0.35)'} weight="Bold" />,
  },
  {
    href         : '/sync/loader',
    label        : 'Loader',
    exact        : false,
    operator_only: true,
    icon         : (a) => <CodeSquare    size={16} color={a ? '#fff' : 'rgba(255,255,255,0.35)'} weight="Bold" />,
  },
  {
    href         : '/sync/redis',
    label        : 'Redis',
    exact        : false,
    operator_only: true,
    icon         : (a) => <ServerSquare  size={16} color={a ? '#fff' : 'rgba(255,255,255,0.35)'} weight="Bold" />,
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

