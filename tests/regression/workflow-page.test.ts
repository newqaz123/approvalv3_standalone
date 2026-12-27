import assert from 'node:assert/strict'
import { it } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { createTranslator } from '@/lib/i18n/messages'
import { createFixtureCompiler } from './fixture-script'

const page = createFixtureCompiler({ jsx: ts.JsxEmit.ReactJSX })('src/app/(dashboard)/dashboard/workflow/page.tsx')
const t = createTranslator('en')

async function render(assignment: { unitId: string } | null | Error, units: unknown[] | Error = []) {
  const calls: string[] = []
  const read = (name: string, result: unknown) => async () => {
    calls.push(name)
    if (result instanceof Error) throw result
    return result
  }
  const prisma = {
    organization_assignments: { findFirst: read('assignment', assignment) },
    organization_units: { findMany: read('units', units) },
  }
  const exports = {} as typeof import('@/app/(dashboard)/dashboard/workflow/page')
  page.runInNewContext({
    exports,
    require(name: string) {
      if (name === '@/lib/auth-config') return { auth: async () => ({ user: { id: 'alice' } }) }
      if (name === '@/lib/i18n/server') return { getRequestLocale: async () => 'en' }
      if (name === '@/lib/prisma') return { default: prisma }
      return require(name)
    },
  })
  return { html: renderToStaticMarkup(await exports.default()), calls }
}

it('shows the no-unit message after just the active assignment lookup', async () => {
  const { html, calls } = await render(null)
  assert.ok(html.includes(t('workflow.noUnit')))
  assert.deepEqual(calls, ['assignment'])
})

it('loads units and shows the assigned path from unit to root', async () => {
  const { html, calls } = await render({ unitId: 'ops' }, [
    { id: 'root', name: 'Company', parentId: null },
    { id: 'ops', name: 'Operations', parentId: 'root' },
  ])
  assert.deepEqual(calls, ['assignment', 'units'])
  assert.ok(html.includes(t('workflow.unit', { unit: 'Operations / Company' })))
})

it('shows the load error when either required lookup fails', async () => {
  for (const { html } of [await render(new Error()), await render({ unitId: 'ops' }, new Error())]) {
    assert.match(html, /role="alert"/)
    assert.ok(html.includes(t('workflow.error.initialLoad')))
  }
})
