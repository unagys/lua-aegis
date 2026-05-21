import { NextResponse } from 'next/server'

export interface maintenance_entry {
  id       : string
  message  : string
  starts_at: number   // - unix ms - \\
  ends_at  : number   // - unix ms - \\
}

/**
 * @description GET /sys/schedule — returns active maintenance schedule
 * @returns {{ success, maintenance_schedule }}
 */
export async function GET(): Promise<NextResponse> {

  let schedule: maintenance_entry[] = []

  try {
    const raw = process.env.MAINTENANCE_SCHEDULE
    if (raw) schedule = JSON.parse(raw) as maintenance_entry[]
  } catch { /* invalid json — treat as empty */ }

  return NextResponse.json({
    success             : true,
    maintenance_schedule: schedule,
  })

}
