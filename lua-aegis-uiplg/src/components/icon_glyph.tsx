import type { IconProps } from '@solar-icons/react'
import {
  Bill,
  Box,
  Chart,
  Code,
  Database,
  Folder,
  Gift,
  Home,
  Link,
  ServerSquare,
  Settings,
  ShieldCheck,
  Shop,
  TagPrice,
  UsersGroupRounded,
  Widget,
} from '@solar-icons/react'

import type { icon_name } from '../playground.models'

const __icon_map: Record<icon_name, typeof Home> = {
  home: Home,
  folder: Folder,
  users: UsersGroupRounded,
  gift: Gift,
  widget: Widget,
  settings: Settings,
  link: Link,
  database: Database,
  code: Code,
  server: ServerSquare,
  chart: Chart,
  shield: ShieldCheck,
  shop: Shop,
  box: Box,
  tag: TagPrice,
  bill: Bill,
  collaboration: UsersGroupRounded,
}

interface icon_glyph_props extends Omit<IconProps, 'name'> {
  name: icon_name
  label?: string
}

/**
 * Render one Solar icon with a shared weight and accessible defaults.
 *
 * @param props Icon name and optional Solar icon properties.
 * @returns A themed Solar icon.
 */
export function IconGlyph({ name, label, size = 18, ...props }: icon_glyph_props) {
  const SolarIcon = __icon_map[name]

  return (
    <SolarIcon
      {...props}
      aria-hidden={label ? undefined : true}
      aria-label={label}
      focusable="false"
      size={size}
      weight="Linear"
    />
  )
}
