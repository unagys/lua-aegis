import { NextRequest }                    from 'next/server'
import { handle_me_set_avatar,
         handle_me_delete_avatar }        from '@/controller/v3/me/v3.me_avatar.controller'

export async function POST(req: NextRequest) {
  return handle_me_set_avatar(req)
}

export async function DELETE(req: NextRequest) {
  return handle_me_delete_avatar(req)
}
