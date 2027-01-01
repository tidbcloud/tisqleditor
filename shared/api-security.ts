import {
  reserveAuthAttempt,
  sha256Text,
  type AuthRateConfig
} from './auth-rate-limit.ts'
import { audit, auditActor, auditContext } from './audit.ts'
import { timingSafeEqualStrings } from './safe-equal.ts'

export type Permission =
  | 'schema:read'
  | 'chat:create'
  | 'sql:refine'
  | 'jobs:read'
  | 'hello:read'
export type Endpoint = 'schema' | 'chat' | 'refine' | 'jobs' | 'hello'
const rolePermissions = {
  'schema-reader': ['schema:read'],
  'ai-user': ['chat:create', 'sql:refine', 'jobs:read'],
  operator: [
    'schema:read',
    'chat:create',
    'sql:refine',
    'jobs:read',
    'hello:read'
  ]
} as const
export type Client = {
  id: string
  owner: string
  tokenHash: string
  issuedAt: string
  expiresAt: string
  revokedAt: string | null
  role: keyof typeof rolePermissions
  scopes: Permission[]
  databases: string[]
}
const principals = new WeakMap<Request, Client>()

const validDate = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value

function clientsFrom(configuration: string | undefined): Client[] {
  try {
    const parsed = JSON.parse(configuration ?? '')
    if (!Array.isArray(parsed) || !parsed.length) return []
    const ids = new Set<string>()
    const tokens = new Set<string>()
    for (const client of parsed) {
      if (
        !client ||
        typeof client.id !== 'string' ||
        !/^[a-zA-Z0-9_-]{1,64}$/.test(client.id) ||
        ids.has(client.id) ||
        typeof client.owner !== 'string' ||
        !/^[a-zA-Z0-9_-]{1,64}$/.test(client.owner) ||
        'token' in client ||
        typeof client.tokenHash !== 'string' ||
        !/^[a-f0-9]{64}$/.test(client.tokenHash) ||
        tokens.has(client.tokenHash) ||
        !validDate(client.issuedAt) ||
        !validDate(client.expiresAt) ||
        Date.parse(client.expiresAt) <= Date.parse(client.issuedAt) ||
        Date.parse(client.expiresAt) - Date.parse(client.issuedAt) >
          90 * 86400000 ||
        (client.revokedAt !== null && !validDate(client.revokedAt)) ||
        !Object.hasOwn(rolePermissions, client.role) ||
        !Array.isArray(client.scopes) ||
        !client.scopes.length ||
        !client.scopes.every(
          (scope: unknown) =>
            typeof scope === 'string' &&
            (
              rolePermissions[
                client.role as keyof typeof rolePermissions
              ] as readonly string[]
            ).includes(scope)
        ) ||
        !Array.isArray(client.databases) ||
        !client.databases.length ||
        !client.databases.every(
          (db: unknown) =>
            typeof db === 'string' &&
            /^[a-zA-Z0-9_]{1,64}$/.test(db) &&
            !/^(mysql|information_schema|performance_schema|sys|metrics_schema|inspection_schema|lightning_task_info)$/i.test(
              db
            )
        )
      )
        return []
      ids.add(client.id)
      tokens.add(client.tokenHash)
    }
    return parsed
  } catch {
    return []
  }
}

function denial(status: number, message: string): Response {
  return Response.json(
    { code: status, message, msg: message, data: {} },
    {
      status,
      headers: {
        'cache-control': 'no-store',
        ...(status === 401 ? { 'www-authenticate': 'Bearer' } : {})
      }
    }
  )
}

// Server-owned endpoint policy; future endpoints fail closed until explicitly added.
function endpointFor(path: string): Endpoint | undefined {
  return (
    {
      '/api/schema': 'schema',
      '/api/chat2data': 'chat',
      '/api/refine-sql': 'refine',
      '/api/refineSql': 'refine',
      '/api/jobs': 'jobs',
      '/api/hello': 'hello'
    } as Record<string, Endpoint>
  )[path]
}

// Intersect client resources with deployment resources; never grant a cluster-wide view.
export function authorizedDatabases(
  request: Request,
  configured: readonly string[]
): string[] {
  const client = principals.get(request)
  return client ? configured.filter((db) => client.databases.includes(db)) : []
}

