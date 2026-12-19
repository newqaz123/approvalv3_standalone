import { pdfFilename } from '../../src/lib/pdf-filename'
import { expect, test, type Page } from '@playwright/test'
import { PrismaClient } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import JSZip from 'jszip'
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFObject, PDFRawStream } from 'pdf-lib'
import * as XLSX from 'xlsx'
import { productionSurface, productionSurfaces } from '../support/i18n/production-surfaces'

const BASE = 'http://localhost:32143'
const DB = 'postgresql://th_en_local@127.0.0.1:55473/app_cleanstart_dev'
const ADMIN = 'admin@example.com'
const ALICE = 'alice@example.com'
const PASSWORD = process.env.E2E_PASSWORD || 'changeme'
const id = randomUUID()
const template = productionSurface('/admin/templates/[id]')
const templateId = template.path.split('/').at(-1)!
const configuredName = `Admin fixture ${id} — ชื่อเดิม`
const reason = 'Legacy audit detail — เหตุผลเดิม {count}'
let prisma: PrismaClient
let preferences: { id: string; preferredLocale: string }[] = []
let rootId: string
let rootName: string
let adminId: string

test.setTimeout(180_000)
test.use({ navigationTimeout: 90_000, actionTimeout: 15_000 })
test.beforeAll(async () => {
  if (process.env.TEST_BASE_URL !== BASE || process.env.DATABASE_URL !== DB) {
    throw new Error(`Language admin tests require ${BASE} and the isolated PostgreSQL fixture target`)
  }
  prisma = new PrismaClient({ datasources: { db: { url: DB } } })
  preferences = await prisma.user.findMany({ where: { email: { in: [ALICE, ADMIN] } }, select: { id: true, preferredLocale: true } })
  await resetPreferences()
  const admin = await prisma.user.findUniqueOrThrow({ where: { email: ADMIN } })
  adminId = admin.id
  const root = await prisma.organization_units.findFirstOrThrow({ where: { parentId: null, isActive: true } })
  rootId = root.id
  rootName = root.name
  await prisma.$transaction([
    prisma.organization_units.create({ data: { id, name: configuredName, parentId: rootId } }),
    prisma.templates.create({ data: { id: templateId, name: configuredName, title: configuredName, description: 'Configured template details' } }),
    prisma.sub_task_stages.create({ data: { id, name: configuredName, sortOrder: 999, isDefault: false } }),
    prisma.requests.create({ data: { id, title: configuredName, description: 'Configured request details', status: 'FinalApproval', requesterId: admin.id, organizationUnitId: id, isDeleted: true, deletedAt: new Date(), deletedBy: admin.id, activities: { create: { userId: admin.id, action: 'deleted', comments: reason, createdAt: new Date('2026-03-25T12:00:00Z') } } } }),
  ])
})

async function resetPreferences() {
  await prisma?.user.updateMany({ where: { id: { in: preferences.map(user => user.id) } }, data: { preferredLocale: 'en' } })
}
test.afterEach(resetPreferences)
test.afterAll(async () => {
  if (!prisma) return
  try {
    await prisma.$transaction([
      prisma.requests.deleteMany({ where: { id } }),
      prisma.sub_task_stages.deleteMany({ where: { id } }),
      prisma.templates.deleteMany({ where: { id: templateId, name: configuredName } }),
      prisma.organization_units.deleteMany({ where: { id } }),
      ...preferences.map(user => prisma.user.update({ where: { id: user.id }, data: { preferredLocale: user.preferredLocale } })),
    ])
  } finally {
    await prisma.$disconnect()
  }
})

async function signIn(page: Page, email: string, target = '/admin') {
  await page.goto(`${productionSurface('/sign-in/[[...sign-in]]').path}?callbackUrl=${encodeURIComponent(target)}`)
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL(`${BASE}${email === ADMIN ? target : '/requests'}`, { timeout: 60_000 })
}

async function language(page: Page, locale: 'en' | 'th') {
  await page.getByRole('button', { name: /^(Open user menu|เปิดเมนูผู้ใช้)$/ }).click()
  await page.getByRole('menuitemradio', { name: locale === 'th' ? 'ไทย' : 'English', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', locale, { timeout: 45_000 })
  await page.keyboard.press('Escape')
}

const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true, level: 1 })

