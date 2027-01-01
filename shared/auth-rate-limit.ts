// Atomic Redis reservations count concurrent guesses as failures until authentication succeeds.
// Both adapters must point at the same writable Redis REST database and namespace.
export const authRateScript = `
local limits = {20, 5}
local clock = redis.call('TIME')
local now = tonumber(clock[1]) * 1000 + math.floor(tonumber(clock[2]) / 1000)
if ARGV[1] == 'release' then
  for i, key in ipairs(KEYS) do
    if redis.call('EXISTS', key) == 1 then
      local count = math.max(0, tonumber(redis.call('HGET', key, 'count') or '0') - 1)
      redis.call('HSET', key, 'count', count)
      if count < limits[i] then redis.call('HDEL', key, 'until') end
    end
  end
  return 0
end
local wait = 0
for _, key in ipairs(KEYS) do
  wait = math.max(wait, tonumber(redis.call('HGET', key, 'until') or '0') - now)
end
if wait > 0 then return math.ceil(wait / 1000) end
for i, key in ipairs(KEYS) do
  local count = redis.call('HINCRBY', key, 'count', 1)
  if redis.call('PTTL', key) < 0 then redis.call('PEXPIRE', key, 900000) end
  if count >= limits[i] then
    local delay = math.min(300000, 1000 * 2 ^ math.min(count - limits[i], 9))
    redis.call('HSET', key, 'until', now + delay)
  end
end
return 0
`

export type AuthRateConfig = {
  url?: string
  token?: string
  namespace?: string
}
export async function sha256Text(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value)
  )
  if (bytes.byteLength !== 32) throw new Error('Unexpected SHA-256 output')
  return Array.from(new Uint8Array(bytes), (n) =>
    n.toString(16).padStart(2, '0')
  ).join('')
}

export async function reserveAuthAttempt(
  config: AuthRateConfig | undefined,
  sourceIp: string | null,
  authorization: string
) {
  if (!config?.url || !config.token?.trim())
    throw new Error('Auth limiter unavailable')
  const url = new URL(config.url)
  const namespace = config.namespace ?? 'tisqleditor-auth-v1'
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    !/^[a-zA-Z0-9_-]{1,64}$/.test(namespace)
  )
    throw new Error('Auth limiter unavailable')
  const [source, credential] = await Promise.all([
    sha256Text(sourceIp ?? 'unattributed'),
    sha256Text(authorization.length <= 8192 ? authorization : 'oversized')
  ])
  const keys = [
    `{${namespace}}:ip:${source}`,
    `{${namespace}}:pair:${source}:${credential}`
  ]
  const command = async (action: 'reserve' | 'release') => {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 1500)
    try {
      const response = await fetch(url.origin, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${config.token}`,
          'content-type': 'application/json'
        },
        body: JSON.stringify(['EVAL', authRateScript, 2, ...keys, action]),
        signal: controller.signal,
        redirect: 'error',
        cache: 'no-store'
      })
      if (!response.ok) throw new Error('Auth limiter unavailable')
      const data = await response.json()
      if (
        data.error ||
        !Number.isInteger(data.result) ||
        data.result < 0 ||
        data.result > 300
      )
        throw new Error('Auth limiter unavailable')
      return data.result as number
    } finally {
      clearTimeout(timeout)
    }
  }
  return {
    retryAfter: await command('reserve'),
    release: () => command('release')
  }
}
