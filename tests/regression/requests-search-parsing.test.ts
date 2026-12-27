import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import * as jsxRuntime from 'react/jsx-runtime'
import ts from 'typescript'
import { createFixtureCompiler } from './fixture-script'

const compile = createFixtureCompiler({ jsx: ts.JsxEmit.ReactJSX })
const rows = (term: string) =>
  Array.from({ length: 20 }, (_, i) => ({ id: `${term}-${i}`, title: `Inspect ${term} – ${i}` }))
type SearchResponse = Pick<Response, 'ok' | 'json'>

function fixture() {
  const requests: string[] = []
  const headers = new Map<string, PromiseWithResolvers<SearchResponse>>()
  const parsed: string[] = []
  const errors: unknown[] = []
  const state = { loading: false, rows: [] as unknown[] }
  let bytes = 0
  const modules: Record<string, unknown> = {
    react: {
      useEffect() {},
      useRef: (current: unknown) => ({ current }),
      useCallback: (callback: unknown) => callback,
      useState: (initial: unknown) => [initial, typeof initial === 'boolean'
        ? (loading: boolean) => { state.loading = loading }
        : (rows: unknown[]) => { state.rows = rows }],
    },
    'react/jsx-runtime': jsxRuntime,
    './request-filters': { RequestFilters: 'filters', DEFAULT_WR_FILTER: 'not-received' },
    './request-table': { RequestTable: 'table' },
  }
  const list = {} as typeof import('@/components/requests/requests-list-with-filters')
  compile('src/components/requests/requests-list-with-filters.tsx').runInNewContext({
    exports: list, URLSearchParams, require: (name: string) => modules[name],
    console: { error: (_message: string, error: unknown) => errors.push(error) },
    fetch(url: string) {
      const term = new URL(url, 'http://localhost').searchParams.get('search')!
      const response = Promise.withResolvers<SearchResponse>()
      requests.push(term)
      headers.set(term, response)
      return response.promise
    },
  })
  const view = list.RequestsListWithFilters({ initialRequests: [], canArchive: false, departments: [], requesters: [] })
  const { onFilterChange } = view.props.children[0].props
  return {
    state, requests, parsed, errors, get bytes() { return bytes },
    search: (search: string) => onFilterChange({ search, wrStatus: 'not-received' }),
    async respond(term: string, body: string | Promise<string> = JSON.stringify(rows(term))) {
      headers.get(term)!.resolve({
        ok: true,
        async json() {
          parsed.push(term)
          const text = await body
          bytes += Buffer.byteLength(text)
          return JSON.parse(text)
        },
      })
      await setImmediate()
    },
  }
}

for (const timing of ['overlapping', 'sequential']) {
  test(`parses only current responses for ${timing} searches`, async t => {
    const terms = ['axle', 'belt', 'gear', 'pump']
    const list = fixture()
    if (timing === 'overlapping') terms.forEach(list.search)
    for (const term of terms) {
      if (timing === 'sequential') list.search(term)
      assert.equal(list.state.loading, true)
      await list.respond(term)
      const stale = timing === 'overlapping' && term !== terms.at(-1)
      assert.deepEqual(list.state, { loading: stale, rows: stale ? [] : rows(term) })
    }
    t.diagnostic(`requests=${list.requests.length} parsedBodies=${list.parsed.length} parsedUtf8Bytes=${list.bytes}`)
    assert.deepEqual(list.requests, terms)
    assert.deepEqual(list.parsed, timing === 'overlapping' ? ['pump'] : terms)
    assert.deepEqual(list.errors, [])
  })
}

test('a response superseded during parsing cannot replace rows or clear loading', async () => {
  const list = fixture()
  const body = Promise.withResolvers<string>()
  list.search('axle')
  await list.respond('axle', body.promise)
  assert.deepEqual(list.parsed, ['axle'])
  list.search('pump')
  body.resolve(JSON.stringify(rows('axle')))
  await setImmediate()
  assert.deepEqual(list.state, { loading: true, rows: [] })
  await list.respond('pump')
  assert.deepEqual(list.state, { loading: false, rows: rows('pump') })
  assert.deepEqual(list.errors, [])
})

test('malformed JSON is skipped when already stale and logged when current', async () => {
  const list = fixture()
  list.search('axle')
  list.search('pump')
  await list.respond('axle', '{')
  assert.equal(list.errors.length, 0)
  await list.respond('pump', '{')
  assert.deepEqual(list.parsed, ['pump'])
  assert.equal(list.errors.length, 1)
  assert.ok(list.errors[0] instanceof SyntaxError)
  assert.deepEqual(list.state, { loading: false, rows: [] })
})
