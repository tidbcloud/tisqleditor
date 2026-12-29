# Edge schema driver supply chain

`schema.ts` imports `@tidbcloud/serverless` through `import_map.json`. The map
resolves to the committed ESM artifact of **0.2.0**, matching the exact Next.js
dependency and the existing pnpm resolution. There is no esm.sh request during
schema bundling or execution. The artifact was extracted from the official npm
archive only after its SHA-512 matched the previously committed pnpm integrity.
Unmodified JavaScript, type declarations, package metadata, and Apache-2.0 license
are included. `vendor/serverless.manifest.json` records provenance and SHA-256
values; review those values alongside any future dependency update.

Netlify selects the standalone map with `[functions].deno_import_map` in the root
`netlify.toml`. A local Build Plugin validates artifact hashes before the build
command and again before function bundling. The GitHub workflow also verifies
version alignment, tests deliberate tampering, and checks/tests the schema graph
with a frozen Deno configuration and `--no-remote --no-npm`.

The explicit Deno v5 lockfile is empty because this graph is entirely local.
Deno lockfiles do **not** hash local modules: the manifest verification provides
that protection, and must not be removed in favor of the empty lockfile alone.
The offline Deno checks ensure future code cannot quietly introduce remote/npm
imports into the checked graph. The tests use the real vendored driver with a
fake fetch implementation; they need no database, credentials, or network access.

Run from the repository root with Deno 2.9.10 and Node >=20:

```sh
node scripts/check-edge-dependencies.mjs
node --test scripts/check-edge-dependencies.test.mjs
deno check --config netlify/deno.json --frozen --no-remote --no-npm netlify/edge-functions/schema.ts
deno test --config netlify/deno.json --frozen --no-remote --no-npm netlify/test/schema.test.ts
```

To update the driver, choose an exact version for Next.js, update pnpm's lockfile,
verify the official npm archive against its reviewed integrity, and replace the
vendor files, manifest, import-map target, and schema type directive together.
Do not regenerate expected hashes from unverified CDN responses. Run all checks
and review the driver diff before committing. Do not format vendored files.

## Deployment follow-up

Use a dedicated database account with read-only access limited to the allowlisted
application databases and the metadata the schema endpoint needs. Do not grant
write/admin privileges or reuse a production application owner account. Credentials
remain server-side; the driver must necessarily receive them to authenticate.

This repository change does not inspect or rotate live credentials, prove that
past CDN responses were unmodified, or establish the deployed site's egress policy.
Without authenticated Netlify access, project/base-directory settings, build logs,
and deployed artifacts have not been verified. Confirm the build log shows this
plugin running and the selected map, and inspect the deployed function bundle for
CDN references. Projects that bypass Netlify Build must invoke the integrity check
in their own packaging pipeline. Record the effective outbound network controls;
vendoring removes dependency downloads, not the driver's required database HTTPS
traffic. If historical compromise cannot be excluded, rotate the dedicated account
password, update `TIDBCLOUD_DATABASE_URL` in Netlify's Functions-scoped secrets,
redeploy, and verify that the old password no longer works. Never put the URL in
build output or issue comments.

References:

- https://docs.netlify.com/build/edge-functions/api/#import-maps
- https://docs.netlify.com/extend/develop-and-share/develop-build-plugins/
- https://docs.deno.com/runtime/packages/supply_chain/
