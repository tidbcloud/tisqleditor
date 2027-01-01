# Secret storage, rotation and historical review

## Storage boundary and migration

The root and all three playground ignore files now ignore `.env`, `.env.*` and
`.env*.local`, preserving only the exact `.env.example` template. Root rules also
cover nested packages. This prevents accidental `git add -A` of env files; it is
not a substitute for review/scanning and does not stop `git add -f` or credentials
pasted into source, logs, issue comments or build artifacts. Ignoring a filename
does not untrack an already committed file. The tracked-file check permits only exact `.env.example` templates; both the
Next.js template and new root template contain no secret values.

Production secret values must be provisioned using Netlify's runtime environment
variables or the Next.js hosting platform's server-side secret variables. If your
organization uses Vault, Secrets Manager or SSM, have that approved integration
inject the same variables; this application does not write credentials to a local
file or introduce a new service account/API key for a secret-store SDK.

Database credentials use independent DATABASE*HOST, DATABASE_PORT, DATABASE_USER,
DATABASE_PASSWORD and optional DATABASE_NAME fields (TIDBCLOUD* prefix for Netlify).
The existing explicit deployment allowlist remains required when no single name
is configured. The shared builder validates fields, URL-encodes user/password and
assembles a connection URL only in memory for the driver. It rejects absent
passwords, credential-bearing host strings, control characters, invalid ports and
system database names. No DATABASE_URL/TIDBCLOUD_DATABASE_URL fallback remains.
Remove the retired URL settings after migrating and validating all instances.

The API already uses per-key records in API_CLIENTS/TIDBCLOUD_API_CLIENTS with id,
owner, tokenHash, issue/expiry/revocation timestamps, role, scopes and database
grants; legacy API_TOKEN/TIDBCLOUD_API_TOKEN/STATEMENT_API_TOKEN do not grant access.
The server stores a hash rather than the raw client credential, compares through
the shared fixed-size primitive and logs key IDs/fingerprints without secret
values. Do not replace it with a plaintext API_TOKENS_JSON compatibility channel.
The required shared Redis service token is also a server-side secret and must not
be placed in a frontend env file or committed template.

For isolated local development, use only an ignored `.env.local` with synthetic or
least-privilege development credentials. Next.js loads its package-local file;
a Netlify dev launcher must explicitly support/loading the root local file into
its server environment. Check `git check-ignore -v <path>` and `git diff --cached`
before staging, without printing or pasting its values. Do not assume Vite's env
loader is a safe place for server credentials. Secret template values stay blank;
`TIDBCLOUD_API_CLIENTS=[]` intentionally denies all requests.

## Rotation policy and responsibilities

Record a named accountable owner, service/environment, secret-store location,
issue/expiry date, rotation due date and revocation evidence in the organization's
protected secret inventory. Do not put secret values in this inventory or in Git.
The owner is an actual assigned person/team; role descriptions here are not a
claim that anyone has been assigned or that a live credential was rotated.

| Secret                       | Accountable role                                     | Routine lifetime / rotation                                                                                                                                             |
| ---------------------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API client credential        | The integration owner recorded in each client record | Generator defaults to 24 hours; renew before expiresAt. Code caps lifetime at 90 days; longer-than-standard use requires the organization's explicit exception process. |
| TiDB read-only user/password | Database administrator with deployment owner         | Rotate at least every 90 days, or sooner under organizational policy. Use a unique user per service/environment.                                                        |
| Redis limiter service token  | Platform/deployment owner                            | Rotate at least every 90 days or before provider expiry, whichever comes first. Scope to the intended limiter store/operations.                                         |
| npm publication token        | Package-release owner                                | Follow the protected environment's expiry/rotation policy in release-security.md; prefer the reviewed OIDC migration.                                                   |

All suspected exposures require immediate revocation/rotation; planned intervals
are not a grace period for compromised credentials. A Git change alone neither
updates platform secrets nor revokes a database/registry credential.

For planned API rotation:

