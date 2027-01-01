import { netlifyApiGuard } from '../api-auth.ts'
export default async (req: Request, context?: { ip?: string }) => {
  const denied = await netlifyApiGuard(req, 'GET', 'hello', context?.ip)
  if (denied) return denied

  return new Response('Hello world')
}

export const config = { path: '/api/hello' }
