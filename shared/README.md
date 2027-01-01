All Next.js and Netlify `/api/*` endpoints require a client-specific `Authorization: Bearer <key_id>.<secret>`. Configure the server-only JSON client array in `API_CLIENTS` (Next.js) or `TIDBCLOUD_API_CLIENTS` (Netlify). The former global `API_TOKEN`, `TIDBCLOUD_API_TOKEN`, and `STATEMENT_API_TOKEN` no longer grant access; there is no compatibility fallback. Missing, empty, malformed or ambiguous configuration denies all requests with HTTP 401. Invalid credentials return 401; authenticated callers missing an endpoint scope or database grant receive 403. The shared guard rejects non-HTTPS requests with 403 before reading Authorization. Browser playground calls currently do not supply credentials: configuring clients alone does not enable the UI. An authenticated integration must supply its own client token; never embed server credentials in public frontend environment variables or bundles.

## Clients, roles and resource scopes

Each client array entry must contain the following fields:

| Field       | Meaning                                                                                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`        | Unique stable client identity, 1–64 ASCII letters, digits, underscores or hyphens. Identity comes from the matching credential, never from a request header. |
| `owner`     | Stable owner/team identity, with the same character restrictions as `id`.                                                                                    |
| `tokenHash` | Lowercase 64-hex SHA-256 of the 64-hex secret string. Raw `token` fields are rejected.                                                                       |
| `issuedAt`  | Required UTC ISO timestamp with milliseconds; not valid before this time.                                                                                    |
| `expiresAt` | Required UTC ISO timestamp with milliseconds, later than issuance and at most 90 days after it.                                                              |
| `revokedAt` | Explicit `null` for active keys; any timestamp revokes the key when configuration reaches the instance.                                                      |
| `role`      | One of the role names below; defines the maximum scope set that may be assigned.                                                                             |
| `scopes`    | Nonempty explicit array containing only scopes permitted by the role. No implicit role grants or wildcard scopes.                                            |
| `databases` | Nonempty explicit array of authorized database names. No wildcard, system databases, or case folding.                                                        |

| Role            | Allowed scope ceiling                                   |
| --------------- | ------------------------------------------------------- |
| `schema-reader` | `schema:read`                                           |
| `ai-user`       | `chat:create`, `sql:refine`, `jobs:read`                |
| `operator`      | All five defined scopes, each still explicitly assigned |

| Endpoint                                                | Method | Required scope and resource policy                                                                                                                                            |
| ------------------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/schema`                                           | GET    | `schema:read`; query and return only the intersection of the client database list and the deployment database allowlist. An empty intersection returns 403 before connecting. |
| `/api/chat2data`                                        | POST   | `chat:create`; body.database must belong to the client's database list.                                                                                                       |
| `/api/refine-sql` (Next.js), `/api/refineSql` (Netlify) | POST   | `sql:refine`; body.database must belong to the client's database list.                                                                                                        |
| `/api/jobs`                                             | GET    | `jobs:read`; `mock-chat2data` also requires `chat:create`, and `mock-refine-sql` also requires `sql:refine`.                                                                  |
| `/api/hello` (Netlify)                                  | GET    | `hello:read`                                                                                                                                                                  |

For example, a metadata integration should receive role `schema-reader`, scope
`schema:read`, and only its own database names. A question-only AI integration can
receive role `ai-user` with `chat:create` and `jobs:read`, omitting `sql:refine`.
An operator credential is not automatically entitled to any database or scope.
Unknown endpoint policies default to 403; add a server-owned policy before exposing
a new API. Every handler supplies its own endpoint policy, so a forged URL or
identity/role header cannot substitute a less privileged policy on direct calls.
Duplicate identities or credential hashes, unknown roles/scopes, scope assignments outside the
role ceiling and invalid database lists invalidate the entire configuration.

Jobs currently return fixed public demo results, not persisted caller SQL or user
jobs. The scope checks above protect these fixed mock resources; they do not claim
a per-owner job store. Before adding real asynchronous jobs, persist each job's
client identity and database and enforce both on every job lookup, including poll
and cancel operations. Do not reuse the shared mock IDs for private user results.

Both deployments enforce the shared guard in central `/api/*` middleware and again in every handler. Schema, jobs, and hello accept GET only; chat2data and refinement accept POST only. Authenticated requests using other methods return 405 with an Allow header. Next.js also enforces exported method dispatch. Responses crossing middleware have `Cache-Control: no-store` so authenticated data is not publicly cached. The AI and job endpoints remain local mocks and do not use Chat2Query credentials.

