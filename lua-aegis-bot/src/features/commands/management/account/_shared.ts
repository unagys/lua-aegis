// - shared constants + helpers for the /account subcommand handlers. plan_label comes from the      - \\
// - shared plan taxonomy; accent colors from the central theme; the error reply from @utils.          - \\

export { plan_label } from '@utils'

export const __page_size = 10

// - plan choices reused by setplan (required) + list (filter). - \\
export const __plan_choices = [
  { name: 'Free',    value: 'free'     },
  { name: 'Starter', value: 'starter'  },
  { name: 'Pro',     value: 'pro'      },
  { name: 'Pro+',    value: 'pro_plus' },
  { name: 'Max',     value: 'max'      },
]

/**
 * @description format a unix-seconds expiry as a Discord timestamp, or 'never' when 0
 * @param {number} expiry_unix
 * @returns {string}
 */
export function expiry_str(expiry_unix: number): string {

  return expiry_unix && expiry_unix > 0 ? `<t:${expiry_unix}:F> (<t:${expiry_unix}:R>)` : 'never'

}
