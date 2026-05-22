import { NextResponse } from 'next/server'

/**
 * @description GET /sys/health — returns API liveness status
 * @returns {{ apiversion, isdown, message }}
 */
export async function GET(): Promise<NextResponse> {

  const is_down = process.env.SYSTEM_DOWN === 'true'

  return NextResponse.json({
    apiversion: 'v3',
    isdown    : is_down,
    message   : is_down ? 'API is under maintenance.' : 'API is up.',
  })

}
