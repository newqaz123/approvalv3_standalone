import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import ts from 'typescript'
import type { FilePreviewDialog } from '@/components/requests/file-preview-dialog'
import * as preview from '@/lib/file-preview'
import { createFixtureCompiler } from './fixture-script'

test('closing or switching previews aborts downloads and skips late document conversions', async () => {
  const aborted: string[] = []
  const imports: string[] = []
  const conversions: string[] = []
  const updates: string[] = []
  const errors: Error[] = []
  const body = Promise.withResolvers<ArrayBuffer>()
  const text = Promise.withResolvers<string>()
  const parsers = Promise.withResolvers<void>()
  const converters = {
    xlsx: { read() { conversions.push('xlsx'); return { SheetNames: [] } } },
    mammoth: { extractRawText() { conversions.push('docx'); return { value: 'old' } } },
  }

  // Run the dialog's effect and its cleanup, without mounting the UI.
  let cleanup: (() => void) | undefined
  const modules: Record<string, unknown> = {
    react: {
      useMemo: (compute: () => unknown) => compute(),
      useState: (initial: unknown) => [initial, (state: { status: string; text?: string }) => updates.push(state.text ?? state.status)],
      useEffect(effect: () => typeof cleanup) { cleanup?.(); cleanup = effect() },
    },
    'react/jsx-runtime': { jsx() {}, jsxs() {} },
    '@/lib/file-preview': preview,
    '@/lib/i18n/client': { useTranslations: () => () => '' },
    '@/hooks/use-media-query': { useMediaQuery: () => false },
    '@/lib/utils': { cn: () => '' },
    '@/lib/format-file-size': { formatFileSize: () => '' },
  }
  const dialog = {} as { FilePreviewDialog: typeof FilePreviewDialog }
  const compile = createFixtureCompiler({ jsx: ts.JsxEmit.ReactJSX })
  compile('src/components/requests/file-preview-dialog.tsx').runInNewContext({
    exports: dialog, AbortController,
    console: { error: (_message: string, error: Error) => errors.push(error) },
    require(name: string) {
      if (name !== 'xlsx' && name !== 'mammoth') return modules[name] ?? {}
      imports.push(name)
      return parsers.promise.then(() => converters[name])
    },
    async fetch(url: string, { signal }: RequestInit = {}) {
      if (url === 'failed.txt') return new Response(null, { status: 503 })
      if (!url.startsWith('pending')) return new Response('current')
      signal?.addEventListener('abort', () => aborted.push(url))
      // Simulate body reads that settle even after cancellation.
      return { ok: true, arrayBuffer: () => body.promise, text: () => text.promise }
    },
  })
  async function render(fileName: string, open = true) {
    dialog.FilePreviewDialog({
      file: { id: fileName, fileName }, url: fileName, open, onOpenChange() {}, onDownload() {},
    })
    await setImmediate()
  }

  await render('pending.xlsx')
  await render('pending.xlsx', false)
  await render('pending.docx')
  await render('pending.txt')
  await render('importing.xlsx')
  await render('importing.docx')
  await render('current.txt')
  body.resolve(new ArrayBuffer(0))
  text.reject(new Error('obsolete read'))
  parsers.resolve()
  await setImmediate()

  assert.deepEqual({ aborted, imports, conversions }, {
    aborted: ['pending.xlsx', 'pending.docx', 'pending.txt'],
    imports: ['xlsx', 'mammoth'], conversions: [],
  })
  assert.equal(errors.length, 0)
  assert.equal(updates.at(-1), 'current')
  await render('failed.txt')
  assert.equal(updates.at(-1), 'error')
  assert.equal(errors.length, 1)
  assert.match(errors[0].message, /503/)
})
