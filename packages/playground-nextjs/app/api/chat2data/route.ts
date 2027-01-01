import { nextApiGuard } from '../../../api-auth'
import { auditJson, auditResponse } from '../../../../../shared/audit'
export async function POST(req: Request) {
  const denied = await nextApiGuard(req, 'POST', 'chat')
  if (denied) return auditResponse(req, denied)

  const body = await req.json().catch(() => null)
  if (
    typeof body?.database !== 'string' ||
    !body.database.trim() ||
    typeof body?.question !== 'string' ||
    !body.question.trim()
  ) {
    return auditJson(
      req,
      {
        code: 400,
        msg: 'bad request, database or question should not empty.',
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
      job_id: 'mock-chat2data',
      session_id: 'mock-session'
    }
  })
}