The Run action and `/api/statement` endpoint have been removed from both playgrounds. The unused `validateStatement` and `statementAuthorized` helpers and their obsolete tests were also removed; SQL text is never executed by chat/refinement mocks. There is no API for executing user-supplied SQL. Use a database account with read-only access to intended playground schema metadata; schema lookup values remain bound parameters.

Set `STATEMENT_ALLOWED_DATABASES=game,demo` for Next.js and `TIDBCLOUD_STATEMENT_ALLOWED_DATABASES=game,demo` for Netlify (replace examples with actual demo database names). The allowlist is mandatory unless a single valid DATABASE_NAME is configured; an omitted database never implies a cluster-wide grant. Database names are case-sensitive, 1–64 ASCII letters/digits/underscores, and system databases are prohibited. Client grants are intersected with this deployment allowlist before connecting or querying.

Configure connection fields separately through platform-injected server variables:

| Next.js             | Netlify                       | Purpose                                                                         |
| ------------------- | ----------------------------- | ------------------------------------------------------------------------------- |
| `DATABASE_HOST`     | `TIDBCLOUD_DATABASE_HOST`     | Host only, without protocol, path, userinfo or query.                           |
| `DATABASE_PORT`     | `TIDBCLOUD_DATABASE_PORT`     | Optional actual database port (1–65535); absent preserves the driver's default. |
| `DATABASE_USER`     | `TIDBCLOUD_DATABASE_USER`     | Dedicated read-only database user.                                              |
| `DATABASE_PASSWORD` | `TIDBCLOUD_DATABASE_PASSWORD` | Required independent secret, supplied by the hosting platform/secret manager.   |
| `DATABASE_NAME`     | `TIDBCLOUD_DATABASE_NAME`     | Optional demo database; required if no explicit deployment allowlist is set.    |

`DATABASE_URL` and `TIDBCLOUD_DATABASE_URL` are no longer consumed or used as fallbacks. Migrate before deploying this change: URL-only configurations return 503. The shared builder encodes the user/password and assembles the URL in memory immediately before use; no credential-bearing URL is written to disk or logs. Root `.env.example` is the Netlify template; `packages/playground-nextjs/.env.example` is the Next.js template. Production values belong in platform-managed runtime secrets or your managed secret store's environment injection, never a committed env file or a public frontend variable. This code does not create a managed secret-store integration or change live DB users/grants.

For local Next.js development only, copy its template to the ignored `.env.local`, configure the separate fields, allowlist and `API_CLIENTS`, and restart the dev server. A local Netlify backend may use an ignored root `.env.local` only if its launcher explicitly loads it into the server environment; the template does not claim every Netlify CLI mode automatically reads this filename. Never copy server secrets into the Vite/Vue frontend env or use VITE*/NEXT_PUBLIC* prefixes. Keep `.env.example` blank/value-free for secret fields. `.env` and all variants are ignored at every depth, but do not force-add them: ignore rules cannot prevent secrets copied into ordinary source files.

`/api/schema` returns 503 for missing/invalid connection settings or database allowlists and 502 for database failures. It reads metadata only for authorized demo databases and never runs SHOW DATABASES. Configuring clients alone does not authenticate browser requests. See [secret management and rotation](../docs/secret-management.md) for owner responsibilities, rotation windows, emergency revocation and the historical scan scope.

Credential comparison is now asynchronous. apiGuard compares each configured client credential using shared/safe-equal.ts: Web Crypto SHA-256 produces fixed-size digests, a native
subtle.timingSafeEqual extension is used when present, otherwise all 32 digest
bytes are compared without an early return. This is one implementation for both
Next.js Edge and Deno, with no Node-only runtime imports. Every middleware and
handler must await apiGuard before dispatch, handler parsing, database or other work.
The guard authenticates and checks scopes before cloning JSON bodies to validate
client database grants; handlers consume the original body only after authorization.
Missing/blank configuration still denies access, and existing 401/405 headers and
bodies are unchanged. Crypto failures propagate instead of authorizing requests.

Tests validate semantics, native-extension selection, failure handling and the
complete production call inventory. They run the actual Next.js bundled Edge VM
and Deno Web Crypto without network permissions; they do not perform timing probes
or make a platform/JIT timing-proof claim. The optional timingSafeEqual extension
is absent in the locally tested Node 22, Next.js Edge VM and Deno 2.9.10 runtimes;
the fixed-length comparison path is covered in each. Run the playground API Jest
suite and `deno test --config netlify/deno.json --frozen --no-remote --no-npm netlify/test/`.

