import type {
  dashboard_snapshot,
  fixture_state,
  nav_group,
} from './playground.models'

export const __nav_groups: nav_group[] = [
  {
    label: 'Product hub',
    items: [
      { id: 'overview', label: 'Overview', icon: 'home', active: true },
      { id: 'projects', label: 'Projects', icon: 'folder', badge: '2' },
      { id: 'users', label: 'Users', icon: 'users', badge: '1.2k' },
      { id: 'rewards', label: 'Rewards', icon: 'gift' },
    ],
  },
  {
    label: 'Marketplace',
    items: [
      { id: 'storefront', label: 'Storefront', icon: 'shop' },
      { id: 'products', label: 'Products', icon: 'box', badge: '5' },
      { id: 'discounts', label: 'Discounts', icon: 'tag' },
      { id: 'sales', label: 'Sales', icon: 'bill' },
    ],
  },
  {
    label: 'Integrations',
    items: [
      { id: 'discord-bot', label: 'Discord Bot', icon: 'link' },
      { id: 'collaboration', label: 'Collaboration', icon: 'collaboration' },
    ],
  },
  {
    label: 'Personal',
    items: [
      { id: 'settings', label: 'Settings', icon: 'settings' },
    ],
  },
]

const __default_snapshot: dashboard_snapshot = {
  state: 'default',
  hero: {
    title: 'Lua Aegis workspace',
    description: 'Live protection signals from executions, users, loader health, rewards, and project activity.',
    primary_action: 'Projects',
  },
  integration: {
    provider: 'Discord',
    title: 'Connect Discord Bot',
    description: 'Manage whitelist, keys, and customer access from your Discord server.',
    action: 'Connect Discord',
    icon: 'link',
  },
  metrics: [
    {
      id: 'executions',
      label: 'Total Executions',
      period: 'Last 7 days',
      tone: 'info',
      icon: 'code',
      points: [34, 42, 38, 54, 48, 68, 76, 72, 88, 84, 96],
      footer_label: '24,892 total · 2,304 today',
    },
    {
      id: 'active_users',
      label: 'Total Users',
      period: 'Last 7 days',
      tone: 'accent',
      icon: 'users',
      points: [42, 45, 51, 48, 62, 58, 66, 74, 68, 82, 86],
      footer_label: '1,284 users · 68 active',
    },
    {
      id: 'blocked',
      label: 'Crackers Banned',
      period: 'Last 7 days',
      tone: 'warn',
      icon: 'shield',
      points: [78, 68, 74, 62, 66, 52, 56, 48, 42, 36, 28],
      footer_label: '342 banned · 98.8% blocked',
    },
  ],
  status_items: [
    { id: 'loader', label: 'Loader delivery', detail: 'Serving normally', tone: 'good', value: '99.97%' },
    { id: 'api', label: 'API gateway', detail: 'All regions operational', tone: 'good', value: '99.99%' },
    { id: 'events', label: 'Event pipeline', detail: 'Processing normally', tone: 'good', value: '1.2s' },
  ],
  activity: {
    title: 'Execution activity',
    description: 'Protected runs across Lua Aegis',
    total: '2,406 executions',
    subtitle: 'Activity in the last year',
    cells: [
      0, 1, 1, 2, 0, 3, 2, 1, 0, 2, 3, 1, 4, 2, 1, 0, 3, 2, 4, 3, 1, 0, 2, 1, 3, 4, 2, 0, 1, 2, 3, 1, 0, 2, 4,
      1, 2, 3, 4, 2, 1, 0, 2, 3, 1, 4, 3, 2, 0, 1, 2, 3, 4, 1, 0, 2, 3, 1, 2, 4, 2, 3, 1, 0, 2, 4,
      3, 2, 1, 0, 2, 4, 3, 1, 2, 3, 0, 1, 4, 2, 1, 3, 2, 0, 2, 4, 1, 3, 2, 1, 0, 2, 3, 4, 2, 1, 3, 0,
    ],
    legend: ['Less', 'More'],
  },
}

const __state_copy = (state: fixture_state): dashboard_snapshot => ({
  ...__default_snapshot,
  state,
  hero: { ...__default_snapshot.hero },
  integration: { ...__default_snapshot.integration },
  metrics: __default_snapshot.metrics.map((metric) => ({ ...metric, points: [...metric.points] })),
  status_items: __default_snapshot.status_items.map((status) => ({ ...status })),
  activity: { ...__default_snapshot.activity, cells: [...__default_snapshot.activity.cells] },
})

export const __dashboard_fixtures: Record<fixture_state, dashboard_snapshot> = {
  default: __default_snapshot,
  loading: __state_copy('loading'),
  empty: __state_copy('empty'),
  degraded: __state_copy('degraded'),
}
