# Deployment Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the current VPS and offline deployment paths reliable and prove release readiness without touching production.

**Architecture:** Keep `scripts/deploy.sh` as the single coordinator. Fix its early privilege check and the SSH wrapper, make the legacy rehearsal and offline package track the current migration history, and exercise the actual package on a disposable CI runner.

**Tech Stack:** Bash 3.2-compatible operator scripts, Node.js 20 and `node:test`, Prisma, PostgreSQL 15, Docker Buildx, Compose v2, GitHub Actions.

**Spec:** [Deployment hardening design](../specs/2026-11-18-deployment-hardening-design.md).

## Global Constraints

- Keep the production Compose file, project `approval-app`, and normal service list `db migrate app`. Keep `npm run manage` option 2 as a delegate, not a second deployment workflow.
- Preserve Git fast-forward-only updates, verified backups before replacement, the database and uploads volumes, offline support, and migration-aware rollback. Never seed routine updates, skip migrations, or automatically restore/roll back a database.
- No app-schema, production Compose, or production configuration changes. No production migrations or SSH in testing; no production credentials or image publishing in CI.
- Measure the clean native `linux/amd64` build before changing the Dockerfile or build context. A timeout or missing run is not a pass.
- Run `npm run check` and `graphify update .` after code changes. The design and this plan stay uncommitted as requested; commits and pushes need separate authorization.

## Review Focus

1. Docker access without root is not enough: both deployment modes must fail before mutations, but help and cancel work (Task 1).
2. A package can extract successfully and still have no root-level deploy script; remote failure must leave `current` unchanged (Task 1).
3. A newer migration must run after the organization upgrade, never in the legacy database baseline or after an unresolved guard failure (Task 2).
4. A valid partial checksum file must not allow an unlisted or corrupted upgrade procedure into an offline deployment (Task 3).
5. `/api/health` can return 200 when PostgreSQL is unreachable; CI must verify `database: "connected"` and separately confirm migrations (Task 4).

---

### Task 1: Fail early on insufficient privileges and repair remote delegation

**Files:** `scripts/deploy.sh` (main preflight), `scripts/deploy-remote.sh` (SSH preflight and extracted package invocation), `tests/tools/deployment-flow.test.mjs`, and new fixture `tests/tools/fixtures/fake-id.sh`.

**Interfaces:** `require_deploy_root()` returns 0 for effective UID 0 and nonzero with remediation otherwise. Preserve `bash scripts/deploy.sh [--online|--offline <package-dir>]` and `bash scripts/deploy-remote.sh user@host [remote-path] [version]`. The remote wrapper invokes `bash scripts/deploy-offline.sh` from the extracted package root.

- [ ] **Add privilege tests.** Extend `fakeBin()` with fake `id -u`, returning 0 by default in fixtures and 1001 on request. Add `non-root deploy exits before host or repository commands`: for online and a valid offline fixture assert nonzero status, stderr matching `/must run as root/i`, no `Deployment succeeded`, and no Docker/Git/backup log or state file. Assert `--help` and menu cancellation still return 0 under UID 1001. Preserve the exact ordering assertions in the existing happy-path tests.
- [ ] **Add remote wrapper tests.** Stub package build, `ssh`, and `scp` in a temporary directory; no actual transport. Fixture tarball contains only `scripts/deploy-offline.sh` as the deploy entry. Assert it is called once (marker), `current` points to the new release only on exit 0, and a failing child leaves the old symlink target unchanged. For a non-root SSH UID, assert an actionable error, no package build/transfer, and no symlink change. Assert an unsupported path such as `/opt/Approval App` is rejected before SSH, rather than silently split.
- [ ] **Run the red tests.** `node --test tests/tools/deployment-flow.test.mjs`. Expect failure on the missing privilege gate and the wrong extracted script path, not a missing test dependency.
- [ ] **Implement the coordinator gate.** Run `require_deploy_root()` at `STAGE=preflight` after argument/menu handling and before `require_host_command` or other external preflight commands. Read effective UID with `id -u`. Use `Production deployment must run as root; use an authorized deployment account (see DEPLOY.md).` Keep `ensure_root_owned()` and its failures; never call `sudo` inside the script.
- [ ] **Implement the remote fix.** Read the remote effective UID via SSH before building or transferring. On non-root, exit with guidance to transfer the package separately and use an authorized account; do not enable root SSH or escalate. Accept absolute remote paths with ASCII letters, digits, `/`, `.`, `_`, and `-` (not `/` alone or `.`/`..` path components); document this in the usage text. Require Docker tags matching `^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$`. Validate both before interpolation or transport and pass the SSH destination after `--`. In the extracted directory call `bash scripts/deploy-offline.sh`; retain exit propagation and only change `current` after success.
- [ ] **Run the green checks.** `bash -n scripts/deploy.sh && bash -n scripts/deploy-remote.sh && npm run test:manage`. Expect 0 failures, including unchanged tests for backup ordering and migration failure. Review this task's diff before continuing.

### Task 2: Make the migration rehearsal follow the actual release

