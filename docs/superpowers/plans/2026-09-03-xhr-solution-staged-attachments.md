# XHR Solution/Resubmit Staged Attachments

**Goal:** Extend the merged request-flow staging design to solution and resubmit flows: real `xhr.upload.onprogress` byte progress, stage-before-submit drafts, and unchanged transactional adoption — while leaving the request flow untouched.

**Why:** Solution/resubmit still upload drafts at submit time through `uploadSolutionDraftAttachmentAction` (fetch server action), so users see no byte-level progress and uploads compete with the submit action. The reviewed request staging protocol (`/api/attachments/stage` token/CAS state machine, cancelled tombstones, per-ID cleanup dedupe) already solves this; solution drafts just need a scope dimension.

## Global constraints

- Request flow (`useStagedRequestAttachments`, `createRequest` staged IDs) remains byte-for-byte unchanged.
- Real percentages only from `xhr.upload.onprogress` loaded/total; no fabricated 100%.
- Solution drafts are owner-scoped rows with `requestId:<target>`, `solutionId:null`, identified by a new server-controlled `solution-drafts/ready/` path prefix (never a request-draft prefix).
- Draft ownership predicates always include `uploadedById` + exact scope ownership; adoption uses exact-count conditional `updateMany` inside the existing submit transactions.
- Notifications stay after transaction success (already true; do not move).
- Existing solution/resubmit E2E strings stay unless new progress/cleanup labels are required.
- `deletedFileIds` resubmit behavior (post-commit deletion of adopted rows) is unchanged.
- Use Portly for tests/build/server. Reviewer approval before every commit. One fix wave maximum per review gate.

### Task 1: Solution-scope staging protocol

**Files:**
- Modify `src/app/api/attachments/stage/route.ts`
- Modify `src/lib/attachments/storage.ts` (solution-draft path helpers: reserved/uploading/ready/cancelled, mirroring request helpers)
- Tests `tests/regression/staged-attachment-route.test.ts`, `staged-attachment-storage.test.ts`

**Contract:**
- Add `scope: 'request' | 'solution'` (and `requestId` required when `scope:'solution'`) to PUT/POST/DELETE.
- Solution PUT reserves owner-scoped row `requestId:<target>`, `solutionId:null`, token encoded in a `solution-drafts/reserved/<token>/<attachmentId>/<name>` path. Create-first idempotent; `alreadyReady` on matching ready row; cancelled tombstones scoped by `requestId`+owner so they cannot be resurrected and cannot block unrelated request drafts.
- Solution POST follows the identical stable-token CAS/finalize/compensation protocol; lost-finalize compensation unlinks only exact terminal-cancelled solution lineage; adopted (`solutionId` set) rows are untouchable.
- Solution DELETE CASes to `solution-drafts/cancelled/...`, unlinks, retains row on failure for retry; per-ID dedupe semantics identical.
- Cross-scope safety tests: request-scope calls cannot see/touch solution rows and vice versa; wrong-owner/wrong-request 403/404; adopted rows 409.

### Task 2: Server adoption + legacy action removal

**Files:**
- Modify `src/server-actions/solutions.ts` (`submitSolution`, `resubmitSolution`)
- Modify `src/server-actions/files.ts` (remove legacy draft upload/cleanup actions if their only callers were the old hook path — verify callers first)
- Update `tests/regression/solution-upload-actions.test.ts`, add solution staged-adoption tests

**Contract:**
- `submitSolution`/`resubmitSolution` verify selected IDs are owner-scoped solution drafts with exact `solution-drafts/ready/` paths and existing physical files, then adopt via conditional exact-count `updateMany` inside their existing transactions (pattern already present — tighten to path prefix).
- No submit-time upload loop remains on the XHR path; `fileIds`/`newFileIds` refer only to ready solution drafts.
- Remove `uploadSolutionDraftAttachmentAction` and batch `cleanupSolutionDraftAttachments` only after confirming no remaining callers; otherwise keep and mark legacy-only.

### Task 3: XHR solution-draft hook

**Files:**
- Create `src/hooks/use-staged-solution-attachments.ts` (or generalize the reviewed controller with a scope parameter while keeping the request hook's public API stable)
- Tests `tests/regression/use-staged-solution-attachments.test.ts`

**Contract:**
- Mirror the reviewed request hook lifecycle: stable client `attachmentId` UUID, PUT reserve → XHR POST `{file, attachmentId, uploadToken}` with scope+requestId, true onprogress, retry same token, remove/reset per-ID deduped DELETE, cleanup failures block and stay retryable, `clear()` after commit without DELETE, unmount best-effort, max `MAX_ATTACHMENTS_PER_FORM`.
- `readyAttachmentIds` feeds `fileIds`/`newFileIds`.

### Task 4: UI wiring — SolutionForm + SubmitterModal modes

**Files:**
- Modify `src/components/solutions/solution-form.tsx`
- Modify `src/components/requests/submitter-modal.tsx` (solution/resubmit modes only)
- Update `tests/regression/solution-upload-actions.test.ts`, `request-upload-progress-wiring.test.ts`, `discard-draft.test.ts`

**Contract:**
- Solution/resubmit attachment pickers stage eagerly with real progress and per-file states, mirroring request mode UI labels.
- Submit blocks while reserve/upload/cleanup active or any item errored/not ready; submit passes ready IDs; no `ensureUploaded` submit-time upload on these surfaces.
- Preserve all merged race guards: commit/close fencing, guarded add callbacks, existing-file remove lock, canonical draft baseline restore on discard, currency dirty check.
- Cancel/discard cleanup uses the scoped DELETE; failure keeps form/drafts open for retry.

### Task 5: Verification + final review

- Portly `npm run check`; focused suites per task.
- Browser via Portly + agent-browser on an isolated worktree server: real XHR progress, forced failure (no solution created), retry, remove/cancel cleanup, atomic submit with exact attachment counts, resubmit new+deleted files, notification timing unchanged.
- Final whole-branch reviewer (one fix wave maximum), merge via PR, then `graphify update .` on main.
