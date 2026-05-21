// - canonical plan tiers + display labels, shared by /account and /invite so the taxonomy has one home. - \\

const __plan_labels: Record<string, string> = {
  free    : 'Free',
  starter : 'Starter',
  pro     : 'Pro',
  pro_plus: 'Pro+',
  max     : 'Max',
}

/**
 * @description map a plan value to its display label
 * @param {string} plan
 * @returns {string}
 */
export function plan_label(plan: string): string {

  return __plan_labels[plan] ?? plan

}