1. Generate a fresh key ID/32-byte secret and a bounded-lifetime record for the same
   owner with only the required scopes/databases. Keep raw credentials solely in
   the integration's secret store; inject the hash record into the server config.
2. Deploy the old and new non-revoked records to every instance before switching
   integrations. Confirm the new key works only within its grants.
3. Switch the integration, then set revokedAt on the old record or remove it.
   Propagate/restart every deployment as required and confirm the old key returns
   401 everywhere. Do not leave the overlap beyond the old key's expiry or the
   approved migration window. There is no implicit old-secret fallback.

For planned database rotation without relying on a single password change:

1. Have the DBA create a replacement read-only user with the same narrowly scoped
   demo-metadata grants. Do not grant cluster-wide access or reuse a writer.
2. Update the platform's separate DATABASE*USER/DATABASE_PASSWORD secrets (Netlify
   uses the TIDBCLOUD* names), update/redeploy all instances as required by the
   platform, and verify schema access/audit events and unrelated-denial cases.
3. Revoke/drop the old user after rollout; confirm it can no longer connect. Keep
   the two-user overlap within the approved rollout window, at most 24 hours.
   For a suspected compromise, revoke first and accept service interruption if
   necessary rather than retaining a compromised account for zero downtime.

Use platform access controls for secret reads/updates and audit the changes. Never
log the assembled database URL or print a raw credential while verifying it.

## Historical review performed in this session

The repository was non-shallow. All accessible remote branches and tags were
fetched before scanning. The examined working HEAD was `91a57f9`; the review used
Gitleaks **v8.30.1**, downloaded from its official release and checksum-verified.
No repository content or findings were uploaded to a scanning service.

- `git log --all -- '*.env' '.env*' '**/.env*'` reviewed env-file history metadata;
  the scan baseline tracked only the existing Next.js example. This change adds
  the value-free root example.
- The default Gitleaks `git --log-opts=--all --redact=100` scan found 9 generic-key
  detections, all in the intentionally public `shared/test/client-fixture.ts`.
  Each fixture's deterministic test derivation and stored hash were checked.
- A second full-history scan with the defaults plus targeted MySQL-URL-password
  and legacy shared-token-assignment rules found 21 detections: the same 9 public
  fixtures and 12 synthetic MySQL URLs in test files. The URL matches used reserved
  test hosts and explicit synthetic/test-only password literals. No additional
  literal legacy token was detected. No real production credential was confirmed
  in the scanned reachable history.
- Matches were triaged, not suppressed through a broad test-directory allowlist.
  Scan output/reports were fully redacted; they remain in the local temporary
  audit directory rather than being committed. This document retains the scope
  and classification, not credential values or complete raw source snippets.

This is evidence for the fetched reachable Git snapshot, not proof that secrets
never existed. It does not cover unavailable refs, forks/clones, deleted remote
refs, reflogs, hosting settings, CI logs/artifacts, or ignored/untracked local
secret files. Weak/unrecognized secret formats can evade automated detectors.
Do not paste an unredacted scanner report into an issue or PR.

If a later scan or independent review confirms a real exposure, notify the named
owner through the organization's approved incident process, revoke the API key
and reset/revoke the affected database user immediately, update all integrations
and deployments, then verify old credentials fail and review security logs. Only
after revocation, evaluate coordinated `git filter-repo` cleanup and force-pushes
with repository administrators. History cleanup cannot invalidate a leaked secret
or remove existing clones. This change performs no history rewrite, remote secret
updates, database password reset, or live token revocation.

## Checks

Run `node --test scripts/env-hygiene.test.mjs`, the playground API Jest suite and
TypeScript checks. The env tests exercise Git's actual ignore behavior across
packages, retain exact templates, reject tracked runtime env files and check that
template password/token fields are blank. Schema tests cover separate credentials,
reserved URL characters, absent fields, host/port validation and unchanged database
allowlist enforcement. Deno tests are updated for the split fields but require a
Deno installation to run locally.
