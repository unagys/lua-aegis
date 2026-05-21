// - settings shared helpers — used across layout + all tab pages - \\
import type { account_detail } from '@/models'
import { plan_label }          from '@/lib/plan_limits'

/**
 * @description resolve plan label from account_detail.plan
 * @param {account_detail | null} account
 * @returns {string}
 */
export function get_plan(account: account_detail | null): string {

  if (!account) return '—'
  return plan_label(account.plan)

}

/**
 * @description resolve text color class from plan
 * @param {account_detail | null} account
 * @returns {string}
 */
export function get_plan_chip_color(account: account_detail | null): string {

  if (!account) return ''
  switch (account.plan) {
    case 'starter' : return 'text-blue-400'
    case 'pro'     : return 'text-violet-400'
    case 'pro_plus': return 'text-emerald-400'
    case 'max'     : return 'text-amber-400'
    default        : return ''
  }

}

/**
 * @description format unix timestamp as readable date, returns 'Never' if 0 or null
 * @param {number | null | undefined} unix
 * @returns {string}
 */
export function fmt_date(unix: number | null | undefined): string {

  if (!unix || unix === 0) return 'Never'
  return new Date(unix * 1000).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })

}
