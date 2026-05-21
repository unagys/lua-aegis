// - invite_codes DB row interface - \\
// - plan_type: 1 = starter, 2 = pro, 3 = business - \\

export interface invite_code_row {
  uuid         : string
  invite_code  : string
  used         : boolean
  used_by      : string | null
  created_at   : number          // - unix timestamp - \\
  plan_type    : 1 | 2 | 3
  created_by   : string          // - discord id - \\
  duration_days: number          // - plan grant duration in days - \\
}