## Transport policy and local development

Every handler and central middleware enforces HTTPS, including direct handler calls.
By default the guard uses the request URL protocol and ignores X-Forwarded-Proto.
Set server-only API_TRUST_FORWARDED_PROTO=true only when a trusted gateway strips
client-supplied X-Forwarded-Proto and overwrites it with the original transport.
Never expose the application directly when enabling that setting. Only the exact
value `https` is accepted; HTTP, lists and malformed values are rejected. The gateway
must also redirect/reject HTTP before credentials reach it: application rejection
cannot recover a token already transmitted over HTTP.

For explicit local HTTP development set API_ALLOW_LOCAL_HTTP=true. This exemption
only works for loopback URLs and Next.js NODE_ENV=development or Netlify CONTEXT=dev;
it does not enable public HTTP. Next.js emits HSTS for all routes and Netlify API
middleware emits it for allowed and rejected responses (one year, includeSubDomains,
no preload requested by this code).

Vite defaults to http://127.0.0.1:8888 (run a local Netlify dev backend separately).
Set VITE_API_PROXY_TARGET to an explicit origin to override it; remote targets must
use HTTPS. No credentials, paths, queries or fragments are allowed in the target.
The dev server prints the actual target, and the browser uses that same origin for
AI consent. Both playgrounds ask before sending database/question or selected
SQL/feedback to a non-loopback origin; declining sends no AI request. Consent lasts
only until page reload and is scoped to the destination origin. Production uses
the page origin. Any additional deployment-side proxy or onward AI provider must
be disclosed and reviewed by its operator; the browser cannot discover these.

Deployment verification (2026-12-31): a credential-free HEAD request to
http://tisqleditor-playground.netlify.app returned 301 to HTTPS; the HTTPS root
returned 200 with HSTS max-age=31536000; includeSubDomains; preload from Netlify.
This observation covers that public root only, not every deployment or API route.
Repository evidence does not establish who controls the Netlify site or its logging
and retention policies. Operators must verify ownership, access, SQL/prompt logging,
retention and deletion with the site administrator before approving remote use.

## Token rotation / revocation

Provision a separate high-entropy credential per integration in your secret manager.
Store the client array in the deployment secret settings (`API_CLIENTS` for Next.js,
`TIDBCLOUD_API_CLIENTS` for Netlify). Plan this migration before deploying: old shared
tokens intentionally stop working. First inventory clients and their minimum scope
and database grants, provision their credentials, configure the client array, then
update integrations and redeploy/restart all application instances. Raw token-list configurations are no longer accepted; migrate to hashes and required lifetime fields. Remove the old
global secret variables; they are no longer consulted.

To rotate, generate a new key ID/secret with the same owner and minimum grants,
update the integration, then set the old record's revokedAt or remove it.
Both keys may be explicitly present only for a bounded overlap ending at the old
key's expiry/revocation. There is no implicit fallback to another secret source.
To revoke a client, set revokedAt or remove its entry and redeploy/restart all instances. To revoke everyone, set the client array to `[]` (or unset it), then
redeploy/restart all instances. There is no fallback to a legacy credential.
Revocation takes effect when each running instance receives the updated config;
use the gateway to block a compromised client during rollout if immediate blocking
is required. Verify the removed credential receives 401 on every deployment, an
active allowed credential succeeds, and a credential without scope or database
access receives 403. No live deployment credentials are changed by repository edits.

Never paste tokens in issues, logs, frontend env variables or shell history. Do not
log the client configuration or Authorization header. Review access logs for suspected
exposure and follow the operator's incident procedure.

## Security audit logs

Both deployments emit one JSON object per `console.info` call with
`log_type=security_audit`. The shared Web API logger records `event`, UTC
`timestamp`, `request_id`, normalized HTTP `method` and `path`, `source_ip` with
its provenance, a `user_agent` family, authenticated `client_id`, `status`,
`reason`, and monotonic `duration_ms`. Supported events include `auth_failed`,
`method_not_allowed`, `access_denied`, `invalid_request`, `config_error`,
`db_error`, `privileged_read`, `access`, and `gateway_error`.

The actor is the configured client identity, never a caller-provided identity
header. When a Bearer credential is present on HTTPS, logs include only the first
8 bytes (16 hex characters) of its SHA-256 digest as `token_fingerprint`, for
correlating failed attempts and credential rotation. A fingerprint is not an
identity or an authorization decision. Missing/non-Bearer/oversized headers have
no fingerprint; a hashing failure leaves it absent. HTTP rejection does not read
Authorization at all. Use high-entropy credentials because hashing a low-entropy
secret does not prevent guessing it. Fingerprints and client/IP metadata are
sensitive operational data and require access controls and a retention policy.