for (const { pattern, path, heading: { en: english, th: thai } } of productionSurfaces.filter(surface => surface.role === 'admin')) {
  test(`${english} renders both languages on the same route`, async ({ page }) => {
    await signIn(page, ADMIN, path)
    await expect(heading(page, english)).toBeVisible()
    if (path === '/admin/templates') await expect(page.getByRole('cell', { name: configuredName, exact: true }).first()).toBeVisible()
    if (path === '/admin/sub-task-stages') await expect(page.locator(`input[value="${configuredName}"]`)).toBeVisible()
    if (pattern === '/admin/templates/[id]') await expect(page.locator(`input[value="${configuredName}"]`).first()).toBeVisible()
    await language(page, 'th')
    await expect(heading(page, thai)).toBeVisible()
    await expect(page).toHaveURL(`${BASE}${path}`)
    if (path === '/admin/templates') await expect(page.getByRole('cell', { name: configuredName, exact: true }).first()).toBeVisible()
    if (path === '/admin/sub-task-stages') await expect(page.locator(`input[value="${configuredName}"]`)).toBeVisible()
    if (pattern === '/admin/templates/[id]') await expect(page.locator(`input[value="${configuredName}"]`).first()).toBeVisible()
    if (path === '/admin/audit') await expect(page.getByText('ส่งออกตาม Request', { exact: true })).toBeVisible()
  })
}

test('user form localizes its validation without granting rights', async ({ page }) => {
  await signIn(page, ADMIN, '/admin/users')
  await language(page, 'th')
  await page.getByRole('button', { name: 'เพิ่มผู้ใช้', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'สร้างผู้ใช้' })
  await dialog.getByRole('button', { name: 'สร้างผู้ใช้' }).click()
  await expect(dialog.getByText('ชื่อต้องมีอย่างน้อย 2 ตัวอักษร')).toBeVisible()
  await dialog.getByRole('button', { name: 'ยกเลิก' }).click()
  await expect(dialog).toHaveCount(0)
})

test('approval route editor retains its configured scope and does not publish', async ({ page }) => {
  await signIn(page, ADMIN, '/admin/organization?panel=chains')
  await page.getByTestId('chains-root-customize-REQUEST').click()
  const editor = page.getByTestId(`route-editor-${rootId}-REQUEST`)
  await expect(editor.getByRole('heading')).toContainText(`${rootName} — REQUEST`)
  const editorUrl = page.url()
  await language(page, 'th')
  await expect(editor.getByRole('heading')).toContainText(`${rootName} — REQUEST`)
  await expect(editor.getByTestId('route-editor-publish')).toHaveText('เผยแพร่')
  await expect(page).toHaveURL(editorUrl)
  await editor.getByTestId('route-editor-limit-select').click()
  await page.getByRole('option', { name: /^Manager / }).click()
  await expect(editor.getByTestId('route-editor-conflicts')).toContainText(/ขั้นที่ \d+ — Director \(EXCEEDS_LIMIT\)/)
  await expect(editor.getByTestId('route-editor-publish')).toBeDisabled()
})

test('deleted requests retain the exact status and audit detail; cancel leaves fixture untouched', async ({ page }) => {
  await signIn(page, ADMIN, '/admin/deleted-requests')
  await expect(page.getByText('Status: FinalApproval', { exact: true })).toBeVisible()
  await expect(page.getByText(`Reason: ${reason}`, { exact: true })).toBeVisible()
  await language(page, 'th')
  await expect(page.getByText('สถานะ: FinalApproval', { exact: true })).toBeVisible()
  await expect(page.getByText(`เหตุผล: ${reason}`, { exact: true })).toBeVisible()
  const deletedCount = await prisma.requests.count({ where: { isDeleted: true } })
  const deleteAll = `ลบทั้งหมด (${deletedCount})`
  await page.getByRole('button', { name: deleteAll, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'ลบ Request ที่ลบแล้วทั้งหมด' })
  await expect(dialog.getByRole('button', { name: deleteAll })).toBeDisabled()
  await expect(dialog.getByPlaceholder('PERMANENTLY DELETE')).toBeVisible()
  await dialog.getByRole('button', { name: 'ยกเลิก' }).click()
  await expect(dialog).toHaveCount(0)
  expect((await prisma.requests.findUniqueOrThrow({ where: { id } })).isDeleted).toBe(true)
})

