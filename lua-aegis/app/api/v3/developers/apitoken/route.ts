import { NextRequest }                              from 'next/server'
import { handle_developers_apitoken_get,
         handle_developers_apitoken_post,
         handle_developers_apitoken_patch }         from '@/controller/v3/developers/v3.developers_apitoken.controller'

export async function GET(req: NextRequest)   { return handle_developers_apitoken_get(req)   }
export async function POST(req: NextRequest)  { return handle_developers_apitoken_post(req)  }
export async function PATCH(req: NextRequest) { return handle_developers_apitoken_patch(req) }

