import { nextApiGuard } from './api-auth'
import { audit, auditContext, auditRequestHeaders } from '../../shared/audit'
import { NextResponse } from 'next/server'

export async function middleware(request: Request) {
  const denied = await nextApiGuard(request, undefined, undefined)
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
