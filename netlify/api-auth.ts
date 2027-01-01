import { platformAuth } from '../shared/platform-auth.ts'
import type { Endpoint } from '../shared/api-security.ts'

export async function netlifyApiGuard(
  request: Request,
  method?: string,
  endpoint?: Endpoint,
  sourceIp?: string
) {
  return await platformAuth(
    request,
    {
      clients: Netlify.env.get('TIDBCLOUD_API_CLIENTS'),
      development: Netlify.env.get('CONTEXT') === 'dev',
      allowLocalHttp: Netlify.env.get('API_ALLOW_LOCAL_HTTP'),
      trustForwardedProto: Netlify.env.get('API_TRUST_FORWARDED_PROTO'),
      redisUrl: Netlify.env.get('API_AUTH_REDIS_REST_URL'),
      redisToken: Netlify.env.get('API_AUTH_REDIS_REST_TOKEN'),
      redisNamespace: Netlify.env.get('API_AUTH_RATE_NAMESPACE')
    },
    method,
    endpoint,
    sourceIp
  )
}
