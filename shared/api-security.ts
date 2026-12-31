import { timingSafeEqualStrings } from './safe-equal.ts'

// Used by middleware and handlers: middleware alone is not an auth boundary.
export async function apiGuard(
  request: Request,
  token: string | undefined,
  method?: string,
  transport: { allowLocalHttp?: boolean; trustForwardedProto?: boolean } = {}
): Promise<Response | undefined> {
  const url = new URL(request.url)
  const forwarded = request.headers.get('x-forwarded-proto')
  // Opt in only behind a gateway that strips and overwrites this header.
  const protocol =
    transport.trustForwardedProto && forwarded !== null
      ? forwarded === 'https'
        ? 'https:'
        : 'http:'
      : url.protocol
  const localHttp =
    transport.allowLocalHttp &&
    url.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (protocol !== 'https:' && !localHttp) {
    return Response.json(
      { code: 403, message: 'HTTPS required', msg: 'HTTPS required', data: {} },
      { status: 403, headers: { 'cache-control': 'no-store' } }
    )
  }
  if (
    !token?.trim() ||
    !(await timingSafeEqualStrings(
      request.headers.get('authorization') ?? '',
      `Bearer ${token}`
    ))
  ) {
    return Response.json(
      { code: 401, message: 'Unauthorized', msg: 'Unauthorized', data: {} },
      {
        status: 401,
        headers: { 'cache-control': 'no-store', 'www-authenticate': 'Bearer' }
      }
    )
  }
  if (method && request.method !== method) {
    return Response.json(
      {
        code: 405,
        message: 'Method not allowed',
        msg: 'Method not allowed',
        data: {}
      },
      { status: 405, headers: { Allow: method, 'cache-control': 'no-store' } }
    )
  }
}