test('a non-admin is redirected outside Admin in both locales', async ({ page }) => {
  await signIn(page, ALICE)
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await language(page, 'th')
  await page.goto('/admin/users')
  await expect(page).toHaveURL(`${BASE}/requests`)
  await expect(page.locator('html')).toHaveAttribute('lang', 'th')
})

test('Organization keyboard collapse, create, rename and deactivation work in the localized tree', async ({ page }) => {
  await signIn(page, ADMIN, '/admin/organization')
  const rootToggle = page.getByTestId(`unit-toggle-${rootId}`)
  const fixtureRow = page.getByTestId(`unit-row-${id}`)
  await expect(page.getByTestId(`unit-name-${id}`)).toHaveText(configuredName)
  await rootToggle.focus()
  await rootToggle.press('Enter')
  await expect(rootToggle).toHaveAttribute('aria-expanded', 'false')
  await expect(fixtureRow).toBeHidden()
  await rootToggle.press('Space')
  await expect(fixtureRow).toBeVisible()
  await language(page, 'th')
  await expect(rootToggle).toHaveAccessibleName(`ย่อ ${rootName}`)
  await expect(page.getByTestId(`unit-name-${id}`)).toHaveText(configuredName)

  const newName = `${configuredName} child`
  const renamed = `${newName} renamed`
  let createdId: string | undefined
  try {
    await page.getByTestId('create-unit-open').click()
    await expect(page.getByTestId('create-unit-dialog').getByText('ชื่อหน่วยงาน', { exact: true })).toBeVisible()
    await page.getByTestId('create-unit-name-input').fill(newName)
    await page.getByTestId('create-unit-parent-select').click()
    await page.getByRole('option', { name: rootName, exact: true }).click()
    await page.getByTestId('create-unit-save').click()
    await expect(page.getByTestId('create-unit-dialog')).toHaveCount(0)
    const created = await prisma.organization_units.findFirstOrThrow({ where: { name: newName, parentId: rootId } })
    createdId = created.id
    expect(created.isActive).toBe(true)

    const row = page.getByTestId(`unit-row-${created.id}`)
    const unitHeader = row.getByTestId(`unit-header-${created.id}`)
    const rename = unitHeader.getByTestId(`unit-rename-${created.id}`)
    const input = unitHeader.getByTestId('inline-name-edit-input')
    await expect(row).toBeVisible()
    async function openRename() {
      const overflow = unitHeader.getByTestId(`unit-overflow-${created.id}`)
      if (await overflow.isVisible()) {
        // The tree intentionally uses its compact menu on narrow cards, even at desktop width.
        await expect(overflow).toHaveAccessibleName('เปิดเมนูหน่วยงาน')
        await overflow.focus()
        await overflow.press('Enter')
        await page.getByRole('menuitem', { name: 'เปลี่ยนชื่อ' }).press('Enter')
      } else {
        await unitHeader.focus()
        await expect(rename).toHaveAccessibleName('เปลี่ยนชื่อ')
        await rename.focus()
        await rename.press('Enter')
      }
      await expect(input).toBeVisible()
    }
    await openRename()
    await input.fill(configuredName) // Existing sibling: the guarded action must reject it.
    await heading(page, 'องค์กรและการอนุมัติ').click()
    await expect(unitHeader.getByRole('alert')).toContainText('เปลี่ยนชื่อไม่ได้')
    await expect(input).toHaveValue(configuredName)
    const auditWhere = { requestId: null, comments: { contains: created.id } }
    expect(await prisma.request_activities.count({ where: { ...auditWhere, action: 'organization_unit_renamed' } })).toBe(0)
    await input.press('Escape')
    await expect(input).toHaveCount(0)
    await openRename()
    await input.fill(renamed)
    await input.press('Tab')
    await expect(input).toHaveCount(0)
    await expect(row.getByTestId(`unit-name-${created.id}`)).toHaveText(renamed)
    expect(await prisma.request_activities.count({ where: { ...auditWhere, action: 'organization_unit_renamed' } })).toBe(1)

    await unitHeader.press('Enter')
    await page.getByTestId('unit-deactivate').click()
    const confirmation = page.getByTestId('unit-deactivate-confirmation')
    await expect(confirmation).toContainText(renamed)
    await page.getByTestId('unit-deactivate-cancel').click()
    await expect(confirmation).toHaveCount(0)
    expect((await prisma.organization_units.findUniqueOrThrow({ where: { id: created.id } })).isActive).toBe(true)
    await page.getByTestId('unit-deactivate').click()
    await page.getByTestId('unit-deactivate-confirm').click()
    await expect(row).toHaveCount(0)
    const deactivated = await prisma.organization_units.findUniqueOrThrow({ where: { id: created.id } })
    expect(deactivated).toMatchObject({ name: renamed, parentId: rootId, isActive: false })
    const event = await prisma.request_activities.findFirstOrThrow({ where: { ...auditWhere, action: 'organization_unit_deactivated' } })
    expect(event.comments).toContain(renamed)
    expect(event.userId).toBe(adminId)
  } finally {
    const created = createdId ?? (await prisma.organization_units.findFirst({ where: { name: { in: [newName, renamed] } }, select: { id: true } }))?.id
    if (created) {
      await prisma.request_activities.deleteMany({ where: { requestId: null, comments: { contains: created }, action: { in: ['organization_unit_created', 'organization_unit_renamed', 'organization_unit_deactivated'] } } })
      await prisma.organization_units.deleteMany({ where: { id: created } })
    }
  }
})

