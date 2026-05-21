// - auth-related types - \\

export interface session_payload {
  sub       : string   // - account UUID post-register, Discord ID pre-register - \\
  discord_id: string   // - always the Discord snowflake - \\
  username  : string
  role      : user_role
  iat       : number
  exp       : number
}

export type user_role = 'owner' | 'admin' | 'member'
