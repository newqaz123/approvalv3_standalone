# Deployment hardening design

**Date:** 2026-11-18  
**Scope:** The existing VPS and offline production deployment paths.

## Goal

Make deployment reliable across releases without replacing the deployment system. The audit found an incorrect path in the SSH wrapper, a late and undocumented root-ownership requirement, and an upgrade verifier that misclassifies newer migrations as legacy. The local build passed, but the Linux amd64 Docker build timed out and has not been verified.

## Approaches

- **Selected: Repair the existing workflow and add CI verification.** Keep one coordinator and detect build, packaging, and migration regressions before release. This adds CI runtime but no production automation.
- **Alternative: Repair the same issues with a manual release checklist only.** Less CI work, but the checks can be missed on later releases.

## Changes

1. **Fail early and fix remote delegation.** Keep the root-owned deployment-state contract. Check privileges before any stash, rollback tag, backup, or service change; print how to use an authorized account and never escalate automatically. Help and cancellation still work without root. Make the SSH wrapper delegate to `scripts/deploy-offline.sh` inside the extracted package and fail clearly if the remote account cannot deploy. Keep the manager on the same coordinator.
2. **Rehearse the correct migration history.** In `scripts/upgrade/verify-upgrade.sh`, keep the 18 migrations before `20261019000000_organization_upgrade` as the legacy baseline; derive the expected final history from the migration files. Test fresh install, upgrade from legacy data, and the pending-approval guard and recovery on disposable PostgreSQL. Confirm the later Engineering visibility migration applies without changing its opt-in default.
3. **Carry the legacy upgrade procedure into offline releases.** Include the upgrade runbook and its pre/post-check SQL in the checksummed package. Make both deployment guides point to the legacy-only prechecks: freeze writes, finish or cancel blocking approvals, verify database and uploads backups, and export hierarchy history before upgrading. Document post-upgrade data and approval-routing checks. Do not run legacy SQL against already-upgraded installations.
4. **Add check-only GitHub Actions coverage.** Use a clean Linux amd64 runner for both Docker image targets and an actual offline package build and checksum check. Use an isolated Compose smoke test for migrations and `/api/health`, and a separate PostgreSQL 15 rehearsal with synthetic fixtures for the legacy and blocked cases. Run checks for pull requests and allow an on-demand run on the release ref. No production credentials, SSH, image publishing, or production deployment. Measure the clean build before changing the Dockerfile or build context to address the local timeout.

## Safety and release gate

Preserve Git fast-forward-only updates, verified backups before replacement, the database and uploads volumes, offline support, and migration-aware rollback. Never seed routine updates, skip migrations, or automatically restore/roll back a database. Do not change the app schema, deployment architecture, or production configuration as part of this work.

A release candidate is ready for staging when `npm run check`, the migration rehearsals, both native amd64 image builds, package verification, and the isolated health check pass for that release. Before a legacy production upgrade, separately rehearse on a protected backup copy in staging and use the upgrade runbook. A failed or unverified gate is not approval to deploy.
