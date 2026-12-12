# Whole-App Thai / English Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every production-facing ImproveFlow screen available in readable Thai and in English, with an account-level preference and unchanged Status labels, emails, and exports.

**Architecture:** Resolve the locale on the server from the authenticated account or, only when signed out, a separate cookie. Share that locale with Next.js server components and a stable client provider; use typed domain dictionaries for presentation and separate localized display metadata for in-app notifications. Leave workflow, permissions, filter values, stored free text, and output generators independent of locale.

**Tech Stack:** Next.js 15 App Router, React 19, NextAuth 5, Prisma 6/PostgreSQL, TypeScript, date-fns 4, Radix, Node regression tests, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-23-th-en-language-setting-design.md`

## Global Constraints

- Locale codes are exactly `th` and `en`; default is English (`en`). No inferred browser language. Account preference wins when signed in; the anonymous cookie cannot update an account.
- Selector label is `ภาษา / Language`; choices are `ไทย` and `English`. Preserve path, query, filters and open draft state while switching. On failure retain the current language and offer retry.
- **ชื่อ Status ไม่แปลและไม่แก้** — including existing per-surface variants, badges, table/card/timeline labels, charts and filter options. `Status` as a heading may become `สถานะ`.
- Short, natural Thai. Preserve terms like Request, Solution and Final (`สร้าง Request`, `ส่ง Request`, `รอคุณอนุมัติ`, `ส่ง Solution`, `ส่งให้อนุมัติรอบ Final`). Never translate user-provided or organization-configured text.
- Do not change rights, approvals, route URLs, audit payloads/logs, outbound email, or downloadable export text/schema. No locale-driven timezone/calendar/currency changes; localize relative time in in-app notifications.
- No new translation service, locale-prefixed routes, middleware locale logic, or locale field in NextAuth client session updates. Use existing dependencies and request-scoped memoization only.
- Test-first per task and run `npm run check` after code changes; preserve the intent of existing tests when updating English literal or wiring assertions. Use only an isolated test environment; never run a production migration locally. Run `graphify update .` after code changes; do not stage unrelated graph churn.

## Review Focus

- An anonymous Thai cookie and a different account's English preference coexist in one browser — account wins until sign-out (Task 2).
- Switching on an existing requests URL does not reset query parameters or active filters; a locale prop update must not remount an open draft (Task 3).
- A translated chart or filter label does not alter the English Status or the data used to calculate/filter it (Task 4).
- Switching language after a failed preference write leaves content and selection in the prior language, including on retry or rapid selection (Task 2).
- New notification templates work for every producer, including transactional writes, while unrecognized/legacy rows, delivery behavior, and export consumers still work (Tasks 6–7).

## File structure and rollout

| Area | New files / modules | Existing source owners |
| --- | --- | --- |
| Locale foundation and auth | `src/lib/i18n/{locale,messages,server}.ts` and `src/lib/i18n/client.tsx`; `src/lib/i18n/catalogs/{common,account,requests,insights,admin,notifications}.ts` created by their owning tasks; `src/server-actions/language.ts`; `src/components/navigation/language-selector.tsx` | Prisma schema; root layout; public auth pages; shared `UserMenu`, desktop/mobile nav; profile and password/approval-chain pages |
| App sections | `tests/e2e/language-{settings,workflow,insights,admin,notifications}.spec.ts`; matching focused regression suites | Existing pages and component families listed in Tasks 3–6; no feature-directory restructuring |
| Notification presentation | `src/lib/notification-display.ts`; additive nullable fields in the notification model | All notification writers, `post-commit-notifications.ts`, notification bell and list; SMTP templates untouched |
| Verification | `tests/support/i18n/production-surfaces.ts`, `tests/regression/i18n-coverage.test.ts`, `docs/qa/th-en-coverage.md` | Existing regression and browser fixtures, export and SMTP test harnesses |

Tasks 1–2, 3–4, and 5–7 form three testable rollout groups. Task 1 infrastructure is reusable by all groups. Do not treat a group as a complete release while later screens are untranslated.

---

### Task 1: Typed locale and persistence

**Files:** Create `src/lib/i18n/locale.ts`, `src/lib/i18n/server.ts`, `src/lib/i18n/messages.ts`, `src/lib/i18n/catalogs/common.ts`, `src/server-actions/language.ts`, `tests/regression/i18n-locale.test.ts`, and `prisma/migrations/20261123090000_add_preferred_locale/migration.sql`. Modify `prisma/schema.prisma`.

**Interfaces:** `type Locale = 'en' | 'th'`; `parseLocale(value: unknown): Locale | null`; `resolveLocale(userId: string | undefined, accountValue: unknown, anonymousValue: unknown): Locale`; `getRequestLocale(): Promise<Locale>`; `type SaveLanguageResult = { ok: true; locale: Locale } | { ok: false; code: 'invalid_locale' | 'save_failed' }`; `persistLanguage(value: unknown, sessionUserId: string | undefined, ports: { writeAccount: (id: string, locale: Locale) => Promise<boolean>; writeAnonymous: (locale: Locale) => Promise<void> }): Promise<SaveLanguageResult>` in `locale.ts`; `saveLanguage(value: unknown): Promise<SaveLanguageResult>`; `createTranslator(locale: Locale): Translator`, where `Translator` is `(key: MessageKey, values?: Readonly<Record<string, string | number>>) => string`. `MessageKey` is derived from namespaced English dictionaries. Validate identical keys and interpolation tokens in both languages. Use no HTML interpolation.

- [ ] **RED:** `i18n-locale.test.ts` asserts `parseLocale('TH') === null`, `resolveLocale(undefined, undefined, 'th') === 'th'`, `resolveLocale('b', 'en', 'th') === 'en'`, and `resolveLocale('b', undefined, 'th') === 'en'`. Pin `createTranslator('th')('common.status') === 'สถานะ'` and interpolation without mutation of inserted text. Verify only session user ID is passed to the persistence port, invalid values perform no writes, and a signed-in write failure does not fall through to a cookie write.
- [ ] **Confirm RED:** `npx tsx --test tests/regression/i18n-locale.test.ts` fails because the locale/persistence seams do not exist yet.
- [ ] **Implement:** add `User.preferredLocale String @default("en")` on mapped `users` with a PostgreSQL check allowing only `en`/`th`. Cache `getRequestLocale` with React request-scoped `cache`; resolve session then read only `preferredLocale` for that user, or read cookie `improveflow_anonymous_locale` if signed out. Set anonymous cookie server-side, HTTP-only, SameSite=Lax, path `/`, secure when served over HTTPS. In `saveLanguage`, derive the ID from the session and pass it to `persistLanguage`. Require an active account for account writes and treat no matching account or a failed write as `save_failed`. Leave render refresh to Task 2. Keep auth callbacks, workflow, and unrelated DB model writes unchanged. Start `common` with the fixed selector copy and `common.status`.
- [ ] **Confirm GREEN:** generate the Prisma client without applying migrations; run the targeted regression and `npm run check`. On the disposable DB verify an existing user reads `en`, saving `th` succeeds, and an invalid persisted locale violates the new check.
- [ ] **Commit:** `feat: persist account and anonymous language preferences`.

### Task 2: Selector, server/client consistency and account UI

**Files:** Create `src/lib/i18n/client.tsx`, `src/lib/i18n/catalogs/account.ts`, `src/components/navigation/language-selector.tsx`, `tests/e2e/language-settings.spec.ts`; add localized `src/app/not-found.tsx` and `src/app/error.tsx` for app-owned fallbacks. Modify `src/app/layout.tsx`, `src/app/(auth)/sign-in/[[...sign-in]]/page.tsx`, `src/app/(auth)/sign-up/[[...sign-up]]/page.tsx`, `src/app/(dashboard)/{profile,change-password,approval-chain}/page.tsx`, `src/components/profile/{profile-form,approval-chain-view}.tsx`, `src/components/navigation/{navbar,user-menu}.tsx`, `src/components/mobile/mobile-nav.tsx`, `src/server-actions/{auth,users}.ts` where a safe stable error key is needed, and `tests/regression/profile-menu.test.ts` for any assertions tied to literal English JSX.

**Interfaces:** `LocaleProvider({ locale, children }: { locale: Locale; children: ReactNode })`, `useLocale(): Locale`, `useTranslations(): Translator`; server pages use `createTranslator(await getRequestLocale())`. `LanguageSelector({ placement }: { placement: 'menu' | 'public' })` consumes `saveLanguage`, renders two named mutually exclusive options and reports a failed save in the prior locale.

- [ ] **RED browser tests:** default `html[lang=en]`; signed-out Thai selection makes `html[lang=th]` and Sign In Thai after reload; signing in as an unchanged English account in that browser makes it English again. Set account to Thai, authenticate the same account in a new browser context, and assert first document `lang=th` and Thai page heading. Different account stays English, and sign-out restores the anonymous browser preference. Use keyboard and mobile viewport, assert one checked option. Intercept the locale Server Action request once to simulate a network failure; assert prior selection/text remain, error is announced, retry succeeds, and the menu cannot launch overlapping saves. After switching the public form, assert an email already typed into it remains present.
- [ ] **Confirm RED:** `npm run test:e2e -- tests/e2e/language-settings.spec.ts` against the isolated app fails on missing selector/translated UI, not fixture setup.
- [ ] **Implement:** set `html lang` from `getRequestLocale` and pass the exact same resolved value to the provider; keep provider and children mounted, without a locale key or hard reload. After `saveLanguage` succeeds, call the current App Router's `router.refresh()` to reconcile server props. Do not use a full navigation or set a second durable client copy of the locale. Place selector in the shared avatar menu and both public forms, using existing menu primitives and preserving focus/touch layout. Translate nav and account UI, including app-owned fallbacks, labels/aria, sign-in errors and password/profile feedback. Preserve default English and credential callbacks; mark intentionally English UI fragments where appropriate.
- [ ] **Confirm GREEN:** rerun the targeted browser suite and `npm run check`. Verify the server response has the correct language before hydration; changing locale should not show a flash of the other language on reload.
- [ ] **Commit:** `feat: add Thai and English language switchers`.

### Task 3: Requests, approvals and Engineering workflow

**Files:** Create `src/lib/i18n/catalogs/requests.ts`, `tests/e2e/language-workflow.spec.ts`, `tests/regression/i18n-workflow.test.ts`. Modify `src/app/(dashboard)/requests/{page,my-actions/page}.tsx`, `src/app/(dashboard)/engineering/page.tsx`, `src/components/{requests,engineering,approvals,solutions,loading}/**`, `src/components/mobile/request-card.tsx`, and workflow-reachable `src/components/{ui,rich-text}/**` copy (discard/upload dialogs, buttons, tooltips and editor labels). Where needed, add presentation-only error keys at call sites in `src/server-actions/{requests,approvals,solutions,files,engineering-sub-tasks}.ts`. Keep other callers' payloads compatible.

**Interfaces:** consume `useTranslations`, `createTranslator` and `getRequestLocale`. For expected server-action failures use optional `errorKey?: MessageKey` on existing compatible error results, or an existing stable error code mapped at its UI boundary. Preserve existing behavior for other consumers. Unknown failures use domain-specific generic UI copy, not `error.message`.

- [ ] **RED:** browser tests switch to `th` with an active Status filter and separately assert unchanged path/query for a requests URL; then open a `?requestId=…` deep link and assert it routes to the same record. Do not make a blocking modal permit clicks on the navbar. In an opt-in `test-harness` fixture, rerender the same provider subtree with `th` while a request draft is open and assert the draft input is unchanged (server-rendered prop reconciliation is not a remount). Do not expose a new production route for this case. Assert `สร้าง Request`, `ส่ง Solution`, `ส่งให้อนุมัติรอบ Final`; complete the seeded workflow with a requester, engineer and approver, including rejection/rework. Given a pending and completed record, capture English status labels in table/card, picker and timeline and assert byte-for-byte equality in Thai; assert user title and comments remain unchanged. Use matching statuses on both viewports. Add regression checks for the fixed glossary and expected action/validation error keys with generic fallback.
- [ ] **Confirm RED:** `npx tsx --test tests/regression/i18n-workflow.test.ts` and `npm run test:e2e -- tests/e2e/language-workflow.spec.ts` fail at missing messages or untranslated presentation.
- [ ] **Implement:** localize Request list/filters, mobile cards, `RequestModalRouter` loading and errors, and routed dialogs (initial, Solution and Final submit/review, read-only/closed, rejected and resubmit), including attachment/inline-image and subtask UI. Translate approval timeline sentences, but not badges or content derived from opaque data. Translate Engineering queues and dialogs for all existing permissions. Keep current filter/search defaults, row identifiers, deep-link and focus behavior; use stable values as React keys and for table headers that need IDs. Do not translate content passed to the completed-approval export builder's output generation; localize its visible UI controls.
- [ ] **Confirm GREEN:** run both targeted suites, existing `approval-display-snapshots.test.ts`, and `npm run check`. With the existing guarded fixture, also run `tests/e2e/clean-start-approval-flow.spec.ts` as the English workflow control.
- [ ] **Commit:** `feat: localize request and approval workflows`.

### Task 4: Dashboard, Workflow, Analytics and Budget

**Files:** Create `src/lib/i18n/catalogs/insights.ts`, `tests/e2e/language-insights.spec.ts`, `tests/regression/i18n-insights.test.ts`; modify `src/app/(dashboard)/{dashboard/page,dashboard/workflow/page,analytics/page,analytics/loading,budget-monitor/page}.tsx` and `src/components/{dashboard,analytics,budget,reports}/**` where they render these screens. Add error keys at UI boundaries for `src/server-actions/{analytics,dashboard,budget-control,reports}.ts` only where needed.

**Interfaces:** consume the shared translator. Use message keys in Recharts tick/legend/tooltip callbacks for system-owned metric labels; keep existing `dataKey`, series/filter identifiers, domain values and Status strings.

- [ ] **RED:** walk all four routes in both locales with fixtures yielding populated and empty/loading surfaces. Assert representative headings and one chart legend or tooltip translations, with matched data/series IDs, unchanged English Status labels, unchanged THB values, and stable selection/saved view when switching a Budget filter. Regression asserts translated metric keys exist and that a status-derived label bypasses translation.
- [ ] **Confirm RED:** `npx tsx --test tests/regression/i18n-insights.test.ts` and `npm run test:e2e -- tests/e2e/language-insights.spec.ts` fail until labels are connected.
- [ ] **Implement:** translate controls, labels, chart axes/tooltips/legends, error and loading copy; distinguish real Status from human-facing metric names. Preserve calculations, dates/timezone and currency, grouping/sort keys, budget mode persistence and generated outputs.
- [ ] **Confirm GREEN:** targeted browser/regression suites, `tests/e2e/engineering-resolution-trend-ui.spec.ts` on its designated harness, and `npm run check`.
- [ ] **Commit:** `feat: localize dashboard analytics and budget UI`.

### Task 5: Admin and organization

**Files:** Create `src/lib/i18n/catalogs/admin.ts`, `tests/e2e/language-admin.spec.ts`, `tests/regression/i18n-admin.test.ts`; modify `src/app/admin/**/page.tsx`, `src/components/{admin,organization}/**`, `src/components/mobile/admin-card.tsx`, and only needed error boundaries in `src/server-actions/{audit,users,organization,approval-routes,templates,sub-task-stages,storage-dashboard,retention,email-settings}.ts`. Leave output code under `src/app/api/audit/export/**`, `src/lib/{export,export-package,request-export}.ts` untouched.

**Interfaces:** consume the shared translator. Translate a recognized audit action by stable action identifier only at a visible audit summary; if a screen does not render a summary, do not add one. Never change audit payload/comments or export formatting.

- [ ] **RED:** navigate Admin landing and all products reachable from it, including Template create/edit with fixture ID; assert Thai headings and representative dialog/error copy. Exercise Organization approval-route editor, user management, and any potentially destructive confirmation without changing rights. Assert configured unit/template/stage names, audit details, and Status stay identical. Non-admin must still land outside `/admin`; compare the same guard in both locales. Regression pins translated action/footer labels and untranslated configured text.
- [ ] **Confirm RED:** `npx tsx --test tests/regression/i18n-admin.test.ts` and `npm run test:e2e -- tests/e2e/language-admin.spec.ts` fail on untranslated Admin screens.
- [ ] **Implement:** translate Admin home, Users, Organization/Approval Routes, all Template views, Sub-task Stages, Storage, Retention, Email Settings, Deleted Requests and Audit, including forms, dialogs, table and tree controls, and mobile variants. Keep configured names exact and avoid translating database/protocol/transport keys; an Email Settings button may translate but sent/test email content must not. Preserve all admin checks.
- [ ] **Confirm GREEN:** rerun targeted suites and `npm run check`; run existing guarded Organization browser coverage for tree/create/rename/deactivation where those surfaces changed.
- [ ] **Commit:** `feat: localize admin and organization screens`.

### Task 6: In-app notifications only

**Files:** Create `src/lib/notification-display.ts`, `src/lib/i18n/catalogs/notifications.ts`, `tests/regression/i18n-notifications.test.ts`, and `tests/e2e/language-notifications.spec.ts`; add `prisma/migrations/20261123100000_add_notification_display/migration.sql` and update `prisma/schema.prisma`. Modify `src/lib/post-commit-notifications.ts`, `src/server-actions/{notifications,requests,approvals,solutions}.ts`, and `src/components/notifications/{notification-bell,notification-list}.tsx`. Verify direct `approvals.ts` and transactional `solutions.ts` producer paths as well as helper and post-commit paths.

**Interfaces:** `type NotificationDisplay = { key: NotificationDisplayKey; values: Readonly<Record<string, string | number>> }`; `notificationDisplayFields(display: NotificationDisplay): { displayKey: NotificationDisplayKey; displayValues: Prisma.InputJsonObject }`; `renderNotificationDisplay(locale: Locale, row: { title: string; message: string; displayKey: string | null; displayValues: unknown }): { title: string; message: string }`. Validate the key and required values for each template before rendering. Add nullable `displayKey` (text) and `displayValues` (JSON) alongside existing title/message; forward metadata through post-commit payloads. Centralize producer creation or enforce a display payload at all production writers.

- [ ] **RED:** the same fixture notification renders Thai and English (with an unchanged title interpolation and rejection reason); null, unknown or incomplete metadata returns the legacy pair. For each producer branch, assert stored display keys match its specific event and payload (do not derive from generic `approval_needed` or parse English text). Test transactional rollback preserves existing no-row/no-mail behavior; simulate a notification that uses a direct write and one dispatched post-commit. Browser checks the same existing unread row across a language switch and verifies link and read-state behavior; legacy row stays readable.
- [ ] **Confirm RED:** `npx tsx --test tests/regression/i18n-notifications.test.ts` and `npm run test:e2e -- tests/e2e/language-notifications.spec.ts` fail on missing display metadata or untranslated list.
- [ ] **Implement:** populate typed template metadata for request assignment, phase-specific approval, rejection, completion and other current event variants at each existing producer without changing recipient selection or delivery timing. Render inside the bell/list with locale-aware relative time and safe text interpolation. Keep legacy `title` and `message` byte-for-byte, and pass only the existing values into SMTP builders; don't backfill old rows. Preserve the reading/update authorization and deep links.
- [ ] **Confirm GREEN:** regenerate Prisma client and run targeted tests plus `tests/regression/{post-commit-notifications,solution-transaction-notifications,email-notification-transport}.test.ts` and `npm run check`. Verify a pre-migration row reads via fallback in the disposable DB.
- [ ] **Commit:** `feat: translate in-app notifications without changing email`.

### Task 7: Whole-app coverage and compatibility gate

**Files:** Create `tests/support/i18n/production-surfaces.ts`, `tests/regression/i18n-coverage.test.ts`, and `docs/qa/th-en-coverage.md`; update the five localization browser specs from previous tasks to consume the route fixtures. Relevant existing output tests include `tests/regression/{request-export,export-package,export-builder-wiring,email-notification-transport}.test.ts`.

**Interfaces:** export `type ProductionSurface = { pattern: string; path: string; role: 'public' | 'requester' | 'engineer' | 'approver' | 'admin'; heading: { en: string; th: string } | 'redirect' }` and `productionSurfaces: readonly ProductionSurface[]`; use the route pattern for inventory and a concrete fixture path for browser navigation (including dynamic templates). Track nested dialog/loading/error coverage separately. Internal `test-harness/**` and `sequential-stages-preview` are exclusions.

- [ ] **RED:** route inventory test enumerates tracked `src/app/**/page.tsx` using filesystem paths and compares normalized route patterns against the matrix; `/` is an explicit redirect. Add key and interpolation parity assertions across all six domains, requiring no blank/missing Thai strings. Record and check intended English exceptions (Status, product terms, legacy text, user data). Compare same fixture in `en` and `th`: outbound capture subject/plain/HTML and parsed XLSX/CSV/PDF or audit ZIP data are equivalent; ignore volatile metadata only, not column order, values or fixed text.
- [ ] **Confirm RED:** `npx tsx --test tests/regression/i18n-coverage.test.ts` fails before adding the missing matrix or if a production path/key is removed; document each output assertion's negative control with a changed header or body fixture.
- [ ] **Implement gate:** fill the matrix with all real pages and role fixtures; exercise language changes, development-only error fixtures or browser-intercepted failures, 390px mobile/desktop layouts, keyboard navigation and `lang` in the first response. Use test-only fixtures, not extra production settings/pages; enable `E2E_UI_HARNESS=1` only on the disposable server for opt-in harness cases. Record any remaining English exceptions with reasons and fix uncovered app-owned copy before closing. Compare all outbound output families actually present using existing generators and captured mail; tests must consume the same DB inputs in both locales.
- [ ] **Confirm GREEN:** `npm run check`; `npm run test:e2e -- tests/e2e/language-settings.spec.ts tests/e2e/language-workflow.spec.ts tests/e2e/language-insights.spec.ts tests/e2e/language-admin.spec.ts tests/e2e/language-notifications.spec.ts` against the isolated fixture app; run the existing guarded approval and affected browser/export suites as documented in `docs/qa/th-en-coverage.md`. Verify no Status, auth logic, existing email templates, or export schema drift in the diff.
- [ ] **Commit:** `test: gate complete Thai and English app coverage`.

## Execution environment

Use an isolated worktree and a freshly seeded, explicitly disposable PostgreSQL database for schema/browser checks. Assign disjoint fixture accounts to the localization specs or reset their locale to `en` in cleanup so existing English browser suites are not order-dependent. Use `TEST_BASE_URL` only for that worktree's test server, never a production or shared deployment. Existing guarded clean-start browser flows require `http://localhost:3100` and a disposable `app_cleanstart_dev` target; honor their guards rather than loosening them. Do not run migrations, seeds or DB pushes until the target has been verified as disposable. Regenerate Prisma after each additive migration. If a required fixture or environment is unavailable, record which suite could not run and keep the corresponding acceptance item open.
