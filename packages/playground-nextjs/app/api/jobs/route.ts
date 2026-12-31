import {
  auditContext,
  auditJson,
  auditResponse
} from '../../../../../shared/audit'
import { apiGuard } from '../../../../../shared/api-security'
export async function GET(req: Request) {
  auditContext(req, {
    trustForwardedFor: process.env.API_TRUST_CLIENT_IP_HEADER === 'true'
  })
  const denied = await apiGuard(req, process.env.API_CLIENTS, 'GET', {
    endpoint: 'jobs',
    allowLocalHttp:
      process.env.NODE_ENV === 'development' &&
      process.env.API_ALLOW_LOCAL_HTTP === 'true',
    trustForwardedProto: process.env.API_TRUST_FORWARDED_PROTO === 'true'
  })
  if (denied) return auditResponse(req, denied)

  const jobId = new URL(req.url).searchParams.get('job_id')
  if (!jobId) {
    return auditJson(
      req,
      { code: 400, msg: 'bad request, job_id is empty', data: {} },
      { status: 400 }
    )
  }

  if (jobId !== 'mock-chat2data' && jobId !== 'mock-refine-sql') {
    return auditJson(
      req,
      { code: 404, msg: 'Mock job not found', data: {} },
      { status: 404 }
    )
  }

  // Fixed demo results; no cluster or external service is contacted.
  const result =
    jobId === 'mock-refine-sql'
      ? {
          rewritten_sql:
            'SELECT * FROM `games` ORDER BY `recommendations` DESC LIMIT 10;',
          solution: 'Mock SQL refinement: limit the demo query to 10 results.'
        }
      : {
          sql: 'SELECT * FROM `games` ORDER BY `recommendations` DESC LIMIT 20;',
          sql_error: null
        }

  return auditJson(req, {
    code: 200,
    msg: '',
    result: {
      job_id: jobId,
      status: 'done',
      reason: '',
      ended_at: Math.floor(Date.now() / 1000),
      result
    }
  })
}
