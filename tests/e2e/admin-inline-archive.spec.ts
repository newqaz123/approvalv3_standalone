import { expect, test, type Page } from '@playwright/test'

// Opt in only on an isolated local app seeded with the clean-start dev users
// and these three requests, owned by Alice, with no work requisition received.
const target = 'Inline archive fixture target'
const neighbor = 'Inline archive fixture neighbor'
const unrelated = 'Unrelated fixture witness'
const search = 'Inline archive fixture'

async function signIn(page: Page, email: string) {
  await page.goto('/sign-in')
  await page.locator('#email').fill(email)
  await page.locator('#password').fill('changeme')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.waitForURL((url) => !url.pathname.includes('/sign-in'))
}

const archiveButton = (page: Page, title: string) => page.getByRole('button', { name: `Archive ${title}`, exact: true })

async function filterRequests(page: Page) {
  const input = page.getByPlaceholder('Search title or description...')
  await expect(page.getByText(unrelated, { exact: true }).filter({ visible: true })).toBeVisible()
  await input.fill(search)
  await expect(page.getByText(unrelated, { exact: true }).filter({ visible: true })).toHaveCount(0)
  return input
}

test.describe('inline request archive', () => {
  test.skip(process.env.INLINE_ARCHIVE_LOCAL_FIXTURE !== '1' ||
    !/^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.TEST_BASE_URL ?? ''), 'Requires an isolated loopback fixture')

  test('desktop Archive opens by keyboard and Cancel keeps the request', async ({ page }) => {
    await signIn(page, 'admin@example.com')
    await page.goto('/requests')
    await expect(page.getByRole('row', { name: `Open request ${target}` })).toBeVisible()
    await archiveButton(page, target).press('Enter')
    const dialog = page.getByRole('alertdialog', { name: 'Archive request?' })
    await expect(dialog).toContainText(target)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(archiveButton(page, target)).toBeFocused()
    await expect(archiveButton(page, target)).toBeVisible()
  })

  test('regular users cannot see Archive on a visible request', async ({ page }) => {
    await signIn(page, 'alice@example.com')
    await page.goto('/requests')
    await expect(page.getByRole('row', { name: `Open request ${target}` })).toBeVisible()
    await expect(archiveButton(page, target)).toHaveCount(0)
    await expect(page.getByRole('columnheader', { name: 'Actions' })).toHaveCount(0)
  })

  test('mobile Archive removes only that request, preserves search, and allows restore', async ({ page }) => {
    await signIn(page, 'admin@example.com')
    await page.goto('/requests')
    await page.setViewportSize({ width: 400, height: 850 })
    const input = await filterRequests(page)
    // Delay one real filtered response captured before the archive. It must
    // not reinsert the archived request when it reaches the browser later.
    const oldResponseReady = Promise.withResolvers<void>()
    const releaseOldResponse = Promise.withResolvers<void>()
    const oldResponseDelivered = Promise.withResolvers<void>()
    await page.route('**/api/requests?*', async (route) => {
      const oldResponse = await route.fetch()
      oldResponseReady.resolve()
      await releaseOldResponse.promise
      await route.fulfill({ response: oldResponse })
      oldResponseDelivered.resolve()
    }, { times: 1 })
    await page.evaluate(() => window.dispatchEvent(new Event('approvalapp:request-data-changed')))
    try {
      await oldResponseReady.promise
      await archiveButton(page, target).click()
      const dialog = page.getByRole('alertdialog', { name: 'Archive request?' })
      await expect(dialog).toContainText(target)
      await dialog.getByRole('button', { name: 'Archive request', exact: true }).click()
      await expect(dialog).toHaveCount(0)
      await expect(archiveButton(page, target)).toHaveCount(0)
    } finally {
      releaseOldResponse.resolve()
    }
    await oldResponseDelivered.promise
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0)
    await expect(archiveButton(page, target)).toHaveCount(0)
    await expect(archiveButton(page, neighbor)).toBeVisible()
    await expect(input).toHaveValue(search)
    await expect(archiveButton(page, unrelated)).toHaveCount(0)

    await page.setViewportSize({ width: 1280, height: 850 })
    await page.goto('/admin/retention')
    const row = page.getByRole('row').filter({ hasText: target })
    await row.getByRole('button', { name: 'Unarchive', exact: true }).click()
    await expect(row.getByRole('button', { name: 'Archive', exact: true })).toBeVisible()
    await page.goto('/requests')
    await expect(archiveButton(page, target)).toBeVisible()
  })

  test('an already archived request reports failure without claiming success', async ({ browser, page }) => {
    await signIn(page, 'admin@example.com')
    await page.goto('/requests')
    await archiveButton(page, target).click()
    const dialog = page.getByRole('alertdialog', { name: 'Archive request?' })
    await expect(dialog).toBeVisible()

    const secondAdmin = await browser.newPage()
    try {
      await signIn(secondAdmin, 'admin@example.com')
      await secondAdmin.goto('/requests')
      await archiveButton(secondAdmin, target).click()
      await secondAdmin.getByRole('alertdialog', { name: 'Archive request?' })
        .getByRole('button', { name: 'Archive request', exact: true }).click()
      await expect(archiveButton(secondAdmin, target)).toHaveCount(0)

      await dialog.getByRole('button', { name: 'Archive request', exact: true }).click()
      await expect(dialog.getByRole('alert')).toContainText('Failed to archive request')
      await expect(dialog).toBeVisible()
    } finally {
      await secondAdmin.goto('/admin/retention')
      const row = secondAdmin.getByRole('row').filter({ hasText: target })
      await expect(row).toBeVisible()
      const restore = row.getByRole('button', { name: 'Unarchive', exact: true })
      if (await restore.isVisible()) {
        await restore.click()
        await expect(row.getByRole('button', { name: 'Archive', exact: true })).toBeVisible()
      }
      await secondAdmin.close()
    }
  })
})
