import { netlifyApiGuard } from '../api-auth.ts'
import type { Config, Context } from '@netlify/edge-functions'

export default async (req: Request, context?: Context) => {
  const denied = await netlifyApiGuard(req, 'POST', 'refine', context?.ip)
  if (denied) return denied

  const body = await req.json().catch(() => null)
  if (
    typeof body?.database !== 'string' ||
    !body.database.trim() ||
    typeof body?.sql !== 'string' ||
    !body.sql.trim()
  ) {
    return Response.json(
      {
        code: 400,
        msg: 'bad request, database or sql should not empty.',
        data: {}
      },
      { status: 400 }
    )
  }

  // The job ID selects a fixed local result in /api/jobs.
  return Response.json({
    code: 200,
    msg: '',
    result: {
      job_id: 'mock-refine-sql',
      session_id: 'mock-session'
    }
  })
}

export const config: Config = { path: '/api/refineSql' }
