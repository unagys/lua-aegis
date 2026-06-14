import { NextRequest }                  from 'next/server'
import { handle_v1_pet_finder_sync }    from '@/controller/v1/pet_finder/v1.pet_finder_sync.controller'

export async function GET(req: NextRequest) {
  return handle_v1_pet_finder_sync(req)
}
