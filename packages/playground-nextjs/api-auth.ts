import { platformAuth } from '../../shared/platform-auth'
import type { Endpoint } from '../../shared/api-security'

export async function nextApiGuard(
  request: Request,
  method?: string,
  endpoint?: Endpoint
) {
  return await platformAuth(
    request,
    {
      clients: process.env.API_CLIENTS,
      development: process.env.NODE_ENV === 'development',
      allowLocalHttp: process.env.API_ALLOW_LOCAL_HTTP,
      trustForwardedProto: process.env.API_TRUST_FORWARDED_PROTO,
      trustClientIp: process.env.API_TRUST_CLIENT_IP_HEADER,
      redisUrl: process.env.API_AUTH_REDIS_REST_URL,
      redisToken: process.env.API_AUTH_REDIS_REST_TOKEN,
      redisNamespace: process.env.API_AUTH_RATE_NAMESPACE
    },
    method,
    endpoint
  )
}
