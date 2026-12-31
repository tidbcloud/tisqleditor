import { NextResponse } from 'next/server'
import { apiGuard } from '../../shared/api-security'

export async function middleware(request: Request) {
  const denied = await apiGuard(
    request,
    process.env.API_TOKEN ?? process.env.STATEMENT_API_TOKEN,
    undefined,
    {
      allowLocalHttp:
        process.env.NODE_ENV === 'development' &&
        process.env.API_ALLOW_LOCAL_HTTP === 'true',
      trustForwardedProto: process.env.API_TRUST_FORWARDED_PROTO === 'true'
    }
  )
  if (denied) return denied
  const response = NextResponse.next()
  response.headers.set('cache-control', 'no-store')
  return response
}

export const config = { matcher: '/api/:path*' }
