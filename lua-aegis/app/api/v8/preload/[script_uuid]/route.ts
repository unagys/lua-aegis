import { NextResponse } from 'next/server'

// - retired: use /api/v8/pl instead - \\
export function GET() {
  return new NextResponse(null, { status: 410 })
}