test('a queued Organization rename survives collapsing its branch and writes each draft once', async ({ page }) => {
  await signIn(page, ADMIN, productionSurface('/admin/organization').path)
  await language(page, 'th')
  const header = page.getByTestId(`unit-header-${id}`)
  const rootToggle = page.getByTestId(`unit-toggle-${rootId}`)
  const first = `${configuredName} / First`
  const last = `${configuredName} / Last`
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  const writes: string[] = []
  await page.route('**/admin/organization**', async route => {
    const request = route.request()
    if (request.method() === 'POST' && request.headers()['next-action']) {
      for (const draft of [first, last]) {
        if (request.postData()?.includes(draft)) {
          writes.push(draft)
          if (draft === first) await held
          break
        }
      }
    }
    await route.continue()
  })
  const auditWhere = { requestId: null, action: 'organization_unit_renamed', comments: { contains: id } }
  try {
    await header.hover()
    const menu = header.getByTestId(`unit-overflow-${id}`)
    if (await menu.isVisible()) {
      await menu.click()
      await page.getByRole('menuitem', { name: 'เปลี่ยนชื่อ' }).click()
    } else {
      await header.getByTestId(`unit-rename-${id}`).click()
    }
    const input = header.getByTestId('inline-name-edit-input')
    await input.fill(first)
    await input.press('Enter')
    await expect.poll(() => writes).toEqual([first])
    await input.fill(last)
    await heading(page, productionSurface('/admin/organization').heading.th).click()
    await expect(input).toHaveValue(last)
    await rootToggle.click()
    await expect(rootToggle).toHaveAttribute('aria-expanded', 'false')
    await expect(header).toBeHidden()
    release()
    await expect.poll(() => writes).toEqual([first, last])
    await expect.poll(async () => (await prisma.organization_units.findUniqueOrThrow({ where: { id } })).name).toBe(last)
    await rootToggle.click()
    await expect(page.getByTestId(`unit-name-${id}`)).toHaveText(last)
    await expect(input).toHaveCount(0)
    expect(await prisma.request_activities.count({ where: auditWhere })).toBe(2)
  } finally {
    release()
    await page.unrouteAll({ behavior: 'wait' })
    await prisma.$transaction([
      prisma.request_activities.deleteMany({ where: auditWhere }),
      prisma.organization_units.update({ where: { id }, data: { name: configuredName } }),
    ])
  }
})

test('stage name draft survives a locale refresh; duplicate errors translate by key', async ({ page }) => {
  await signIn(page, ADMIN, '/admin/sub-task-stages')
  const draft = `${configuredName} unsaved`
  const stageInput = page.locator(`input[value="${configuredName}"]`)
  await stageInput.fill(draft)
  await language(page, 'th')
  await expect(page.getByRole('textbox', { name: `ชื่อของ ${configuredName}` })).toHaveValue(draft)
  await page.getByRole('textbox', { name: 'ชื่อขั้นตอนงานย่อยใหม่' }).fill(configuredName)
  await page.getByRole('button', { name: 'เพิ่มขั้นตอน', exact: true }).click()
  await expect(page.getByText('มีขั้นตอนชื่อนี้แล้ว', { exact: true })).toBeVisible()
  expect((await prisma.sub_task_stages.findUniqueOrThrow({ where: { id } })).name).toBe(configuredName)
})

