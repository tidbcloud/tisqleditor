import { audit, auditActor } from '../../shared/audit.ts'

Deno.test(
  'Deno console receives structured, redacted audit records without Node imports',
  async () => {
    const original = console.info
    const lines: string[] = []
    console.info = (line: string) => {
      lines.push(line)
    }
    try {
      const request = new Request(
        'https://example.test/api/schema?token=private',
        {
          headers: { 'x-request-id': 'b404e962-0daa-4619-a7eb-2d70f0e2fe17' }
        }
      )
      await auditActor(
        request,
        'Bearer synthetic-deno-audit-secret',
        'deno-client'
      )
      const error = new Error('mysql://user:private@database/ raw SQL')
      audit(request, 'db_error', { status: 502, databases: ['game'], error })
      const record = JSON.parse(lines[0])
      if (
        record.event !== 'db_error' ||
        record.status !== 502 ||
        record.client_id !== 'deno-client' ||
        record.path !== '/api/schema'
      )
        throw new Error('Invalid audit record')
      if (record.token_fingerprint.length !== 16)
        throw new Error('Missing fingerprint')
      if (
        lines[0].includes('synthetic-deno-audit-secret') ||
        lines[0].includes('private') ||
        lines[0].includes('raw SQL')
      )
        throw new Error('Audit log leaked a secret')
    } finally {
      console.info = original
    }
  }
)
