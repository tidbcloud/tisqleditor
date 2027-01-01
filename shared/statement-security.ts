const validDatabase = (name: string) =>
  /^[a-zA-Z0-9_]{1,64}$/.test(name) &&
  !/^(mysql|information_schema|performance_schema|sys|metrics_schema|inspection_schema|lightning_task_info)$/i.test(
    name
  )

export type DatabaseSecrets = {
  host?: string
  port?: string
  username?: string
  password?: string
  database?: string
}

// Credentials come from individually injected server secrets, never a credential-bearing URL.
export function statementConfiguration(
  settings: DatabaseSecrets,
  allowedDatabases: string | undefined
): { url: URL; databases: string[] } {
  const { host, port, username, password, database } = settings
  if (!host || !username?.trim() || !password)
    throw new Error('Missing database connection settings')
  const dnsHost =
    host.length <= 253 &&
    host
      .split('.')
      .every((label) =>
        /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(label)
      )
  const ipv6Host = /^\[[a-fA-F0-9:]+\]$/.test(host)
  if (
    (!dnsHost && !ipv6Host) ||
    /[\r\n\0]/.test(username + password) ||
    (port !== undefined &&
      port !== '' &&
      (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535)) ||
    (database !== undefined && database !== '' && !validDatabase(database))
  )
    throw new Error('Invalid database connection settings')
  let url: URL
  try {
    url = new URL(`mysql://${host}/`)
  } catch {
    throw new Error('Invalid database connection settings')
  }
  url.username = encodeURIComponent(username)
  url.password = encodeURIComponent(password)
  if (port) url.port = String(Number(port))
  if (database) url.pathname = '/' + database
  const databases =
    allowedDatabases === undefined
      ? [database ?? '']
      : allowedDatabases.split(',').map((name) => name.trim())
  if (!databases.length || !databases.every(validDatabase))
    throw new Error('An explicit database allowlist is required')
  return { url, databases }
}
