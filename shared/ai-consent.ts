// Consent is per remote origin and page lifetime; no SQL or credentials are stored.
const approvedOrigins = new Set<string>()

export function approveAiRequest(origin: string): boolean {
  const target = new URL(origin)
  if (['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) return true
  if (target.protocol !== 'https:') return false
  if (approvedOrigins.has(target.origin)) return true
  const approved = window.confirm(
    `Send editor data to ${target.origin}? AI requests send database and question, or selected SQL and feedback. The server may log or retain this data. Allow for this page session?`
  )
  if (approved) approvedOrigins.add(target.origin)
  return approved
}
