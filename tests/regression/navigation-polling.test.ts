import assert from 'node:assert/strict'
import { test } from 'node:test'
import esbuild from 'esbuild'
import { chromium } from 'playwright'

// Mount both real navigation bars and the bell with offline session, API and
// server-action boundaries. A virtual clock drives the 30-second intervals.
test('navigation shares reads, coalesces changes and suspends invisible polling', async t => {
  const bundle = await esbuild.build({
    stdin: {
      contents: `
        import { createRoot } from 'react-dom/client'
        import { AuthenticatedNavigation } from '@/components/navigation/authenticated-navigation'
        const root = createRoot(document.querySelector('main'))
        window.calls = { department: 0, pending: 0, notifications: 0, unread: 0 }
        window.fetch = async url => {
          if (url === '/api/user/department') {
            window.calls.department++
            return Response.json({ name: window.account, canWorkOnSolutions: window.account === 'Engineering' })
          }
          if (url !== '/api/actions/pending-count') throw new Error(url)
          const count = ++window.calls.pending
          if (window.hold) await new Promise(resolve => { window.release = resolve })
          return Response.json({ count })
        }
        window.render = account => {
          window.account = account
          root.render(<AuthenticatedNavigation showBudgetMonitor />)
        }
        window.render('Engineering')
      `,
      resolveDir: process.cwd(),
      loader: 'tsx',
    },
    bundle: true, write: false, jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{
      name: 'navigation-boundaries',
      setup(build) {
        const stubs: Record<string, string> = {
          'next-auth/react': 'export const useSession = () => ({ data: window.account ? { user: { id: window.account } } : null })',
          'next/navigation': 'export const usePathname = () => "/requests"',
          'next/link': 'export default "a"',
          '@/components/navigation/user-menu': 'export const UserMenu = () => null',
          '@/components/requests/request-modal-router': 'export const RequestModalRouter = () => null',
          './notification-list': 'export const NotificationList = () => null',
          '@/server-actions/notifications': `
            export async function getNotifications() { window.calls.notifications++; return [] }
            export async function getUnreadCount() { window.calls.unread++; return 0 }
            export function markAsRead() {}
            export function markAllAsRead() {}
          `,
        }
        build.onResolve({ filter: /.*/ }, ({ path }) => Object.hasOwn(stubs, path) ? { path, namespace: 'stub' } : undefined)
        build.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path }) => ({ contents: stubs[path] }))
      },
    }],
  })
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 800 } })
  page.setDefaultTimeout(5000)
  await page.clock.install()
  await page.setContent('<main></main>')
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  const calls = () => page.evaluate<Record<string, number>>('window.calls')
  const change = () => page.evaluate(() => window.dispatchEvent(new Event('approvalapp:request-data-changed')))
  const hide = (hidden: boolean) => page.evaluate(value => {
    Object.defineProperty(document, 'hidden', { value, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
  const badges = (count: number) => page.waitForFunction(n => {
    const links = document.querySelectorAll('a[href="/requests/my-actions"] span[aria-label]')
    return links.length === 2 && Array.from(links).every(el => el.textContent === String(n))
  }, count)

  await badges(1)
  assert.equal(await page.locator('a[href="/engineering"]').count(), 2)
  assert.equal(await page.locator('a[href="/budget-monitor"]').count(), 2)
  assert.deepEqual(await calls(), { department: 1, pending: 1, notifications: 0, unread: 0 })
  await page.clock.fastForward(30_000)
  await badges(2)

  await page.evaluate('window.hold = true')
  await change()
  await change()
  await change()
  assert.equal((await calls()).pending, 3)
  await page.evaluate('window.hold = false; window.release()')
  await badges(4)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.waitForFunction('window.calls.unread === 1')
  await hide(true)
  await change()
  await page.clock.fastForward(60_000)
  assert.deepEqual(await calls(), { department: 1, pending: 4, notifications: 1, unread: 1 })
  await hide(false)
  await badges(5)
  assert.deepEqual(await calls(), { department: 1, pending: 5, notifications: 2, unread: 2 })

  await page.evaluate('window.hold = true')
  await change()
  await page.evaluate('window.hold = false; window.render("Operations")')
  await badges(7)
  await page.evaluate('window.release()')
  await page.waitForFunction(() => document.querySelector('[data-user-secondary]')?.textContent?.includes('Operations'))
  assert.equal(await page.locator('a[href="/engineering"]').count(), 0)
  await badges(7)
  await page.evaluate('window.render(null)')
  await page.waitForFunction(() => !document.querySelector('a[href="/requests/my-actions"] span[aria-label]'))
  const signedOutCalls = await calls()
  await page.clock.fastForward(60_000)
  await change()
  assert.deepEqual(await calls(), signedOutCalls)
})
