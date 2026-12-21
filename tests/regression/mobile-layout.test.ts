import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import autoprefixer from 'autoprefixer'
import esbuild from 'esbuild'
import { chromium } from 'playwright'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'

test('Thai admin and analytics content fits phones after selection and chart measurement', async () => {
  const css = await postcss([tailwindcss(), autoprefixer])
    .process(readFileSync('src/app/globals.css', 'utf8'), { from: 'src/app/globals.css' })
  const bundle = await esbuild.build({
    entryPoints: ['tests/regression/fixtures/mobile-layout-harness.tsx'],
    bundle: true, write: false, jsx: 'automatic', platform: 'browser',
    define: { 'process.env.NODE_ENV': '"production"' },
    banner: { js: 'window.process = { env: { NODE_ENV: "production" } }' },
    plugins: [{
      name: 'offline-admin',
      setup(build) {
        build.onResolve({ filter: /^(next\/navigation|@\/lib\/i18n\/server|@\/server-actions\/)/ },
          ({ path }) => ({ path, namespace: 'offline' }))
        build.onLoad({ filter: /.*/, namespace: 'offline' }, () => ({
          contents: "module.exports = { useRouter: () => ({}), getRequestLocale: () => 'th' }",
        }))
      },
    }],
  })

  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 800 }, hasTouch: true })
    page.setDefaultTimeout(5000)
    page.on('pageerror', error => console.error(error))
    const request = {
      id: '3c51d6e9-3e69-40ed-9f4c-2d8842aacc52', title: 'Maintenance'.repeat(5),
      department: { name: 'Production' }, requester: { name: 'Staff' }, status: 'Completed',
    }
    await page.setContent(`<!doctype html><html lang="th"><style>${css.css}</style><div id="root"></div></html>`)
    await page.evaluate(row => { window.fetch = async () => Response.json([row]) }, request)
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    await page.locator('#requestSearch').tap()
    await page.locator('[cmdk-input]').fill('test')
    await page.getByRole('option').filter({ hasText: request.id }).tap()
    await page.locator('#requestSearch').getByText(request.title).waitFor()

    for (const width of [320, 390, 430]) {
      await page.setViewportSize({ width, height: 800 })
      await page.waitForFunction(() => {
        const sizer = document.querySelector<HTMLElement>('.organization-flowchart-zoom-sizer')!
        return sizer.style.width && sizer.offsetWidth === sizer.parentElement!.clientWidth
      }, undefined, { timeout: 3000 })

      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
      const name = page.getByTestId('unit-name-2')
      assert.ok(await name.evaluate(el => el.clientWidth >= 100 && el.scrollWidth <= el.clientWidth))
      const file = page.getByText(/a{64}\.pdf/)
      assert.ok(await file.evaluate(el => el.scrollWidth <= el.clientWidth))
      const stage = await page.locator('input[value="Design"]').boundingBox()
      const actions = await page.getByRole('button', { name: /Design/ }).boundingBox()
      assert.ok(stage && actions && actions.y - stage.y <= 64, 'stage actions stay next to the input')
      for (const label of ['Request', 'Engineer', 'Cost est', 'Sent back', 'Final']) {
        const text = page.getByText(label, { exact: true })
        assert.ok(await text.evaluate(el => el.scrollWidth <= el.clientWidth), `${label} at ${width}px`)
      }
    }
  } finally {
    await browser.close()
  }
})
