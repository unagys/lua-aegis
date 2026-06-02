import { NextResponse } from 'next/server'

// - retired: use /api/v8/pl instead - \\
export function GET() {
  return new NextResponse('OUTDATED_LOADER', { status: 410, headers: { 'Content-Type': 'text/plain' } })
}