**Files:** `scripts/upgrade/verify-upgrade.sh` (legacy selection, scenarios A–C). Keep `tests/regression/organization-upgrade-migration.test.ts` as the exact historical migration-list assertion; do not edit migration SQL.

**Interfaces:** `PG_BIN=/usr/lib/postgresql/15/bin npm run upgrade:verify` runs the existing self-created, loopback-only throwaway cluster as a non-root user. Success is exit 0 with `VERIFY-UPGRADE: ALL CHECKS PASSED`.

- [ ] **Record the failing rehearsal.** With PostgreSQL 15 tools available, run the command above. Expect `expected 18 legacy migrations, found 19`. Do not substitute any existing database URL or modify the historical migration files.
- [ ] **Add SQL assertions to the existing scenarios.** Before the upgrade run on the legacy fixture, assert successful history count `18` and no `organization_units` table. After fresh bootstrap, legacy upgrade, and a successful guard retry, assert every expected migration is applied and `SELECT count(*) FROM organization_units WHERE "engineeringCanViewAllRequests" IS DISTINCT FROM false` returns `0`. Assert the blocked run did not apply the Engineering migration; keep the existing guard error, audit-trigger, data-mapping, idempotent-seed, schema diff, and integration assertions.
- [ ] **Fix migration selection and expectations.** Treat only directories with `migration.sql` and names sorting strictly before `20261019000000_organization_upgrade` under `LC_ALL=C` as legacy. Keep 18 as the fixed legacy count; require the upgrade file to exist. Build the final sorted names from all `prisma/migrations/*/migration.sql` files and compare A, B, and C-retry with sorted `_prisma_migrations.migration_name` where `finished_at IS NOT NULL AND rolled_back_at IS NULL`. Don't assert a final count of 19 or 20. Keep the `PG_BIN` override, isolated cluster lifecycle, and `SKIP_CI_SUITE` contract.
- [ ] **Run the green checks.** `PG_BIN=/usr/lib/postgresql/15/bin npm run upgrade:verify` as non-root and `npx --no-install tsx --test tests/regression/organization-upgrade-migration.test.ts`. Expect the verifier success marker, no skipped scenarios, and no test failures. If PostgreSQL 15 is unavailable locally, record the rehearsal as pending until Task 4 runs it; do not declare it verified.

### Task 3: Ship and document the legacy upgrade procedure

**Files:** `scripts/build-package.sh`, `scripts/deploy.sh` (`validate_offline_package()`), `scripts/setup.sh`, `tests/tools/deployment-flow.test.mjs`, `DEPLOY.md`, `DEPLOYMENT.md`, `docs/DEPLOY.md`, `docs/upgrade-runbook.md`, `README.md`. Existing SQL sources: `scripts/upgrade/precheck.sql` and `scripts/upgrade/postcheck.sql`.

**Interfaces:** New archives carry `docs/upgrade-runbook.md`, `scripts/upgrade/precheck.sql`, and `scripts/upgrade/postcheck.sql` at those paths, all listed in `SHA256SUMS`. Keep `build-package.sh <version>` and `build-package.sh --checksums-only <package-dir>`. Validate new archives with their own packaged coordinator, not one copied across releases.

- [ ] **Add package tests.** Extend the portable checksum fixture and `installOfflinePackage()` with the three new paths. Use a temporary fixture and a fake Buildx exporter (writes small files at the requested `dest=`) to call the real `build-package.sh` and unpack an archive. Assert all three paths exist, each has a manifest entry, and the actual manifest check exits 0. Add offline negative cases for a missing file, a missing manifest entry with the other hashes valid, and a changed SQL file. Assert nonzero exit before any inspect/tag/load/backup or service mutation.
- [ ] **Run the red tests.** `node --test tests/tools/deployment-flow.test.mjs`. Expect at least the missing package contents/entries test to fail against the current packager.
- [ ] **Package and require the artifacts.** Copy exactly those three files, without the rehearsal fixtures, preserving their layout. Keep `find images scripts tools` and add `docs/upgrade-runbook.md` to the checksum inputs; make checksum-generation errors fail the build. In offline preflight require both the files and entries for the three exact relative paths before running the existing `sha256sum -c` or `shasum -a 256 -c`. Keep the existing files, backup, checksum, and offline guarantees. Checksums detect corruption, not package provenance.
- [ ] **Update operator instructions.** Use the authorized-root prerequisite in direct commands and generated setup/package instructions. For `sudo` examples, require a trusted checkout/package and administrator PATH, Git access, and trust scoped to the exact checkout, not a global Git bypass. Keep the manager delegation description accurate. Link the legacy runbook from both production guides.
- [ ] **Update the legacy runbook.** Distinguish a pending organization upgrade on a legacy schema from an already-applied or failed migration; stop if the state is uncertain. Explain that Prisma applies all pending migrations in order. Use the packaged `scripts/backup.sh` and its verified database/uploads artifacts; label the verifier as a source-checkout rehearsal, not a packaged command. Require a maintenance freeze, read-only `precheck.sql` with no blocking requests, and hierarchy-history export before the upgrade. Cover postcheck and manager/assignment/route sign-off before reopening. No first-install seed for updates, generic `migrate resolve` retry, or app-only rollback after an incompatible schema upgrade.
- [ ] **Run the green checks.** `bash -n scripts/build-package.sh && bash -n scripts/deploy.sh && bash -n scripts/setup.sh && npm run test:manage`. Expect 0 failures. Read the assembled runbook from the fixture archive and verify its relative links and referenced runtime SQL/scripts resolve.

