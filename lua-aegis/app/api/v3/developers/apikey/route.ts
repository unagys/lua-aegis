import { NextRequest }                              from 'next/server'
import { handle_developers_apikey_get,
         handle_developers_apikey_post,
         handle_developers_apikey_delete }          from '@/controller/v3/developers/v3.developers_apikey.controller'

export async function GET   (req: NextRequest) { return handle_developers_apikey_get   (req) }
export async function POST  (req: NextRequest) { return handle_developers_apikey_post  (req) }
export async function DELETE(req: NextRequest) { return handle_developers_apikey_delete(req) }
