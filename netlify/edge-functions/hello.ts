import { apiGuard } from '../../shared/api-security.ts'
export default async (req: Request) => {
  const denied = await apiGuard(
    req,
    Netlify.env.get('TIDBCLOUD_API_CLIENTS'),
    'GET',
    {
      endpoint: 'hello',
      allowLocalHttp:
        Netlify.env.get('CONTEXT') === 'dev' &&
        Netlify.env.get('API_ALLOW_LOCAL_HTTP') === 'true',
      trustForwardedProto:
        Netlify.env.get('API_TRUST_FORWARDED_PROTO') === 'true'
    }
  )
  if (denied) return denied

  return new Response('Hello world')
}

export const config = { path: '/api/hello' }
