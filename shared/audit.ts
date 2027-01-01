// Web APIs only: the same JSON record format runs in Next.js Edge and Netlify/Deno.
export type AuditEvent =
  | 'auth_failed'
  | 'method_not_allowed'
  | 'access_denied'
  | 'invalid_request'
  | 'config_error'
  | 'db_error'
  | 'privileged_read'
  | 'access'
  | 'gateway_error'
type AuditState = {
  requestId: string
  started: number
  sourceIp: string | null
  source: 'platform' | 'trusted_proxy' | 'unavailable'
  keyId?: string
  clientId?: string
  fingerprint?: string
}
const auditStates = new WeakMap<Request, AuditState>()
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function validIp(value?: string | null): string | null {
  if (!value) return null
  if (
    /^(\d{1,3}\.){3}\d{1,3}$/.test(value) &&
    value.split('.').every((n) => Number(n) <= 255)
  )
    return value
  if (/^[0-9a-f:]{2,45}$/i.test(value) && value.includes(':')) {
    try {
      return new URL(`http://[${value}]/`).hostname.slice(1, -1)
    } catch {
      /* invalid address */
    }
  }
  return null
}

export function auditContext(
  request: Request,
  options: { sourceIp?: string; trustForwardedFor?: boolean } = {}
) {
  let state = auditStates.get(request)
  if (!state) {
    const incoming = request.headers.get('x-request-id') ?? ''
    state = {
      requestId: uuid.test(incoming)
        ? incoming.toLowerCase()
        : crypto.randomUUID(),
      started: performance.now(),
      sourceIp: null,
      source: 'unavailable'
    }
    auditStates.set(request, state)
  }
  const platform = validIp(options.sourceIp)
  const proxy = options.trustForwardedFor
    ? validIp(request.headers.get('x-forwarded-for')?.split(',')[0].trim())
    : null
  if (platform || proxy) {
    state.sourceIp = platform ?? proxy
    state.source = platform ? 'platform' : 'trusted_proxy'
  }
  return state
}

export function auditRequestHeaders(request: Request): Headers {
  const headers = new Headers(request.headers)
  headers.set('x-request-id', auditContext(request).requestId)
  return headers
}

export async function auditActor(
  request: Request,
  authorization: string,
  clientId?: string
) {
  const state = auditContext(request)
  state.clientId = clientId
  delete state.fingerprint
  // No raw header, token or client configuration is ever passed to console.
  if (!authorization.startsWith('Bearer ') || authorization.length > 8192)
    return
  try {
    const hash = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(authorization.slice(7))
    )
    state.fingerprint = Array.from(new Uint8Array(hash).slice(0, 8), (n) =>
      n.toString(16).padStart(2, '0')
    ).join('')
  } catch {
    /* Diagnostics must not change authentication/error behavior. */
  }
}

const knownMessages = new Set([
  'Missing database connection settings',
  'Invalid database connection settings',
  'An explicit database allowlist is required'
])
const errorCodes = new Set([
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ENOTFOUND',
  'ECONNRESET',
  'ER_ACCESS_DENIED_ERROR',
  'ER_DBACCESS_DENIED_ERROR',
  'ER_BAD_DB_ERROR'
])
export function auditError(error: unknown) {
  // Arbitrary driver messages/stacks may contain credentials, connection URLs or SQL.
  // Preserve only catalog messages/codes and stack positions, never arbitrary text.
  if (!(error instanceof Error))
    return { error_message: 'Non-Error exception', error_stack: [] }
  const code = (error as Error & { code?: unknown }).code
  return {
    error_message: knownMessages.has(error.message)
      ? error.message
      : 'Operation failed (details redacted)',
    error_code:
      typeof code === 'string' && errorCodes.has(code) ? code : undefined,
    error_stack: (error.stack ?? '')
      .split('\n')
      .slice(1, 9)
      .map((line) => {
        const position = line.match(/:(\d+):(\d+)\)?$/)
        return position
          ? `at [redacted]:${position[1]}:${position[2]}`
          : 'at [redacted]'
      })
  }
}

type AuditFields = {
  status?: number | null
  phase?: 'gateway' | 'forwarded' | 'handler'
  reason?:
    | 'https_required'
    | 'credentials_rejected'
    | 'client_config_invalid'
    | 'method_mismatch'
    | 'endpoint_unconfigured'
    | 'scope_missing'
    | 'database_missing'
    | 'database_forbidden'
    | 'schema_config_invalid'
    | 'schema_read_failed'
    | 'downstream_failed'
    | 'auth_store_unavailable'
    | 'auth_throttled'
  databases?: readonly string[]
  error?: unknown
}
export function audit(
  request: Request,
  event: AuditEvent,
  fields: AuditFields = {}
) {
  try {
    const state = auditContext(request)
    const path = new URL(request.url).pathname
    const knownPath =
      /^\/api\/(schema|chat2data|refine-sql|refineSql|jobs|hello)$/.test(path)
    const ua = request.headers.get('user-agent') ?? ''
    // Request strings are attacker controlled: enumerate paths/methods/UA families, omit query/body.
    const userAgent = !ua
      ? 'absent'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Edg\//.test(ua)
          ? 'Edge'
          : /Chrome\//.test(ua)
            ? 'Chrome'
            : /Safari\//.test(ua)
              ? 'Safari'
              : /^curl\//.test(ua)
                ? 'curl'
                : 'other'
    console.info(
      JSON.stringify({
        log_type: 'security_audit',
        event,
        timestamp: new Date().toISOString(),
        request_id: state.requestId,
        method: /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(
          request.method
        )
          ? request.method
          : 'OTHER',
        path: knownPath ? path : '/api/[unrecognized]',
        source_ip: state.sourceIp,
        source_ip_source: state.source,
        user_agent: userAgent,
        key_id: state.keyId ?? null,
        client_id: state.clientId ?? null,
        token_fingerprint: state.fingerprint ?? null,
        status: fields.status ?? null,
        phase: fields.phase,
        reason: fields.reason,
        duration_ms: Math.max(0, Math.round(performance.now() - state.started)),
        databases: fields.databases?.filter((db) =>
          /^[a-zA-Z0-9_]{1,64}$/.test(db)
        ),
        ...(fields.error === undefined ? {} : auditError(fields.error))
      })
    )
  } catch {
    /* A failing log sink must not authorize a request or mask an API response. */
  }
}

export function auditResponse(request: Request, response: Response): Response {
  response.headers.set('x-request-id', auditContext(request).requestId)
  audit(request, 'access', { status: response.status, phase: 'handler' })
  return response
}

export function auditJson(
  request: Request,
  ...args: Parameters<typeof Response.json>
): Response {
  return auditResponse(request, Response.json(...args))
}