// Used by middleware and handlers: middleware alone is not an auth boundary.
export async function apiGuard(
  request: Request,
  configuration: string | undefined,
  method?: string,
  transport: {
    allowLocalHttp?: boolean
    trustForwardedProto?: boolean
    endpoint?: Endpoint
    rateLimit?: AuthRateConfig
  } = {}
): Promise<Response | undefined> {
  const state = auditContext(request)
  const requestId = state.requestId
  delete state.keyId
  delete state.clientId
  delete state.fingerprint
  principals.delete(request)
  const reject = (
    status: number,
    message: string,
    reason: NonNullable<Parameters<typeof audit>[2]>['reason']
  ) => {
    audit(
      request,
      status === 401
        ? 'auth_failed'
        : status === 405
          ? 'method_not_allowed'
          : status === 400
            ? 'invalid_request'
            : 'access_denied',
      { status, reason }
    )
    const response = denial(status, message)
    response.headers.set('x-request-id', requestId)
    return response
  }
  const url = new URL(request.url)
  const forwarded = request.headers.get('x-forwarded-proto')
  // Opt in only behind a gateway that strips and overwrites this header.
  const protocol =
    transport.trustForwardedProto && forwarded !== null
      ? forwarded === 'https'
        ? 'https:'
        : 'http:'
      : url.protocol
  const localHttp =
    transport.allowLocalHttp &&
    url.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (protocol !== 'https:' && !localHttp) {
    return reject(403, 'HTTPS required', 'https_required')
  }
  // Reauthenticate each invocation; no caller-controlled identity headers or legacy token fallback.
  const authorization = request.headers.get('authorization') ?? ''
  const clients = clientsFrom(configuration)
  if (!clients.length) {
    await auditActor(request, authorization)
    return reject(401, 'Unauthorized', 'client_config_invalid')
  }
  let reservation: Awaited<ReturnType<typeof reserveAuthAttempt>>
  try {
    reservation = await reserveAuthAttempt(
      transport.rateLimit,
      state.sourceIp,
      authorization
    )
  } catch {
    return reject(
      503,
      'Authentication service unavailable',
      'auth_store_unavailable'
    )
  }
  if (reservation.retryAfter) {
    await auditActor(request, authorization)
    const response = reject(
      429,
      'Too many authentication attempts',
      'auth_throttled'
    )
    response.headers.set('retry-after', String(reservation.retryAfter))
    return response
  }
  // key_id is public routing metadata. Secret must encode exactly 32 random bytes.
  const parts = /^Bearer ([a-zA-Z0-9_-]{1,64})\.([a-f0-9]{64})$/.exec(
    authorization
  )
  const candidate = parts
    ? clients.find((item) => item.id === parts[1])
    : undefined
  state.keyId = candidate?.id
  const digest = await sha256Text(parts?.[2] ?? '')
  const matches = await timingSafeEqualStrings(
    digest,
    candidate?.tokenHash ?? '0'.repeat(64)
  )
  const now = Date.now()
  const client =
    candidate &&
    matches &&
    Date.parse(candidate.issuedAt) <= now &&
    Date.parse(candidate.expiresAt) > now &&
    candidate.revokedAt === null
      ? candidate
      : undefined
  await auditActor(request, authorization, client?.id)
  if (!client) return reject(401, 'Unauthorized', 'credentials_rejected')
  try {
    await reservation.release()
  } catch {
    return reject(
      503,
      'Authentication service unavailable',
      'auth_store_unavailable'
    )
  }
  if (method && request.method !== method) {
    const response = reject(405, 'Method not allowed', 'method_mismatch')
    response.headers.set('allow', method)
    return response
  }
  const endpoint = transport.endpoint ?? endpointFor(url.pathname)
  if (!endpoint) return reject(403, 'Forbidden', 'endpoint_unconfigured')
  const required: Record<Endpoint, Permission> = {
    schema: 'schema:read',
    chat: 'chat:create',
    refine: 'sql:refine',
    jobs: 'jobs:read',
    hello: 'hello:read'
  }
  if (!client.scopes.includes(required[endpoint]))
    return reject(403, 'Forbidden', 'scope_missing')
  const expectedMethod =
    endpoint === 'chat' || endpoint === 'refine' ? 'POST' : 'GET'
  if (request.method !== expectedMethod) {
    const response = reject(405, 'Method not allowed', 'method_mismatch')
    response.headers.set('allow', expectedMethod)
    return response
  }
  if (endpoint === 'chat' || endpoint === 'refine') {
    const body = await request
      .clone()
      .json()
      .catch(() => null)
    if (!body || typeof body.database !== 'string')
      return reject(400, 'Database is required', 'database_missing')
    if (!client.databases.includes(body.database))
      return reject(403, 'Forbidden', 'database_forbidden')
  }
  if (endpoint === 'jobs') {
    // These IDs return fixed demo data, not persisted user jobs. Match the originating capability.
    const job = url.searchParams.get('job_id')
    if (job === 'mock-chat2data' && !client.scopes.includes('chat:create'))
      return reject(403, 'Forbidden', 'scope_missing')
    if (job === 'mock-refine-sql' && !client.scopes.includes('sql:refine'))
      return reject(403, 'Forbidden', 'scope_missing')
  }
  principals.set(request, client)
}
