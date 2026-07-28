'use client'

// - user status chip — whitelisted / hwid_reset / banned - \\
import { Chip }              from '@hui-component/chip'
import type { user_status } from './user_detail_modal'

// !!! USER STATUS BADGE !!! \\

/**
 * @description user status chip — whitelisted / hwid_reset / banned
 * @param {{ status: user_status }} props
 * @returns {JSX.Element}
 */
export function UserStatusBadge({ status }: { status: user_status }) {

  const map: Record<user_status, { label: string; color: 'success' | 'warning' | 'danger' | 'accent' }> = {
    whitelisted: { label: 'Whitelisted', color: 'success' },
    hwid_reset : { label: 'HWID Reset',  color: 'warning' },
    banned     : { label: 'Banned',      color: 'danger'  },
    frozen     : { label: 'Frozen',      color: 'accent'  },
  }
  const { label, color } = map[status]
  return <Chip color={color} variant="soft" size="sm" className="whitespace-nowrap">{label}</Chip>

}