### Task 4: Add native amd64 release checks and disposable PostgreSQL verification

**Files:** Create `.github/workflows/deployment-release-check.yml` and `scripts/ci/verify-offline-package.sh`; add CI helper tests in `tests/tools/deployment-flow.test.mjs`.

**Interfaces:** Workflow `deployment-release-check` runs on `pull_request` and `workflow_dispatch` (select the intended release ref), with jobs `migration-rehearsal` and `offline-release`. `bash scripts/ci/verify-offline-package.sh <archive>` verifies the extracted release using only a hosted CI job. It returns nonzero on wrong platform, failed migration, bad package, or disconnected database.

- [ ] **Add CI helper tests.** Assert execution outside hosted Actions fails before any Docker or archive commands. Test `assert_connected_health()` by sourcing the helper in Bash and passing JSON on stdin: connected response `{"status":"ok","database":"connected"}` returns 0; `{"status":"ok","database":"error"}` and malformed JSON return nonzero. Use fake commands for the guard test.
- [ ] **Run the red tests.** `node --test tests/tools/deployment-flow.test.mjs`. Expect the new helper contract tests to fail against the missing helper.
- [ ] **Implement the CI guard and package verification.** `main(archive_path)` runs only on direct execution. Require `GITHUB_ACTIONS=true`, `RUNNER_ENVIRONMENT=github-hosted`, `uname -m` equal to `x86_64`, numeric run ID/attempt, and a writable `RUNNER_TEMP` before archive or Docker operations. Extract into a `mktemp` directory; check all three new manifest entries and `sha256sum -c SHA256SUMS`. Read `VERSION` as text and require `version=$GITHUB_SHA` (the `git_commit` field remains the abbreviated SHA). Load the three package images and check each is `linux/amd64`.
- [ ] **Implement the Compose smoke test in the helper.** Write synthetic `.env.production` only in that scratch package, with Compose host `db` and database `app_deploy_ci`; run the packaged environment gate. Use the packaged Compose file plus a CI-only override using `!reset` to remove fixed container names and host port bindings, with project `approval-release-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}`. Require no published ports or external volumes in the resolved model. Start only `db migrate app` with `--pull never`. Require migration exit 0, applied migration names matching the checkout, and `users` count 0 (no seed). Poll app-internal `/api/health` for up to 180 seconds; require HTTP success and the two exact fields checked by `assert_connected_health()` (Node JSON parse, no new runtime dependency). On exit, including failure, show scoped diagnostics and clean up only the scratch project, its volumes, and its temp directory.
- [ ] **Wire the two jobs.** Use GitHub-hosted `ubuntu-24.04`, read-only contents permission, checkout with `persist-credentials: false`, and job timeouts. `migration-rehearsal`: use `node:20-bookworm`, install Debian's `postgresql-15` and `python3` in that job container; `npm ci`, `npx --no-install prisma generate` with a dummy `DATABASE_URL`, then `npm run check`. Run `PG_BIN=/usr/lib/postgresql/15/bin bash scripts/upgrade/verify-upgrade.sh` as the unprivileged `postgres` user (`runuser -u postgres -- env PG_BIN=/usr/lib/postgresql/15/bin ...`, with read access to the checkout). `offline-release`: use Node.js 20, run `bash scripts/build-package.sh "$GITHUB_SHA"` on the native runner (both application targets and packaged PostgreSQL), then call the smoke helper on the one generated archive. Record build elapsed time and disk use. Use only synthetic credentials; no registry push, self-hosted runner, production credentials, or remote release operation.
- [ ] **Run the green checks.** `bash -n scripts/ci/verify-offline-package.sh && npm run check && graphify update .`. Expect exit 0. Once a PR or release ref is authorized, verify both CI jobs on that exact ref. Require the migration success marker and the real build, archive, migration, and connected health checks to pass. If blocked by build time or disk capacity, capture the logs and measure which phase failed before proposing build changes. A local native Next.js build is not a substitute.

## Release handoff

- [ ] Record the verified release commit and both CI results. Confirm the VPS update will pull that commit from `origin/main`, or use the offline archive whose `VERSION` identifies it. If the candidate changes, repeat the release checks. Confirm the runbook commands match the shipped paths. Do not ship on a red or unrun gate.
- [ ] Before any legacy production upgrade, rehearse on a protected copy in staging. Check migration history, verified backups, volume identity, and representative attachments; validate login and request routing after upgrade. Review old-app/current-schema compatibility and the backup restore procedure separately.
- [ ] Production execution is a separate operator decision. Neither this plan nor CI deploys or migrates production.
