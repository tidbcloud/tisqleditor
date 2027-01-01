import { randomBytes, createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export function createApiClient(policy, hours = 24) {
  if (
    !policy ||
    typeof policy.id !== 'string' ||
    !/^[a-zA-Z0-9_-]{1,64}$/.test(policy.id) ||
    typeof policy.owner !== 'string' ||
    !/^[a-zA-Z0-9_-]{1,64}$/.test(policy.owner) ||
    !['schema-reader', 'ai-user', 'operator'].includes(policy.role) ||
    !Array.isArray(policy.scopes) ||
    !policy.scopes.length ||
    !Array.isArray(policy.databases) ||
    !policy.databases.length ||
    !Number.isInteger(hours) ||
    hours < 1 ||
    hours > 2160
  )
    throw new Error('Invalid policy or lifetime')
  const secret = randomBytes(32).toString('hex')
  const now = Date.now()
  return {
    credential: `${policy.id}.${secret}`,
    client: {
      id: policy.id,
      owner: policy.owner,
      role: policy.role,
      scopes: policy.scopes,
      databases: policy.databases,
      tokenHash: createHash('sha256').update(secret).digest('hex'),
      issuedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + hours * 3600000).toISOString(),
      revokedAt: null
    }
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const [policyPath, outputPath, hours] = process.argv.slice(2)
    if (!policyPath || !outputPath)
      throw new Error(
        'Usage: node scripts/create-api-client.mjs POLICY_JSON NEW_SECRET_FILE [HOURS]'
      )
    const generated = createApiClient(
      JSON.parse(readFileSync(policyPath, 'utf8')),
      hours === undefined ? 24 : Number(hours)
    )
    // Never print a credential, overwrite an existing key, or write a world-readable file.
    writeFileSync(outputPath, JSON.stringify(generated, null, 2) + '\n', {
      flag: 'wx',
      mode: 0o600
    })
    console.log(
      'Credential written to the requested private file; only its client record belongs in API_CLIENTS.'
    )
  } catch (error) {
    console.error(
      error instanceof Error && error.message.startsWith('Usage:')
        ? error.message
        : 'Credential generation failed; check policy, output path and lifetime.'
    )
    process.exitCode = 1
  }
}
