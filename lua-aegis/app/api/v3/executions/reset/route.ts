import { NextRequest }                from 'next/server'
import { handle_execution_reset }     from '@/controller/v3/executions/v3.execution_reset.controller'

export async function POST(req: NextRequest) {
  return handle_execution_reset(req)
}
