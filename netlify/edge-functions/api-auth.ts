import type { Config, Context } from '@netlify/edge-functions'
import { apiGuard } from '../../shared/api-security.ts'

export default async (request: Request, context: Context) => {
  const denied = await apiGuard(
    request,
    Netlify.env.get('TIDBCLOUD_API_TOKEN') ??
      Netlify.env.get('STATEMENT_API_TOKEN'),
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
    return denied
  }
  const response = await context.next()
  response.headers.set('cache-control', 'no-store')
  response.headers.set(
    'strict-transport-security',
    'max-age=31536000; includeSubDomains'
  )
  return response
}

export const config: Config = { path: '/api/*' }
