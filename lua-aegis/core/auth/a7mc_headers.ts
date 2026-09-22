import { NextResponse } from 'next/server'

/**
 * @description stamp the exact A7MC response metadata after global middleware has run.
 * @param {NextResponse} response protocol response
 * @returns {NextResponse} response with the locked metadata contract
 */
export function a7mc_response_headers(response: NextResponse): NextResponse {

  response.headers.set('Cache-Control',                'no-store')
  response.headers.set('CDN-Cache-Control',            'no-store')
  response.headers.set('Cloudflare-CDN-Cache-Control', 'no-store')
  response.headers.set('Pragma',                       'no-cache')
  response.headers.set('Content-Type',                 'text/plain; charset=utf-8')
  response.headers.delete('Access-Control-Allow-Origin')
  response.headers.delete('Access-Control-Allow-Credentials')
  response.headers.delete('Access-Control-Allow-Headers')
  response.headers.delete('Access-Control-Allow-Methods')
  response.headers.delete('Access-Control-Max-Age')
  response.headers.delete('Access-Control-Expose-Headers')
  response.headers.delete('Location')
  return response

}
