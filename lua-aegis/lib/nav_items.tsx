// - lua-aegis sidebar nav items + shared nav_item type. single source of truth for desktop sidebar, - \\
// - mobile drawer, and any other surface that wants to render a parented nav (see useResolvedNav).   - \\
import { Widget, FolderWithFiles,
         UserRounded, Gift,
         LinkCircle, Settings,
         Notebook, PenNewSquare,
         History, Pulse2,
         CodeSquare, ServerSquare,
         UsersGroupRounded, Shop,
         Box, TagPrice, Bill }     from '@solar-icons/react'
import type { workspace_permission } from '@/models'

export interface nav_item {
  href          : string
  label         : string
  icon          : (active: boolean) => React.ReactNode
  section_title?: string
  exact        ?: boolean
  // - operator-only items are filtered out unless the logged-in discord_id === __OPERATOR_DISCORD_ID. - \\
  operator_only?: boolean
  permission   ?: workspace_permission
}

export const __nav_items: nav_item[] = [
  {
    href : '/dashboard',
    label: 'Overview',
    exact: true,
    icon : () => <Widget         size={16} color="currentColor" weight="Bold" />,
    permission: 'analytics_view',
  },
  {
    href : '/scripts',
    label: 'Projects',
    exact: false,
    icon : () => <FolderWithFiles size={16} color="currentColor" weight="Bold" />,
    permission: 'projects_view',
  },
  {
    href : '/users',
    label: 'Users',
    exact: false,
    icon : () => <UserRounded     size={16} color="currentColor" weight="Bold" />,
    permission: 'users_view',
  },
  {
    href : '/rewards',
    label: 'Rewards',
    exact: false,
    icon : () => <Gift            size={16} color="currentColor" weight="Bold" />,
    permission: 'rewards_view',
  },
  {
    href         : '/marketplace/storefront',
    label        : 'Storefront',
    section_title: 'Marketplace',
    exact        : false,
    icon         : () => <Shop            size={16} color="currentColor" weight="Bold" />,
    permission   : 'projects_view',
  },
  {
    href         : '/marketplace/products',
    label        : 'Products',
    exact        : false,
    icon         : () => <Box             size={16} color="currentColor" weight="Bold" />,
    permission   : 'projects_view',
  },
  {
    href         : '/marketplace/discounts',
    label        : 'Discounts',
    exact        : false,
    icon         : () => <TagPrice        size={16} color="currentColor" weight="Bold" />,
    permission   : 'projects_view',
  },
  {
    href         : '/marketplace/sales',
    label        : 'Sales',
    exact        : false,
    icon         : () => <Bill            size={16} color="currentColor" weight="Bold" />,
    permission   : 'projects_view',
  },
  {
    href         : '/integrations/discord',
    label        : 'Discord Bot',
    section_title: 'Integrations',
    exact        : false,
    icon         : () => <LinkCircle    size={16} color="currentColor" weight="Bold" />,
    permission   : 'integrations_view',
  },
  {
    href         : '/integrations/collaboration',
    label        : 'Collaboration',
    exact        : false,
    icon         : () => <UsersGroupRounded size={16} color="currentColor" weight="Bold" />,
  },
  {
    href         : '/settings/profile',
    label        : 'Settings',
    section_title: 'Personal',
    exact        : false,
    icon         : () => <Settings      size={16} color="currentColor" weight="Bold" />,
  },
  {
    href         : '/sync/executor-fingerprinting/logs',
    label        : 'Logs',
    section_title: 'Operator',
    exact        : false,
    operator_only: true,
    icon         : () => <History       size={16} color="currentColor" weight="Bold" />,
  },
  {
    href         : '/sync/system',
    label        : 'System',
    exact        : false,
    operator_only: true,
    icon         : () => <Pulse2        size={16} color="currentColor" weight="Bold" />,
  },
  {
    href         : '/sync/loader',
    label        : 'Loader',
    exact        : false,
    operator_only: true,
    icon         : () => <CodeSquare    size={16} color="currentColor" weight="Bold" />,
  },
  {
    href         : '/sync/affiliate',
    label        : 'Affiliates',
    exact        : false,
    operator_only: true,
    icon         : () => <Gift          size={16} color="currentColor" weight="Bold" />,
  },
  {
    href         : '/sync/redis',
    label        : 'Redis',
    exact        : false,
    operator_only: true,
    icon         : () => <ServerSquare  size={16} color="currentColor" weight="Bold" />,
  },
]

// - secondary "resources" group — shown in the dashboard mobile drawer below the main nav - \\
export const __resource_items: nav_item[] = [
  {
    href : '/docs',
    label: 'Docs',
    exact: false,
    icon : () => <Notebook        size={16} color="currentColor" weight="Bold" />,
  },
  {
    href : '/blog',
    label: 'Blog',
    exact: false,
    icon : () => <PenNewSquare    size={16} color="currentColor" weight="Bold" />,
  },
  {
    href : '/changelogs',
    label: 'Changelogs',
    exact: false,
    icon : () => <History         size={16} color="currentColor" weight="Bold" />,
  },
]
