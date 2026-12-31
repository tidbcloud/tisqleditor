const validDatabase = (name: string) =>
  /^[a-zA-Z0-9_]{1,64}$/.test(name) &&
  !/^(mysql|information_schema|performance_schema|sys|metrics_schema|inspection_schema|lightning_task_info)$/i.test(
    name
  )

// An empty URL path must never imply access to every database.
export function statementConfiguration(
  connectionString: string | undefined,
  allowedDatabases: string | undefined
): { url: URL; databases: string[] } {
  if (!connectionString) throw new Error('Missing database connection URL')
  const url = new URL(connectionString)
  if (url.protocol !== 'mysql:' || !url.hostname || url.hash)
    throw new Error('Invalid database connection URL')
  const configuredDatabase = decodeURIComponent(url.pathname.slice(1))
  const databases =
    allowedDatabases === undefined
      ? [configuredDatabase]
      : allowedDatabases.split(',').map((name) => name.trim())
  if (!databases.length || !databases.every(validDatabase))
    throw new Error('An explicit database allowlist is required')
  return { url, databases }
}
