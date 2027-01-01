import { nextApiGuard } from '../../../api-auth'
import { audit, auditResponse } from '../../../../../shared/audit'
import { authorizedDatabases } from '../../../../../shared/api-security'
import { connect } from '@tidbcloud/serverless'
import { statementConfiguration } from '../../../../../shared/statement-security'
import { readSchema } from '../../../../../shared/schema'

export async function GET(req: Request) {
  const respond = (...args: Parameters<typeof Response.json>) =>
    auditResponse(req, Response.json(...args))
  const denied = await nextApiGuard(req, 'GET', 'schema')
  if (denied) return auditResponse(req, denied)

  let configuration: ReturnType<typeof statementConfiguration>
  try {
    configuration = statementConfiguration(
      {
        host: process.env.DATABASE_HOST,
        port: process.env.DATABASE_PORT,
        username: process.env.DATABASE_USER,
        password: process.env.DATABASE_PASSWORD,
        database: process.env.DATABASE_NAME
      },
      process.env.STATEMENT_ALLOWED_DATABASES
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
        message:
          'Database settings or database allowlist are missing or invalid',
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
