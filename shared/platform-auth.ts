import { apiGuard, type Endpoint } from './api-security.ts'
import { auditContext } from './audit.ts'

type AuthEnvironment = {
  clients?: string
  development: boolean
  allowLocalHttp?: string
  trustForwardedProto?: string
  trustClientIp?: string
  redisUrl?: string
  redisToken?: string
  redisNamespace?: string
}
export function platformAuth(
  request: Request,
  env: AuthEnvironment,
  method?: string,
  endpoint?: Endpoint,
  sourceIp?: string
) {
  auditContext(request, {
    sourceIp,
    trustForwardedFor: env.trustClientIp === 'true'
  })
  return apiGuard(request, env.clients, method, {
    endpoint,
    allowLocalHttp: env.development && env.allowLocalHttp === 'true',
    trustForwardedProto: env.trustForwardedProto === 'true',
    rateLimit: {
      url: env.redisUrl,
      token: env.redisToken,
      namespace: env.redisNamespace
    }
  })
}
