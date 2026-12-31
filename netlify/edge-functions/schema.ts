import { audit, auditContext, auditResponse } from '../../shared/audit.ts'
import { apiGuard, authorizedDatabases } from '../../shared/api-security.ts'
// @deno-types="../vendor/tidbcloud-serverless-0.2.0/index.d.ts"
import { connect } from '@tidbcloud/serverless'
import { statementConfiguration } from '../../shared/statement-security.ts'
import { readSchema } from '../../shared/schema.ts'

export default async (req: Request, context?: { ip?: string }) => {
  auditContext(req, { sourceIp: context?.ip })
  const respond = (...args: Parameters<typeof Response.json>) =>
    auditResponse(req, Response.json(...args))
  const denied = await apiGuard(
    req,
    Netlify.env.get('TIDBCLOUD_API_CLIENTS'),
    'GET',
    {
      endpoint: 'schema',
      allowLocalHttp:
        Netlify.env.get('CONTEXT') === 'dev' &&
        Netlify.env.get('API_ALLOW_LOCAL_HTTP') === 'true',
      trustForwardedProto:
        Netlify.env.get('API_TRUST_FORWARDED_PROTO') === 'true'
    }
  )
  if (denied) return auditResponse(req, denied)

  let configuration: ReturnType<typeof statementConfiguration>
  try {
    configuration = statementConfiguration(
      Netlify.env.get('TIDBCLOUD_DATABASE_URL'),
      Netlify.env.get('TIDBCLOUD_STATEMENT_ALLOWED_DATABASES')
    )
  } catch (error) {
    audit(req, 'config_error', {
      status: 503,
      reason: 'schema_config_invalid',
      error
    })
    return respond(
      {
        code: 503,
        message: 'Database URL or database allowlist is missing or invalid',
        data: {}
      },
      { status: 503 }
    )
  }
  configuration.databases = authorizedDatabases(req, configuration.databases)
  if (!configuration.databases.length) {
    audit(req, 'access_denied', {
      status: 403,
      reason: 'database_forbidden',
      databases: []
    })
    return respond(
      { code: 403, message: 'Forbidden', data: {} },
      { status: 403, headers: { 'cache-control': 'no-store' } }
    )
  }
  try {
    // Avoid the driver's implicit default database when the URL ends with '/'.
    configuration.url.pathname = '/' + configuration.databases[0]
    const conn = connect({ url: configuration.url.toString() })
    const schema = await readSchema(
      configuration.databases,
      async (sql, params) =>
        (await conn.execute(sql, params)) as Record<string, any>[]
    )
    audit(req, 'privileged_read', {
      status: 200,
      databases: configuration.databases
    })
    return respond(
      { code: 200, message: 'ok', data: schema },
      { headers: { 'cache-control': 'no-store' } }
    )
  } catch (error) {
    audit(req, 'db_error', {
      status: 502,
      reason: 'schema_read_failed',
      databases: configuration.databases,
      error
    })
    // Do not expose connection strings or driver errors to unauthenticated clients.
    return respond(
      {
        code: 502,
        message:
          'Unable to read database schema; check database connectivity and account permissions',
        data: {}
      },
      { status: 502 }
    )
  }
}

export const config = { path: '/api/schema' }