test('per-request and date-range Audit CSV and JSON preserve ordered headers, data and legacy text', async ({ page }) => {
  await signIn(page, ADMIN, productionSurface('/admin/audit').path)
  const en = await exports()
  await language(page, 'th')
  await expect(page.getByText('ส่งออกตามช่วงวันที่', { exact: true })).toBeVisible()
  const th = await exports()
  expect(th).toEqual(en)
  for (const [csv, json] of th) {
    const changedBody = csv.body.replace('"timestamp"', '"เวลา"')
    expect(parseCsv(changedBody)).not.toEqual(csv.rows)
    expect({ ...json, data: [{ ...json.data[0], status: 'อนุมัติรอบสุดท้าย' }, ...json.data.slice(1)] }).not.toEqual(json)
  }

  function parseCsv(body: string) {
    const spreadsheet = XLSX.read(body, { type: 'string', raw: true })
    return XLSX.utils.sheet_to_json<string[]>(spreadsheet.Sheets[spreadsheet.SheetNames[0]], { header: 1, defval: '' })
  }

  async function exports() {
    const outputs = []
    for (const [path, query, filename] of [
      [`/api/audit/export/request/${id}`, '', `audit-trail-${id}`],
      ['/api/audit/export/date-range', 'startDate=2026-03-25&endDate=2026-03-25&', 'audit-trail-2026-03-25-to-2026-03-25'],
    ]) {
      const csv = await page.request.get(`${path}?${query}format=csv`)
      expect(csv.ok(), await csv.text()).toBe(true)
      expect(csv.headers()['content-disposition']).toBe(`attachment; filename="${filename}.csv"`)
      const body = await csv.text()
      const rows = parseCsv(body)
      expect(rows[0]).toEqual(['timestamp', 'timestampLocale', 'userId', 'userName', 'userEmail', 'action', 'requestId', 'requestTitle', 'fromStatus', 'toStatus', 'comments'])
      expect(rows.find(row => row[6] === id)?.slice(5)).toEqual(['deleted', id, configuredName, '', '', reason])
      const json = await page.request.get(`${path}?${query}format=json`)
      expect(json.ok(), await json.text()).toBe(true)
      expect(json.headers()['content-disposition']).toBe(`attachment; filename="${filename}.json"`)
      const data = await json.json() as { requestId: string; status: string }[]
      const snapshot = data.find(request => request.requestId === id)
      expect(snapshot).toMatchObject({ status: 'FinalApproval', requestTitle: configuredName, activities: [expect.objectContaining({ action: 'deleted', comments: reason })] })
      outputs.push([{ body, rows }, { data }] as const)
    }
    return outputs
  }
})

test('mobile user cards localize accessible actions, not status names', async ({ page }) => {
  await signIn(page, ADMIN, '/admin/users')
  await language(page, 'th')
  await page.setViewportSize({ width: 390, height: 844 })
  const admin = await prisma.user.findUniqueOrThrow({ where: { email: ADMIN }, select: { name: true } })
  const card = page.getByRole('heading', { name: admin.name, exact: true }).locator('../..')
  await expect(card.getByText('Active', { exact: true })).toBeVisible()
  await card.getByRole('button', { name: 'เปิดเมนู', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: 'ตั้งรหัสผ่านใหม่' })).toBeVisible()
  await page.keyboard.press('Escape')
})

test('approval chains keep Published unchanged while translating the version label', async ({ page }) => {
  const published = await prisma.approval_route_versions.findFirstOrThrow({
    where: { scopeUnitId: rootId, status: 'PUBLISHED' },
  })
  await signIn(page, ADMIN, '/admin/organization?panel=chains')
  const row = page.getByTestId(`chains-published-route-${published.id}`)
  await expect(row.getByText(`Published · version ${published.version}`, { exact: true })).toBeVisible()
  await language(page, 'th')
  await expect(row.getByText(`Published · เวอร์ชัน ${published.version}`, { exact: true })).toBeVisible()
})

