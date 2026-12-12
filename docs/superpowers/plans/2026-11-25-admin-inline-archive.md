# Admin Inline Archive Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let admins archive exactly one request from the normal Requests list.

**Architecture:** The Requests page supplies an admin capability to the shared table and mobile view. A single confirmation dialog calls `archiveRequest`; the filtered-list owner removes the confirmed row and refreshes using the active filters.

**Tech Stack:** Next.js, React, TanStack Table, Radix AlertDialog, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-25-admin-inline-archive-design.md`

## Global Constraints

- Reuse the existing single-request server action, database-backed admin authorization, and audit trail.
- No schema change, production migration, changes to bulk or permanent deletion, or new action on My Actions.
- Localize new copy in English and Thai. Support keyboard and touch without opening request details when activating Archive.

## Review Focus

- Next.js server-action revalidation must not replace active filtered results with default server rows.
- Keyboard activation must not bubble into the desktop row's detail handler; the mobile Archive trigger must not be nested inside the card button.
- Cancel or failed confirmation must not change the list; a pending submission must not allow a duplicate archive.
- If a filtered fetch was started before archive success, it must not reinsert the archived row when it resolves.

---

### Task 1: Wire and verify the inline Archive action

**Files:**
- Create `src/components/requests/archive-request-dialog.tsx` and `tests/e2e/admin-inline-archive.spec.ts`.
- Modify `src/app/(dashboard)/requests/page.tsx`, `src/components/requests/requests-list-client.tsx`, `src/components/requests/requests-list-with-filters.tsx`, `src/components/requests/request-table.tsx`, and `src/lib/i18n/catalogs/requests.ts`.

**Interfaces:** `ArchiveRequestDialog({ request, onOpenChange, onArchived })` consumes `request: { id: string; title: string } | null`, `onOpenChange: (open: boolean) => void`, and `onArchived: (requestId: string) => void`. `RequestTable` accepts optional `canArchive?: boolean` and `onArchived?: (requestId: string) => void`; leave both omitted at My Actions. Use `archiveRequest(requestId: string)` as-is.

- [ ] Add Playwright coverage using an isolated local fixture with an admin, a regular viewer, and two visible requests with a common search term. Assert the regular viewer has no row action; the admin can open the target confirmation by keyboard without opening request details; the dialog contains the target title; cancel keeps it visible. At mobile width, confirm the same target and assert it disappears while the other stays and the search term remains; find the archived target in Retention and unarchive it. Exercise an unsuccessful action with an already-archived target in a second admin session and verify no local success. Gate this fixture-dependent spec on explicit local fixture configuration; do not use production.
- [ ] Run `npm run test:e2e -- tests/e2e/admin-inline-archive.spec.ts` against the isolated fixture. Expected red: fixture loads and the target's Archive control is missing.
- [ ] Thread `canArchive` from the Requests page using `requireAdmin()`. Show a visible, neutral Archive button in the rightmost admin-only Actions column on desktop and a visible Archive button in a separate mobile card footer (a sibling to the existing card button). Both open the same controlled dialog. Do not use a three-dot menu or hover-only controls. Stop row click propagation from the action and ignore row keyboard events from descendants. Use title-specific accessible labels and localized confirmation, pending, and outcome copy. Disable re-submission while pending; failed archival leaves the list unchanged.
- [ ] In the filtered-list owner, implement `handleArchived(requestId: string): void`: remove only the confirmed ID, invalidate in-flight list responses, and refetch the current filters without calling `router.refresh()` yourself. Do not let a new default `initialRequests` prop replace filtered client results after a server-action revalidation; refresh with the active filters instead.
- [ ] Re-run the focused Playwright spec on the isolated fixture. Expected: all archive scenarios pass. Run `npm run check`, `graphify update .`, and `git diff --check`. Expected: zero failures.
- [ ] Commit only the planned change and tests on the chosen workspace branch.
