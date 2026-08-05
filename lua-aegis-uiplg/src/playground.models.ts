export type fixture_state = 'default' | 'loading' | 'empty' | 'degraded'

export type viewport_mode = 'desktop' | 'tablet' | 'mobile'

export type icon_name =
  | 'home'
  | 'folder'
  | 'users'
  | 'gift'
  | 'widget'
  | 'settings'
  | 'link'
  | 'database'
  | 'code'
  | 'server'
  | 'chart'
  | 'shield'
  | 'shop'
  | 'box'
  | 'tag'
  | 'bill'
  | 'collaboration'

export type semantic_tone = 'accent' | 'good' | 'warn' | 'bad' | 'info'

export type metric_tone = 'accent' | 'warn' | 'info'

export interface nav_item {
  id: string
  label: string
  icon: icon_name
  badge?: string
  active?: boolean
}

export interface nav_group {
  label: string
  items: nav_item[]
}

export interface hero_snapshot {
  title: string
  description: string
  primary_action: string
}

export interface integration_snapshot {
  provider: string
  title: string
  description: string
  action: string
  icon: icon_name
}

export interface metric_snapshot {
  id: string
  label: string
  period: string
  tone: metric_tone
  icon: icon_name
  points: number[]
  footer_label: string
}

export interface status_snapshot {
  id: string
  label: string
  detail: string
  tone: semantic_tone
  value: string
}

export interface activity_snapshot {
  title: string
  description: string
  total: string
  subtitle: string
  cells: number[]
  legend: string[]
}

export interface dashboard_snapshot {
  state: fixture_state
  hero: hero_snapshot
  integration: integration_snapshot
  metrics: metric_snapshot[]
  status_items: status_snapshot[]
  activity: activity_snapshot
}