test('position dialogs use their translated headings as accessible names', async ({ page }) => {
  const position = await prisma.positions.findFirstOrThrow({ where: { isActive: true } })
  const singleton = await prisma.positions.findFirstOrThrow({ where: { name: 'Director', isActive: true } })
  await signIn(page, ADMIN, '/admin/organization?panel=positions')
  const count = page.getByTestId(`position-assignment-count-${singleton.id}`)
  await expect(count).toHaveText('1 person holds this title')
  await language(page, 'th')
  await expect(count).toHaveText('1 คนอยู่ในตำแหน่งนี้')
  for (const [trigger, title] of [
    ['position-create-open', 'เพิ่มตำแหน่ง'],
    [`position-rank-edit-${position.id}`, 'แก้ไขระดับตำแหน่ง'],
  ]) {
    await page.getByTestId(trigger).click()
    const dialog = page.getByRole('dialog', { name: title, exact: true })
    await expect(dialog.getByRole('heading', { name: title, exact: true }).first()).toBeVisible()
    await dialog.getByRole('button', { name: 'ปิด', exact: true }).click()
    await expect(dialog).toHaveCount(0)
  }
})

test('an open route publish refusal follows the language without losing its draft', async ({ page }) => {
  const stepId = `${id}-route-step`
  const limitId = `${id}-route-limit`
  const versionId = `${id}-route-version`
  const maxRank = (await prisma.positions.aggregate({ _max: { rank: true } }))._max.rank ?? 0
  await prisma.$transaction([
    prisma.positions.createMany({ data: [
      { id: stepId, name: `${configuredName} step`, rank: maxRank + 2 },
      { id: limitId, name: `${configuredName} ceiling`, rank: maxRank + 3 },
    ] }),
    prisma.approval_route_versions.create({ data: {
      id: versionId, scopeUnitId: id, phase: 'REQUEST', version: 1, status: 'PUBLISHED',
      createdById: adminId, approvalLimitPositionId: limitId, publishedAt: new Date(),
      steps: { create: { positionId: stepId, stepOrder: 1 } },
    } }),
  ])
  try {
    const path = `/admin/organization?panel=chains&scope=${id}&phase=REQUEST`
    await signIn(page, ADMIN, path)
    const editor = page.getByTestId(`route-editor-${id}-REQUEST`)
    const publish = editor.getByTestId('route-editor-publish')
    await expect(publish).toBeEnabled()
    // The displayed draft still allows Publish; the live server sees a lowered ceiling.
    await prisma.positions.update({ where: { id: limitId }, data: { rank: maxRank + 1 } })
    await publish.click()
    const error = editor.getByRole('alert')
    await expect(error).toHaveText('Publication refused: 1 step(s) exceed the approval limit. Correct the flagged steps first.')
    await language(page, 'th')
    await expect(error.filter({ hasText: 'เผยแพร่ไม่ได้: มี 1 ขั้นที่เกินเพดานอนุมัติ แก้ไขขั้นที่ระบุก่อน' })).toBeVisible()
    await expect(editor.getByTestId('route-editor-limit-select')).toContainText(`${configuredName} ceiling`)
    await expect(editor.getByTestId('route-editor-step-1')).toContainText(`${configuredName} step`)
    await expect(page).toHaveURL(`${BASE}${path}`)
    await language(page, 'en')
    await expect(error.filter({ hasText: 'Publication refused: 1 step(s)' })).toBeVisible()
    const versions = await prisma.approval_route_versions.findMany({ where: { scopeUnitId: id }, select: { id: true, status: true } })
    expect(versions).toEqual([{ id: versionId, status: 'PUBLISHED' }])
    await editor.getByTestId('route-editor-limit-select').click()
    await page.getByRole('option').filter({ hasText: `${configuredName} step` }).click()
    await language(page, 'th')
    await expect(publish).toHaveText('เผยแพร่')
    await publish.click()
    await expect.poll(() => prisma.approval_route_versions.findFirst({
      where: { scopeUnitId: id, phase: 'REQUEST', status: 'PUBLISHED', version: 2 },
      select: { approvalLimitPositionId: true, steps: { select: { positionId: true, stepOrder: true } } },
    })).toEqual({ approvalLimitPositionId: stepId, steps: [{ positionId: stepId, stepOrder: 1 }] })
  } finally {
    await prisma.approval_route_versions.deleteMany({ where: { scopeUnitId: id } })
    await prisma.positions.deleteMany({ where: { id: { in: [stepId, limitId] } } })
  }
})

