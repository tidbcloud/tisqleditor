# Release workflow and administrator setup

The release workflow separates three fresh GitHub-hosted runners:

1. **build** has only `contents: read`, no npm secret, and checkout does not persist
   git credentials. It installs with `--frozen-lockfile --ignore-scripts`, builds
   and tests, and packs the 13 approved public packages. Pending Changesets defer
   packaging/publication until the version PR is merged.
2. **version** runs only when Changesets are pending. It installs the locked CLI
   without lifecycle scripts and uses the SHA-pinned Changesets action to create
   the version PR through the GitHub API. Its write permissions are limited to
   contents and pull requests; it never receives an npm credential and never
   publishes. Main branch protections must still apply to this bot's PRs.
3. **publish** uses environment `npm-publish`, downloads this run's commit-named
   artifact, verifies the complete inventory and every archive, then publishes
   prebuilt tarballs with npm lifecycle scripts disabled. There is no pnpm, CLI
   dependency installation, workspace build, restored build cache, node_modules,
   or executable code from the artifact in this job. The npm token exists in one
   step only. A later step uses the GitHub token to create tags/releases for newly
   published versions, and uploads a publication report for incident recovery.

Changesets' normal publish command requires an installed workspace CLI. Copying
its dependency tree from the build runner would copy executable dependency code
back into the privileged environment, undoing the isolation. Consequently the
workflow retains Changesets only for version PRs and uses the repository's small
Node-builtins-only tarball publisher for the privileged operation. This is an
intentional equivalent publication path, not a call to `pnpm release`.

Every action reference in release.yaml is pinned to a verified full commit SHA.
The package manager remains pinned by packageManager in package.json. No native
install scripts are currently allowlisted (`pnpm.onlyBuiltDependencies: []`).
`--ignore-scripts` disables all install scripts; adding an allowlist entry does
not override that flag. If a future dependency needs a native build, review an
explicit rebuild command in the unprivileged build job. Never enable blanket
lifecycle scripts or run rebuilds in publish.

## Required administrator actions before enabling publication

Source files cannot create required reviewers, rotate npm credentials, or prove
that main is protected. Referencing an environment in YAML alone is not approval
protection: GitHub may create an unprotected environment if it is absent. The
workflow additionally refuses publication until an administrator sets an enable
variable after completing the following steps.

- Create environment **npm-publish**, configure real required reviewers, enable
  prevention of self-review, disable administrator bypass where supported, and
  restrict deployment to the protected main branch. Do not use placeholder
  reviewers or treat an environment name alone as an approval gate.
- Create a new granular npm token limited to the exact 13 public names enforced
  by `packageNames` in scripts/release-packages.mjs. The inventory includes both
  `@tidbcloud/tisqleditor*` and `@tidbcloud/codemirror-extension-*`: a grant for only
  the former will not publish the extensions. Choose the shortest operationally
  practical expiry, limit access to intended packages, and follow the registry's
  CI/2FA policy. Do not grant organization administration, deletion, or unrelated
  package publication rights. Record its owner and rotation deadline.
- Store it **only** as environment secret **NPM_PUBLISH_TOKEN**. The workflow
  deliberately never reads the former `NPM_REG_PUBLISH_TOKEN`; revoke that old npm
  credential and remove the old repository secret. Do not create a repository or
  organization fallback with the new name. Secret values must not appear in code,
  issue text, CLI arguments, screenshots or logs.
- Configure main branch protection/rulesets: require PR review and CI, restrict
  force-push/deletion and direct pushes, apply protections to automation/admins
  where supported, and require trusted review of workflows, release scripts,
  package manifests, lockfiles and Changesets configuration. Assign actual owners
  in repository settings/CODEOWNERS; this change does not invent a team identity.
- Only after checking those settings, set the **environment-scoped** variable
  **NPM_PUBLISH_ENABLED=true**. Leave it unset until configuration is complete;
  do not create a repository-level fallback variable. Approvers should inspect
  the source commit, successful build/test jobs and the package artifact before
  approving the publish environment deployment.

The current session's credential-free request to GitHub's main protection API
returned 401 (authentication required). No authenticated settings API was
available for protection/environment/secret administration. None of these
administrator actions or npm token rotations has been performed by this commit.

## Artifact and npm execution boundary

Only tarballs and a data-only inventory cross the build/publish boundary. The
inventory binds package names, stable semver versions, filenames, SHA-256 digests
and source commit. It must include exactly the approved package inventory with
no duplicates. Verification rejects traversal paths, duplicate package manifests,
missing JavaScript distributions, unresolved workspace dependencies, private or
unapproved packages, publish lifecycle hooks and publishConfig overrides. Normal
workspace protocols are rewritten by pnpm pack before the artifact is uploaded.

The publisher invokes npm via the setup-node executable's absolute toolchain
path. It runs from a fresh temporary directory outside the checkout/artifact,
with an explicit private npm config, isolated cache and no project/global npmrc.
Its config contains an environment-variable reference rather than the token
value; it is deleted afterward. It uses `npm publish <verified.tgz>
--ignore-scripts --access=public --registry=https://registry.npmjs.org/`, never
`npm run`, npx, a workspace executable, or JavaScript from the tarball. Registry
lookup failures fail closed; already-published exact versions are skipped.

These checks prevent accidental artifact substitution and keep package code away
from publication credentials. They do not prove a compromised build produced
benign package code: an attacker controlling that build could also change its
inventory. Review, dependency integrity, isolated runners and environment approval
remain necessary. The workflow does not claim reproducible-build attestation.

Publication is not transactional across npm and GitHub. If a later package or
release-tag operation fails, inspect the uploaded publication report and npm
versions before recovery. Published versions cannot be overwritten by retrying.
A rerun skips existing versions; if tags/releases failed after a successful npm
publish, use the preserved report and verified original commit to repair those
GitHub releases rather than moving an existing tag or inventing a new artifact.
An absent/failed report must be reconciled against the registry and job log first.

## Trusted publishing / provenance assessment

[npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) is the
preferred migration path to eliminate a reusable npm token, but it requires
per-package npm configuration binding this repository, release.yaml and the
npm-publish environment to the trusted workflow. Current npm documentation
requires npm CLI 11.5.1+ and Node 22.14.0+; verify the setup-node toolchain actually
supplies both before migration. Do not install an npm upgrade or dependencies in
the privileged job merely to satisfy this prerequisite; provision the toolchain
through a reviewed setup-node configuration.

After an administrator provisions trusted publishers for every package, adapt the
publisher's token-required precondition/config, remove NODE_AUTH_TOKEN and the
npm secret, and grant `id-token: write` only to the publish job. Validate a staging
publication and automatic provenance with the permitted runner/package settings
before revoking the last static token. The current workflow intentionally grants
no OIDC permission and does not claim OIDC is configured. Adding `--provenance`
alone does not remove the need for authentication or establish a trusted-publisher
relationship.

## Local validation

- `node --test scripts/release-packages.test.mjs` checks job permissions, action
  pins, credential placement, unsafe metadata/tampering rejection, publish flags,
  isolated cwd/config, registry failures and source-bound GitHub releases. All
  network publication and GitHub writes are mocked.
- `node scripts/release-packages.mjs pack <empty-output-directory> <commit-sha>`
  packs existing built distributions without a token; `verify` inspects them
  without executing their contents. Build first for a real release. Local packing
  of existing dist files is not proof that a fresh GitHub-hosted build completed.
- The environment approval, secret scope/expiry, branch protections and a full
  hosted release still require administrator acceptance. This change does not
  publish a version or enable the environment variable.
