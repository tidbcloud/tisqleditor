import { audit, auditContext, auditRequestHeaders } from '../../shared/audit'
import { NextResponse } from 'next/server'
import { apiGuard } from '../../shared/api-security'

export async function middleware(request: Request) {
  auditContext(request, {
    trustForwardedFor: process.env.API_TRUST_CLIENT_IP_HEADER === 'true'
  })
  const denied = await apiGuard(request, process.env.API_CLIENTS, undefined, {
    allowLocalHttp:
      process.env.NODE_ENV === 'development' &&
      process.env.API_ALLOW_LOCAL_HTTP === 'true',
    trustForwardedProto: process.env.API_TRUST_FORWARDED_PROTO === 'true'
  })
  if (denied) {
    audit(request, 'access', { status: denied.status, phase: 'gateway' })
    return denied
  }
  const response = NextResponse.next({
    request: { headers: auditRequestHeaders(request) }
  })
  response.headers.set('cache-control', 'no-store')
  response.headers.set('x-request-id', auditContext(request).requestId)
  // Next middleware cannot observe the eventual handler response. Do not report its continuation as HTTP 200.
  audit(request, 'access', { phase: 'forwarded' })
  return response
}

export const config = { matcher: '/api/:path*' }