test('team deactivation names live blockers rather than the open snapshot', async ({ page }) => {
  const teamId = `${id}-team`
  const users = ['lead', 'old member', 'new member'].map((name, i) => ({ id: `${id}-team-user-${i}`, name: `${configuredName} ${name}`, email: `${id}-${i}@example.com` }))
  const assignments = users.map(user => `${user.id}-assignment`)
  const positions = await prisma.positions.findMany({ where: { isActive: true }, orderBy: { rank: 'asc' } })
  const highest = positions.at(-1)!
  expect(highest.rank).toBeGreaterThan(positions[0].rank)
  await prisma.$transaction([
    prisma.user.createMany({ data: users }),
    prisma.organization_assignments.createMany({ data: users.map((user, i) => ({
      id: assignments[i], userId: user.id, unitId: id, positionId: i === 0 ? highest.id : positions[0].id,
    })) }),
    prisma.teams.create({ data: { id: teamId, unitId: id, name: configuredName, reportsToAssignmentId: assignments[0] } }),
    prisma.organization_assignments.update({ where: { id: assignments[1] }, data: { teamId } }),
  ])
  try {
    await signIn(page, ADMIN, '/admin/organization')
    await language(page, 'th')
    await page.getByTestId(`team-select-${teamId}`).click()
    await expect(page.getByTestId(`team-member-${assignments[1]}`)).toBeChecked()
    await expect(page.getByTestId(`team-member-${assignments[2]}`)).not.toBeChecked()
    await page.getByTestId('team-deactivate').click()
    await prisma.$transaction([
      prisma.organization_assignments.update({ where: { id: assignments[1] }, data: { teamId: null } }),
      prisma.organization_assignments.update({ where: { id: assignments[2] }, data: { teamId } }),
    ])
    await page.getByTestId('team-deactivate-confirm').click()
    const alert = page.getByTestId('team-deactivate-error')
    await expect(alert).toContainText(`สมาชิกที่ยังอยู่ในทีม: ${users[2].name}`)
    await expect(alert).not.toContainText(users[1].name)
    await expect(page.getByTestId('team-deactivate-confirmation')).toBeVisible()
    const auditWhere = { action: 'team_deactivated', comments: { contains: teamId } }
    expect((await prisma.teams.findUniqueOrThrow({ where: { id: teamId } })).isActive).toBe(true)
    expect(await prisma.request_activities.count({ where: auditWhere })).toBe(0)

    // A different live refusal must not misreport the stale member or the prior blocker.
    await prisma.teams.update({ where: { id: teamId }, data: { isActive: false } })
    await page.getByTestId('team-deactivate-confirm').click()
    await expect(alert).toHaveText('ปิดใช้งานทีมไม่ได้ ลองอีกครั้ง')

    await prisma.$transaction([
      prisma.organization_assignments.update({ where: { id: assignments[2] }, data: { teamId: null } }),
      prisma.teams.update({ where: { id: teamId }, data: { isActive: true } }),
    ])
    await page.getByTestId('team-deactivate-confirm').click()
    await expect(page.getByTestId(`team-select-${teamId}`)).toHaveCount(0)
    expect((await prisma.teams.findUniqueOrThrow({ where: { id: teamId } }))).toMatchObject({ isActive: false, reportsToAssignmentId: assignments[0] })
    expect(await prisma.request_activities.count({ where: auditWhere })).toBe(1)
  } finally {
    await prisma.$transaction([
      prisma.request_activities.deleteMany({ where: { action: 'team_deactivated', comments: { contains: teamId } } }),
      prisma.teams.deleteMany({ where: { id: teamId } }),
      prisma.organization_assignments.deleteMany({ where: { id: { in: assignments } } }),
      prisma.user.deleteMany({ where: { id: { in: users.map(user => user.id) } } }),
    ])
  }
})

