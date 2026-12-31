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
  token: string
  role: keyof typeof rolePermissions
  scopes: Permission[]
  databases: string[]
}
const principals = new WeakMap<Request, Client>()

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
        typeof client.token !== 'string' ||
        !client.token.trim() ||
        client.token !== client.token.trim() ||
        tokens.has(client.token) ||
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
      tokens.add(client.token)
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
  } = {}
): Promise<Response | undefined> {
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
    return Response.json(
      { code: 403, message: 'HTTPS required', msg: 'HTTPS required', data: {} },
      { status: 403, headers: { 'cache-control': 'no-store' } }
    )
  }
  // Reauthenticate each invocation; no caller-controlled identity headers or legacy token fallback.
  principals.delete(request)
  const authorization = request.headers.get('authorization') ?? ''
  let client: Client | undefined
  for (const candidate of clientsFrom(configuration)) {
    if (
      await timingSafeEqualStrings(authorization, `Bearer ${candidate.token}`)
    )
      client = candidate
  }
  if (!client) return denial(401, 'Unauthorized')
  if (method && request.method !== method) {
    return Response.json(
      {
        code: 405,
        message: 'Method not allowed',
        msg: 'Method not allowed',
        data: {}
      },
      { status: 405, headers: { Allow: method, 'cache-control': 'no-store' } }
    )
  }
  const endpoint = transport.endpoint ?? endpointFor(url.pathname)
  if (!endpoint) return denial(403, 'Forbidden')
  const required: Record<Endpoint, Permission> = {
    schema: 'schema:read',
    chat: 'chat:create',
    refine: 'sql:refine',
    jobs: 'jobs:read',
    hello: 'hello:read'
  }
  if (!client.scopes.includes(required[endpoint]))
    return denial(403, 'Forbidden')
  const expectedMethod =
    endpoint === 'chat' || endpoint === 'refine' ? 'POST' : 'GET'
  if (request.method !== expectedMethod) {
    const response = denial(405, 'Method not allowed')
    response.headers.set('allow', expectedMethod)
    return response
  }
  if (endpoint === 'chat' || endpoint === 'refine') {
    const body = await request
      .clone()
      .json()
      .catch(() => null)
    if (!body || typeof body.database !== 'string')
      return denial(400, 'Database is required')
    if (!client.databases.includes(body.database))
      return denial(403, 'Forbidden')
  }
  if (endpoint === 'jobs') {
    // These IDs return fixed demo data, not persisted user jobs. Match the originating capability.
    const job = url.searchParams.get('job_id')
    if (job === 'mock-chat2data' && !client.scopes.includes('chat:create'))
      return denial(403, 'Forbidden')
    if (job === 'mock-refine-sql' && !client.scopes.includes('sql:refine'))
      return denial(403, 'Forbidden')
  }
  principals.set(request, client)
}
