'use client'

// - mintlify uses font-awesome strings ("key", "bolt", "square-check"). this maps a curated set to - \\
// - solar-icons. unknown strings fall back to a small bullet so the page still renders. add new    - \\
// - entries here when an MDX page asks for an icon that isn't covered yet.                          - \\
import { Key,
         Bolt,
         Cart3,
         ShieldCheck,
         Code,
         Gamepad,
         CheckCircle,
         InfoCircle,
         DangerCircle,
         DangerTriangle,
         Settings,
         User,
         UsersGroupRounded,
         Document,
         Book,
         Lock,
         Hashtag,
         Link as LinkIcon,
         Bookmark,
         Flag,
         QuestionCircle,
         Stars,
         Cup,
         Rocket,
         AltArrowRight } from '@solar-icons/react'

type icon_component = React.ComponentType<{ size?: number; color?: string; weight?: 'Bold' | 'Linear'; className?: string }>

// - mintlify name → solar component. names mirror FontAwesome family ids that mintlify accepts.    - \\
const __map: Record<string, icon_component> = {
  'key'           : Key,
  'bolt'          : Bolt,
  'cart-shopping' : Cart3,
  'shield-check'  : ShieldCheck,
  'shield'        : ShieldCheck,
  'code'          : Code,
  'gamepad'       : Gamepad,
  'square-check'  : CheckCircle,
  'check'         : CheckCircle,
  'circle-check'  : CheckCircle,
  'circle-info'   : InfoCircle,
  'info'          : InfoCircle,
  'circle-exclamation' : DangerCircle,
  'triangle-exclamation': DangerTriangle,
  'warning'       : DangerTriangle,
  'settings'      : Settings,
  'gear'          : Settings,
  'user'          : User,
  'users'         : UsersGroupRounded,
  'file'          : Document,
  'file-lines'    : Document,
  'book'          : Book,
  'book-open'     : Book,
  'lock'          : Lock,
  'hashtag'       : Hashtag,
  'link'          : LinkIcon,
  'bookmark'      : Bookmark,
  'flag'          : Flag,
  'question'      : QuestionCircle,
  'circle-question' : QuestionCircle,
  'star'          : Stars,
  'sparkles'      : Stars,
  'trophy'        : Cup,
  'rocket'        : Rocket,
  'arrow-right'   : AltArrowRight,
}

interface props {
  name   ?: string
  size   ?: number
  color  ?: string
  weight ?: 'Bold' | 'Linear'
  className?: string
}

/**
 * @description Render a Mintlify-style icon by name. Falls back to a small bullet dot when the name
 *              isn't in the map.
 * @param name  Mintlify/FontAwesome icon id (kebab-case)
 * @returns     JSX element
 */
export function DocsMdxIcon({ name, size = 16, color = 'currentColor', weight = 'Bold', className }: props) {

  if (!name) return null
  const Icon = __map[name]
  if (!Icon) {
    return (
      <span
        aria-hidden="true"
        className   ={className}
        style       ={{ display: 'inline-block', width: size * 0.5, height: size * 0.5, borderRadius: 999, background: color, marginInlineEnd: 4 }}
      />
    )
  }
  return <Icon size={size} color={color} weight={weight} className={className} />
}