async function pdfPageContent(bytes: Buffer) {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false })
  expect(pdf.getPageCount()).toBeGreaterThan(0)
  return pdf.getPages().map(page => {
    const streamText = (stream: PDFObject | undefined) => {
      if (!(stream instanceof PDFRawStream)) throw new Error('Expected a PDF content stream')
      return Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1')
    }
    const contents = page.node.Contents()
    const operators = contents instanceof PDFArray
      ? contents.asArray().map(ref => streamText(pdf.context.lookup(ref)))
      : [streamText(pdf.context.lookup(contents))]
    expect(operators.join('')).toMatch(/\bBT\b[\s\S]*\bET\b/)
    const fonts = page.node.normalizedEntries().Font
    const unicode = fonts.entries().map(([key, ref]) => {
      const font = pdf.context.lookup(ref, PDFDict)
      const toUnicode = font.lookup(PDFName.of('ToUnicode'))
      return [key.toString(), font.get(PDFName.of('BaseFont'))?.toString(), toUnicode && streamText(toUnicode)]
    })
    return { size: page.getSize(), operators, unicode }
  })
}

test('the completed approval packet PDF and retention ZIP preserve page content and archive entries across locales', async ({ page }) => {
  const completedId = randomUUID()
  const description = 'Original report body, unchanged across locales.'
  const title = 'Coverage approval packet'
  await prisma.requests.create({ data: {
    id: completedId, title, description, status: 'Completed', requesterId: adminId, organizationUnitId: rootId,
    createdAt: new Date('2026-03-25T12:00:00Z'),
    solutions: { create: { title: 'Original Solution', description: 'Solution evidence', costEstimate: 4250, submittedById: adminId } },
    activities: { create: { userId: adminId, action: 'manually_completed', toStatus: 'Completed', comments: reason, createdAt: new Date('2026-03-25T14:00:00Z') } },
  } })
  try {
    const path = `${productionSurface('/requests').path}?requestId=${completedId}`
    await signIn(page, ADMIN, path)
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: title, exact: true })).toBeVisible()
    // Keep the visible PDF footer timestamp in the comparison by sampling in one minute.
    await expect.poll(() => new Date().getSeconds(), { timeout: 65_000, intervals: [1_000] }).toBeLessThan(15)
    const minute = Math.floor(Date.now() / 60_000)
    const en = { packet: await packet('Export Report', 'Export Approval Packet'), backup: await backup() }
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await language(page, 'th')
    await page.goto(path)
    const th = { packet: await packet('ส่งออกรายงาน', 'ส่งออกชุดเอกสารอนุมัติ'), backup: await backup() }
    expect(Math.floor(Date.now() / 60_000), 'PDF generated footer minute').toBe(minute)
    expect(th).toEqual(en)

    await prisma.requests.update({ where: { id: completedId }, data: { description: 'Different report body fixture.' } })
    const changedPacket = await packet('ส่งออกรายงาน', 'ส่งออกชุดเอกสารอนุมัติ')
    const changedBackup = await backup()
    expect(Math.floor(Date.now() / 60_000), 'negative-control footer minute').toBe(minute)
    expect(changedPacket.report, 'changed description in the standalone approval packet').not.toEqual(th.packet.report)
    expect(changedBackup.entries).toEqual(th.backup.entries)
    expect(changedBackup.report).not.toEqual(th.backup.report)
    expect({ ...th.backup, entries: ['localized/report.pdf'] }).not.toEqual(en.backup)
    expect((await prisma.requests.findUniqueOrThrow({ where: { id: completedId } })).status).toBe('Completed')
  } finally {
    await prisma.requests.deleteMany({ where: { id: completedId } })
  }

  async function packet(open: string, download: string) {
    await page.getByRole('button', { name: open, exact: true }).click()
    const [file] = await Promise.all([page.waitForEvent('download', { timeout: 35_000 }), page.getByRole('button', { name: download, exact: true }).click()])
    expect(file.suggestedFilename()).toBe(pdfFilename('Approval_Package', {
      title, organizationUnit: { name: rootName }, createdAt: new Date(2026, 2, 25),
    }))
    return { filename: file.suggestedFilename(), report: await pdfPageContent(await readFile(await file.path())) }
  }

  async function backup() {
    const response = await page.request.post('/api/admin/retention/backup', { data: { requestIds: [completedId] } })
    expect(response.ok()).toBe(true)
    const zip = await JSZip.loadAsync(await response.body())
    const files = Object.values(zip.files).filter(file => !file.dir)
    const entries = files.map(file => file.name)
    expect(entries).toEqual([expect.stringMatching(/\/report\.pdf$/)])
    return { entries, report: await pdfPageContent(await files[0].async('nodebuffer')) }
  }
})
