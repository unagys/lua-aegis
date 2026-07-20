import { Chip } from '@hui-component/chip'

// - status pill for the collaboration tabs. mirrors user_status_badge: a soft Chip with a color map. - \\

export type collab_status = 'active' | 'pending' | 'declined' | 'revoked' | 'expired'

const __map: Record<collab_status, { label: string; color: 'success' | 'warning' | 'danger' | 'accent' }> = {
  active  : { label: 'Active',   color: 'success' },
  pending : { label: 'Waiting',  color: 'warning' },
  declined: { label: 'Declined', color: 'danger'  },
  revoked : { label: 'Revoked',  color: 'danger'  },
  expired : { label: 'Expired',  color: 'accent'  },
}

/**
 * @description soft status chip for a member / invitation lifecycle state.
 * @param {{ status: collab_status }} props
 * @returns {JSX.Element}
 */
export function MemberStatusBadge({ status }: { status: collab_status }) {

  const { label, color } = __map[status]
  return <Chip color={color} variant="soft" size="sm" className="whitespace-nowrap">{label}</Chip>

}
