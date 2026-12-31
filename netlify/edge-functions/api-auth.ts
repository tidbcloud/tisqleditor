import { audit, auditContext, auditRequestHeaders } from '../../shared/audit.ts'
import type { Config, Context } from '@netlify/edge-functions'
import { apiGuard } from '../../shared/api-security.ts'

export default async (request: Request, context: Context) => {
  auditContext(request, { sourceIp: context.ip })
  const denied = await apiGuard(
    request,
    Netlify.env.get('TIDBCLOUD_API_CLIENTS'),
    undefined,
    {
      allowLocalHttp:
        Netlify.env.get('CONTEXT') === 'dev' &&
        Netlify.env.get('API_ALLOW_LOCAL_HTTP') === 'true',
      trustForwardedProto:
        Netlify.env.get('API_TRUST_FORWARDED_PROTO') === 'true'
    }
  )
  if (denied) {
    denied.headers.set(
      'strict-transport-security',
      'max-age=31536000; includeSubDomains'
    )
    audit(request, 'access', { status: denied.status, phase: 'gateway' })
    return denied
  }
  let response: Response
  try {
    response = await context.next(
      new Request(request, { headers: auditRequestHeaders(request) })
    )
  } catch (error) {
    audit(request, 'gateway_error', {
      status: 500,
      phase: 'gateway',
      reason: 'downstream_failed',
      error
    })
    throw error
  }
  response.headers.set('cache-control', 'no-store')
  response.headers.set(
    'strict-transport-security',
    'max-age=31536000; includeSubDomains'
  )
  response.headers.set('x-request-id', auditContext(request).requestId)
  audit(request, 'access', { status: response.status, phase: 'gateway' })
  return response
}

export const config: Config = { path: '/api/*' }
