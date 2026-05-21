// - unused_keys DB row interface — keys generated but not yet redeemed by any discord user - \\
// - lifecycle: insert here on generate/import → on redeem, MOVE to users (status='no_hwid') - \\

export interface unused_key_row {
  key       : string
  project_id: string
  script_id : string
  key_note  : string
  key_expire: number | null    // - unix seconds; null = permanent - \\
  owner_id  : string | null
  created_at: string
}
