import { NextRequest }               from 'next/server'
import { handle_v1_pet_finder_get }  from '@/controller/v1/pet_finder/v1.pet_finder_get.controller'

export async function GET(req: NextRequest) {
  return handle_v1_pet_finder_get(req)
}
