All Next.js and Netlify `/api/*` endpoints require a client-specific `Authorization: Bearer <token>`. Configure the server-only JSON client array in `API_CLIENTS` (Next.js) or `TIDBCLOUD_API_CLIENTS` (Netlify). The former global `API_TOKEN`, `TIDBCLOUD_API_TOKEN`, and `STATEMENT_API_TOKEN` no longer grant access; there is no compatibility fallback. Missing, empty, malformed or ambiguous configuration denies all requests with HTTP 401. Invalid credentials return 401; authenticated callers missing an endpoint scope or database grant receive 403. The shared guard rejects non-HTTPS requests with 403 before reading Authorization. Browser playground calls currently do not supply credentials: configuring clients alone does not enable the UI. An authenticated integration must supply its own client token; never embed server credentials in public frontend environment variables or bundles.

## Clients, roles and resource scopes

Each client array entry must contain all five fields:

| Field       | Meaning                                                                                                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`        | Unique stable client identity, 1–64 ASCII letters, digits, underscores or hyphens. Identity comes from the matching credential, never from a request header.              |
| `token`     | Unique nonblank bearer secret with no surrounding whitespace; generate at least 32 random bytes in your secret manager. Use a different credential for every integration. |
| `role`      | One of the role names below; defines the maximum scope set that may be assigned.                                                                                          |
| `scopes`    | Nonempty explicit array containing only scopes permitted by the role. No implicit role grants or wildcard scopes.                                                         |
| `databases` | Nonempty explicit array of authorized database names. No wildcard, system databases, or case folding.                                                                     |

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
Duplicate identities or tokens, unknown roles/scopes, scope assignments outside the
role ceiling and invalid database lists invalidate the entire configuration.

Jobs currently return fixed public demo results, not persisted caller SQL or user
jobs. The scope checks above protect these fixed mock resources; they do not claim
a per-owner job store. Before adding real asynchronous jobs, persist each job's
client identity and database and enforce both on every job lookup, including poll
and cancel operations. Do not reuse the shared mock IDs for private user results.

Both deployments enforce the shared guard in central `/api/*` middleware and again in every handler. Schema, jobs, and hello accept GET only; chat2data and refinement accept POST only. Authenticated requests using other methods return 405 with an Allow header. Next.js also enforces exported method dispatch. Responses crossing middleware have `Cache-Control: no-store` so authenticated data is not publicly cached. The AI and job endpoints remain local mocks and do not use Chat2Query credentials.

The Run action and `/api/statement` endpoint have been removed from both playgrounds. The unused `validateStatement` and `statementAuthorized` helpers and their obsolete tests were also removed; SQL text is never executed by chat/refinement mocks. There is no API for executing user-supplied SQL. Use a database account with read-only access to intended playground schema metadata; schema lookup values remain bound parameters.

Set `STATEMENT_ALLOWED_DATABASES=game,demo` for Next.js and `TIDBCLOUD_STATEMENT_ALLOWED_DATABASES=game,demo` for Netlify (replace these examples with your actual playground database names). This comma-separated allowlist is mandatory when the connection URL has no database path, such as `mysql://name:<PASSWORD>@gateway01.us-east-1.prod.aws.tidbcloud.com/`. Next.js reads `DATABASE_URL`; Netlify reads `TIDBCLOUD_DATABASE_URL`. Neither URL needs a database suffix when the allowlist is set. If no allowlist is supplied, only the database explicitly present in the URL is permitted; a URL without a database fails closed with HTTP 503. Database names are case-sensitive and restricted to 1–64 ASCII letters, digits, or underscores; system databases cannot be allowlisted. Configure these values server-side only. No live database permissions are changed by this code.

For local Next.js development, copy `packages/playground-nextjs/.env.example` to `.env.local` in the same directory and configure `DATABASE_URL`, `STATEMENT_ALLOWED_DATABASES`, and `API_CLIENTS`; restart the dev server. Netlify-prefixed environment variables are not used by Next.js. `/api/schema` returns HTTP 503 for missing or invalid configuration and HTTP 502 for database access failures. It reads metadata only for allowlisted databases and does not execute `SHOW DATABASES`. Configuring clients alone does not authenticate browser requests.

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
update integrations and redeploy/restart all application instances. Remove the old
global secret variables; they are no longer consulted.

To rotate one client, replace only that entry's token and update its integration
through the secret store. To revoke a client, remove its entry and redeploy/restart
all instances. To revoke everyone, set the client array to `[]` (or unset it), then
redeploy/restart all instances. There is no fallback to a legacy credential.
Revocation takes effect when each running instance receives the updated config;
use the gateway to block a compromised client during rollout if immediate blocking
is required. Verify the removed credential receives 401 on every deployment, an
active allowed credential succeeds, and a credential without scope or database
access receives 403. No live deployment credentials are changed by repository edits.

Never paste tokens in issues, logs, frontend env variables or shell history. Do not
log the client configuration or Authorization header. Review access logs for suspected
exposure and follow the operator's incident procedure.