No token, Authorization header, client config, connection string, database
password, request body, query string, SQL, or returned schema content is logged.
Known API paths are enumerated; unknown paths become `/api/[unrecognized]`.
User-Agent is reduced to a family rather than copying attacker-controlled text.
Error logging deliberately does not copy arbitrary `err.message` or `err.stack`:
these can include all of the above. `auditError` retains catalogued configuration
messages, allowlisted connection/driver error codes, and redacted stack positions
(up to 8 frames without function names or source paths). Other messages become
`Operation failed (details redacted)`. Unknown exception objects are classified
without serialization. This is a field allowlist, not a regex scrubber that might
miss an unfamiliar credential format. Configuration failures cannot safely
identify a target database and omit that field; successful schema reads and
schema driver failures record only the already-authorized database names.

Each gateway forwards a validated UUID `X-Request-ID` or generates a fresh UUID;
the same ID is returned in response headers and included in handler audit events.
Caller-supplied IDs are correlation hints, not trusted identity. Netlify uses
`context.ip` and records the final `context.next(request)` response status.
Next.js middleware logs `phase=forwarded,status=null` on continuation: it cannot
observe the final route response. Each Next.js API handler logs `phase=handler` with
its actual status and the same request ID, including direct handler invocation.
Rejected gateway requests log their actual status. Durations are per request
stage, not a fabricated end-to-end latency. Gateway and handler audit records
are separate events, not duplicate privileged-read counts.

Next.js reports IP as unavailable by default. Enable the server-only
`API_TRUST_CLIENT_IP_HEADER=true` only behind a gateway that removes client-supplied
X-Forwarded-For and supplies the actual client address first. This is independent
of the HTTPS proxy trust setting. Invalid IP strings are omitted. Netlify uses
the platform Context address rather than trusting arbitrary forwarding headers.
A failing console sink does not change API authorization or response semantics;
platform ingestion failures must therefore be monitored outside the application.

Validation and deployment acceptance:

- Jest captures structured output from both actual handler implementations and
  gateway adapters; a dedicated test captures output inside Next.js's bundled
  Edge VM. It checks denial reasons, status/ID propagation, successful reads,
  config/driver failures, credential redaction, and a failing console sink.
- `deno test --config netlify/deno.json --frozen --no-remote --no-npm netlify/test/`
  includes a Deno console-output audit test. This requires a local Deno runtime.
- Local runtime output is not proof of hosted log delivery. After deploying, use
  each deployment's protected test client to make a missing/wrong-token request
  (401), a wrong-method request (405), and an allowed schema request (200).
  On an isolated staging deployment also test invalid DB config (503) and a
  simulated DB outage (502); never break production DB settings for a log test.
- Record the response X-Request-ID values, then find the corresponding JSON
  records in both the hosting function/Edge log viewer and any configured log
  drain. Confirm the actor, event, status and database fields, as well as absence
  of credentials, request body/query and schema output. Restrict access, set
  retention/deletion, and configure alerts on repeated auth failures and DB errors.
- This repository change does not deploy or have access to the hosted log viewer,
  drain settings or retention policies. Hosted ingestion remains an operator
  acceptance step; do not claim the production blind spot closed until it passes.

## Credential lifetime and shared anti-guessing protection

