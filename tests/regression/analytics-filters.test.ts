import assert from 'node:assert/strict'
import { test } from 'node:test'
import esbuild from 'esbuild'
import { chromium } from 'playwright'

// Run the server page once, then mount its real client tree. Count both sides
// at the action boundary, without a Next server or database.
test('analytics reuses the default server result and applies each filter change once', async t => {
  const bundle = await esbuild.build({
    stdin: {
      resolveDir: process.cwd(), loader: 'tsx',
      contents: `
        import { Fragment, StrictMode, useEffect } from 'react'
        import { createRoot } from 'react-dom/client'
        import { flushSync } from 'react-dom'
        import AnalyticsDashboard from '@/app/(dashboard)/analytics/page'
        import { LocaleProvider } from '@/lib/i18n/client'

        window.calls = []
        window.pushes = []
        window.effects = 0
        function Probe() {
          useEffect(() => { window.effects++ }, [])
          return null
        }
        window.mount = async strict => {
          const dashboard = await AnalyticsDashboard()
          const Mode = strict ? StrictMode : Fragment
          const root = createRoot(document.querySelector('main'))
          window.render = locale => flushSync(() => root.render(
            <Mode><LocaleProvider locale={locale}>{dashboard}</LocaleProvider><Probe /></Mode>
          ))
          window.render('en')
        }
      `,
    },
    bundle: true, write: false, jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"development"' },
    plugins: [{
      name: 'offline-analytics',
      setup(build) {
        const stubs: Record<string, string> = {
          '@/lib/auth-config': 'export const auth = async () => ({ user: { id: "fixture" } })',
          '@/lib/i18n/server': 'export const getRequestLocale = () => "en"',
          'next/dynamic': 'export default () => () => null',
          'next/navigation': `
            export const redirect = url => { throw Error(url) }
            export const useSearchParams = () => new URLSearchParams(location.search)
            export const useRouter = () => ({ push(url) {
              window.pushes.push(url)
              history.pushState(null, '', url)
            } })
          `,
          '@/server-actions/analytics': `
            export const getAnalyticsFilters = () => ({
              departments: [{ id: 'ops', name: 'Operations' }], users: [{ id: 'u1', name: 'Alice' }],
            })
            export async function getAnalyticsData(filters) {
              window.calls.push(JSON.parse(JSON.stringify(filters)))
              if (window.hold) await new Promise(resolve => { window.release = resolve })
              return { pipeline: [], summary: { totalRequests: 100 + window.calls.length } }
            }
          `,
        }
        build.onResolve({ filter: /.*/ }, ({ path }) => Object.hasOwn(stubs, path) ? { path, namespace: 'stub' } : undefined)
        build.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path }) => ({ contents: stubs[path] }))
      },
    }],
  })
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<main></main>' }))
  const url = 'http://fixture.test/analytics'
  const defaults = { dateRange: '30days' }
  const calls = () => page.evaluate('window.calls')
  const pushes = () => page.evaluate('window.pushes')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const mount = async (query: string, strict = true) => {
    await page.goto(url + query)
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    await page.evaluate(`window.mount(${strict})`)
    assert.equal(await page.evaluate('window.effects'), strict ? 2 : 1)
  }

  for (const strict of [false, true]) {
    for (const query of ['', '?dateRange=30days', '?dateRange=7days', '?unitId=ops', '?status=Cancelled', '?requesterId=u1']) {
      await t.test(`${strict ? 'Strict Mode' : 'normal'} /analytics${query}`, async () => {
        await mount(query, strict)
        const filters = { ...defaults, ...Object.fromEntries(new URLSearchParams(query)) }
        const isDefault = !query || query === '?dateRange=30days'
        assert.deepEqual(await calls(), isDefault ? [defaults] : [defaults, filters])
        assert.deepEqual(await pushes(), isDefault ? [] : ['/analytics?' + new URLSearchParams(filters)])
        if (isDefault) assert.equal(page.url(), url + query)
      })
    }
  }

  await mount('')
  await button('7D').click()
  await button('30D').click()
  await page.evaluate('window.render("th")')
  await button('ตัวกรอง').click()
  await page.getByRole('combobox').filter({ hasText: 'ทุกสถานะ' }).click()
  await page.evaluate('window.hold = true')
  await page.getByRole('option', { name: 'Cancelled' }).click()
  await page.getByText('กำลังอัปเดตข้อมูล...').waitFor()
  await page.evaluate('window.hold = false; window.release()')
  await page.waitForURL(url + '?dateRange=30days&status=Cancelled')
  await page.evaluate('window.render("en")')
  await page.getByRole('combobox').filter({ hasText: 'Cancelled' }).waitFor()
  await page.evaluate(() => window.dispatchEvent(new Event('approvalapp:request-data-changed')))
  await page.getByText('105', { exact: true }).waitFor()
  await button('Clear').click()
  await page.waitForURL(url + '?dateRange=30days')
  const cancelled = { ...defaults, status: 'Cancelled' }
  assert.deepEqual(await calls(), [defaults, { dateRange: '7days' }, defaults, cancelled, cancelled, defaults])
  assert.deepEqual(await pushes(), [
    '/analytics?dateRange=7days', '/analytics?dateRange=30days',
    '/analytics?dateRange=30days&status=Cancelled', '/analytics?dateRange=30days',
  ])
  await page.goBack()
  assert.equal(page.url(), url + '?dateRange=30days&status=Cancelled')
  await page.goForward()
  assert.equal(page.url(), url + '?dateRange=30days')
})
