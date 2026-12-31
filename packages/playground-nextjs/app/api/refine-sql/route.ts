import {
  auditContext,
  auditJson,
  auditResponse
} from '../../../../../shared/audit'
import { apiGuard } from '../../../../../shared/api-security'
export async function POST(req: Request) {
  auditContext(req, {
    trustForwardedFor: process.env.API_TRUST_CLIENT_IP_HEADER === 'true'
  })
  const denied = await apiGuard(req, process.env.API_CLIENTS, 'POST', {
    endpoint: 'refine',
    allowLocalHttp:
      process.env.NODE_ENV === 'development' &&
      process.env.API_ALLOW_LOCAL_HTTP === 'true',
    trustForwardedProto: process.env.API_TRUST_FORWARDED_PROTO === 'true'
  })
  if (denied) return auditResponse(req, denied)

  const body = await req.json().catch(() => null)
  if (
    typeof body?.database !== 'string' ||
    !body.database.trim() ||
    typeof body?.sql !== 'string' ||
    !body.sql.trim()
  ) {
    return auditJson(
      req,
      {
        code: 400,
        msg: 'bad request, database or sql should not empty.',
        data: {}
      },
      { status: 400 }
    )
  }

  // The job ID selects a fixed local result in /api/jobs.
  return auditJson(req, {
    code: 200,
    msg: '',
    result: {
      job_id: 'mock-refine-sql',
      session_id: 'mock-session'
    }
  })
}