The current policy supersedes the former raw-token client list. A credential is
`key_id.secret`: key_id is the configured `id` (public lookup metadata), and secret
is exactly 32 random bytes encoded as 64 lowercase hexadecimal characters. Only
SHA-256(secret's hex text) is stored in `tokenHash`. The guard looks up the public
ID, hashes the secret, and compares fixed-size hashes through the existing shared
comparison primitive; unknown IDs also perform the comparison with a dummy hash.
The record must have owner, issuedAt, expiresAt, and revokedAt fields. Missing,
malformed, duplicate, plaintext or overlong-lifetime records invalidate the policy.
Expired, not-yet-valid and revoked keys receive the same 401 as wrong credentials.
Audit records include `key_id` for known key lookups; this routing field alone is
not proof of authentication. `client_id` is set only after successful validation.

The encoded length enforces 32 bytes of secret material; software cannot prove
that an operator chose it randomly by inspecting its hash. Use the supplied
cryptographic generator (or your secret manager), never a padded password. For
example, create a policy file containing id, owner, role, scopes and databases,
create a private `.local-credentials/` directory, then run:

```sh
node scripts/create-api-client.mjs policy.json .local-credentials/client.json 24
```

The generator creates a fresh 32-byte random secret, defaults to a 24-hour lifetime,
refuses lifetimes over 90 days, and writes a new mode-0600 file without printing or
overwriting a credential. The output contains `credential` for the integration and
`client` for the server-side client array. Move the credential to its secret store,
configure only the client record in API_CLIENTS/TIDBCLOUD_API_CLIENTS, then securely
remove the local file. The ignored directory must never be committed. The server
still validates role ceilings and resource grants, even for generated records.

All handlers and gateways now use platform adapters (`nextApiGuard` or
`netlifyApiGuard`) feeding one `platformAuth` and `apiGuard`. They have one place per
platform for environment reads; no handler contains a token comparison or legacy
secret fallback. The existing independent schema:read scope and intersection with
the deployment's explicit database allowlist remain mandatory. Use demo databases
and read-only DB credentials; never configure a whole operational cluster as the
playground allowlist.

Set the following server-only variables on **both** deployments:

- `API_AUTH_REDIS_REST_URL`: writable Redis REST HTTPS origin supporting atomic
  Redis EVAL ([Upstash-compatible POST JSON command API](https://upstash.com/docs/redis/features/restapi#post-command-in-body)).
- `API_AUTH_REDIS_REST_TOKEN`: a dedicated least-privilege service credential that
  can execute the limiter's script and key operations. Never use a read-only token.
- `API_AUTH_RATE_NAMESPACE`: same namespace for deployments that must share a
  budget (default tisqleditor-auth-v1); separate staging from production.

No shared store is provisioned by a source-code edit. Missing configuration,
network timeout (1.5 seconds), refused/redirected requests, invalid responses or
failed successful-attempt release return 503, never a bypass to authentication.
The adapter uses HTTPS, no redirects and no caching. It does not send caller
credentials, IP strings, SQL, database URLs or schema content to Redis: keys contain
SHA-256 digests of the source and bounded Authorization header plus a namespace.
The Redis service credential is sent only in its Authorization header.

The Lua script uses Redis server time and a single atomic EVAL over an IP bucket
and an IP+credential-fingerprint bucket. It reserves an attempt **before** checking
the credential, so parallel requests cannot all pass an uncounted failure window.
A successful check releases only its own reservation, not other failures; unsuccessful
checks retain theirs. The pair budget is 5 and IP budget 20 per fixed 15-minute
window. Reaching a budget delays subsequent attempts by 1 second, doubling on each
additional attempt after the cooldown, capped at 300 seconds. The current reserved
attempt may finish; blocked requests return 429 with Retry-After and do not extend
the block. Counters expire after the fixed window. This bounds rotating-token and
concurrent guessing across cold starts, instances and endpoint paths; there is no
process-memory counter. Every valid request checks lifetime and revocation again,
including the handler check after middleware. Successful requests make two store
calls per guard (reserve/release); this is an explicit availability/latency tradeoff.

Netlify uses the platform client IP. Next.js must be behind a gateway that strips
forged X-Forwarded-For before enabling API_TRUST_CLIENT_IP_HEADER; otherwise no
header is trusted and callers share a conservative unattributed-source bucket.
Do not trust client-provided IPs merely to avoid throttling. Per-source limits do
not prevent a distributed botnet or a malicious holder of a valid key; apply edge
rate limits and monitor the audit stream as well. Bearer credentials remain
replayable while active if stolen; HTTPS, short expiry and per-key revocation reduce
exposure, but this change does not implement per-request nonce/proof-of-possession.
Client policy revocations currently propagate through deployment configuration;
a centralized live credential registry is a future migration, not claimed here.

Tests: run the normal Jest/API suites and TypeScript checks. `pnpm test:auth-redis`
requires local redis-server and redis-cli; it starts an isolated temporary Unix
socket with no TCP port/persistence, runs the actual Lua against Redis, and verifies
cross-instance state, rotation-resistant budgets, concurrency, cooldown and shared
hello/jobs rejection. `node --test scripts/create-api-client.test.mjs` checks random
key generation and stored hashes. Deno tests use an isolated test REST adapter;
they do not contact a real external store. Before production acceptance, configure
the shared writable Redis service, migrate client records/integrations, verify
401/429/Retry-After and expired/revoked keys from both deployments, and verify
503 during a staging-only store outage. Never disable the guard to restore access.
