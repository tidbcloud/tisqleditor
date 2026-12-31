All Next.js and Netlify `/api/*` endpoints require `Authorization: Bearer <token>`, including schema, mock jobs/chat/refinement, and Netlify hello. Configure `API_TOKEN` for Next.js and `TIDBCLOUD_API_TOKEN` for Netlify. If the new variable is absent, the legacy `STATEMENT_API_TOKEN` is accepted for compatibility; an explicitly empty new variable disables access. Missing or invalid credentials return HTTP 401 before handler work. Keep tokens server-side. The shared guard now rejects non-HTTPS requests with HTTP 403 before reading Authorization. Browser playground calls currently do not supply credentials: setting the server token alone does not enable the UI. An authenticated integration must supply the Authorization header; never embed the server token in public frontend environment variables or bundles.

Both deployments enforce the shared guard in central `/api/*` middleware and again in every handler. Schema, jobs, and hello accept GET only; chat2data and refinement accept POST only. Authenticated requests using other methods return 405 with an Allow header. Next.js also enforces exported method dispatch. Responses crossing middleware have `Cache-Control: no-store` so authenticated data is not publicly cached. The AI and job endpoints remain local mocks and do not use Chat2Query credentials.

The Run action and `/api/statement` endpoint have been removed from both playgrounds. There is no API for executing user-supplied SQL. Use a database account with read-only access to intended playground schema metadata; schema lookup values remain bound parameters.

Set `STATEMENT_ALLOWED_DATABASES=game,demo` for Next.js and `TIDBCLOUD_STATEMENT_ALLOWED_DATABASES=game,demo` for Netlify (replace these examples with your actual playground database names). This comma-separated allowlist is mandatory when the connection URL has no database path, such as `mysql://name:<PASSWORD>@gateway01.us-east-1.prod.aws.tidbcloud.com/`. Next.js reads `DATABASE_URL`; Netlify reads `TIDBCLOUD_DATABASE_URL`. Neither URL needs a database suffix when the allowlist is set. If no allowlist is supplied, only the database explicitly present in the URL is permitted; a URL without a database fails closed with HTTP 503. Database names are case-sensitive and restricted to 1–64 ASCII letters, digits, or underscores; system databases cannot be allowlisted. Configure these values server-side only. No live database permissions are changed by this code.

For local Next.js development, copy `packages/playground-nextjs/.env.example` to `.env.local` in the same directory and configure `DATABASE_URL`, `STATEMENT_ALLOWED_DATABASES`, and `API_TOKEN`; restart the dev server. Netlify-prefixed environment variables are not used by Next.js. `/api/schema` returns HTTP 503 for missing or invalid configuration and HTTP 502 for database access failures. It reads metadata only for allowlisted databases and does not execute `SHOW DATABASES`. Setting the server token alone does not authenticate browser requests.

Credential comparison is now asynchronous. Both apiGuard and statementAuthorized
use shared/safe-equal.ts: Web Crypto SHA-256 produces fixed-size digests, a native
subtle.timingSafeEqual extension is used when present, otherwise all 32 digest
bytes are compared without an early return. This is one implementation for both
Next.js Edge and Deno, with no Node-only runtime imports. Every middleware and
handler must await apiGuard before dispatch, parsing, database or other work.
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

Generate a fresh high-entropy token outside the repository using your secret manager.
Replace API_TOKEN (Next.js) or TIDBCLOUD_API_TOKEN (Netlify) in the deployment secret
settings; update every authenticated integration through its secret store and
redeploy/restart all instances. Remove the legacy STATEMENT_API_TOKEN as part of
rotation so deleting the new variable cannot reactivate an old credential. To
revoke immediately, explicitly set the primary variable to an empty value (do not
just delete it), redeploy/restart all instances, then verify access is denied.
For rotation verify the old token returns 401 and the replacement succeeds over
HTTPS on every endpoint/deployment. Do not paste tokens in issues, logs, browser
env variables or commands saved in shell history. Review access logs for suspected
exposure and follow the operator's incident procedure. No live tokens were rotated
by this repository change.
