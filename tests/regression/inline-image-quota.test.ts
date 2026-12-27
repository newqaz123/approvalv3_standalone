import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as attachmentPolicy from '@/lib/attachments/policy'
import * as imagePolicy from '@/lib/inline-images/policy'
import { createFixtureCompiler } from './fixture-script'

const compile = createFixtureCompiler()
const row = {
  id: '123e4567-e89b-42d3-a456-426614174004',
  uploadedById: 'uploader',
  uploadSessionId: '123e4567-e89b-42d3-a456-426614174002',
  fileName: 'plan.png', fileType: 'image/png', filePath: 'inline-images/plan.png',
  originalSize: 10 * 1024 * 1024, fileSize: 256, width: 100, height: 80,
}
const fileBytes = new ArrayBuffer(row.originalSize)

function fixture(count: number, originalSize: number | null) {
  const calls: unknown[] = []
  const tx = {
    async $executeRaw(sql: TemplateStringsArray, ...values: string[]) {
      assert.equal(sql.join('?').trim().replace(/\s+/g, ' '), 'SELECT pg_advisory_xact_lock( hashtext(?), hashtext(?) )')
      assert.deepEqual(values, [row.uploadedById, row.uploadSessionId])
      // Record acquisition after a yield so a missing await changes the call order.
      await Promise.resolve()
      calls.push('locked')
    },
    inline_description_images: {
      count() {
        calls.push('count')
        return count
      },
      aggregate(query: unknown) {
        calls.push({ aggregate: structuredClone(query) })
        return { _count: { _all: count }, _sum: { originalSize } }
      },
      create(query: unknown) {
        calls.push({ create: structuredClone(query) })
      },
    },
  }
  const prisma = {
    user: { findUnique: () => ({ isActive: true }) },
    inline_description_images: { findMany: () => [] },
    async $transaction(run: (client: typeof tx) => Promise<unknown>) {
      calls.push('begin')
      const result = await run(tx)
      calls.push('end')
      return result
    },
  }
  const dependencies: Record<string, unknown> = {
    'node:crypto': { randomUUID: () => row.id },
    '@/lib/prisma': { default: prisma },
    '@/lib/attachments/policy': attachmentPolicy,
    '@/lib/inline-images/policy': imagePolicy,
    '@/lib/inline-images/processing': {
      prepareInlineImage: () => ({ ...row, bytes: Buffer.alloc(row.fileSize), storedSize: row.fileSize }),
    },
    '@/lib/inline-images/storage': {
      createStoredInlineImagePath: () => row.filePath,
      writeInlineImageFile: (path: string) => calls.push(`write ${path}`),
      deleteInlineImageFile: (path: string) => calls.push(`delete ${path}`),
    },
    '@/lib/request-visibility/scope': {},
  }
  const api = {} as typeof import('@/lib/inline-images/lifecycle')
  compile('src/lib/inline-images/lifecycle.ts').runInNewContext({
    exports: api, Buffer, require: (name: string) => dependencies[name],
  })
  const upload = () => api.createInlineImageDraft({
    userId: row.uploadedById,
    uploadSessionId: row.uploadSessionId,
    file: {
      name: row.fileName, type: row.fileType, size: row.originalSize,
      arrayBuffer: async () => fileBytes,
    },
  })
  return { upload, calls }
}

const exact = 100 * 1024 * 1024 - row.originalSize
for (const [scenario, count, bytes, rejection] of [
  ['accepts an empty session with a null sum', 0, null, null],
  ['accepts the tenth image', 9, 1024, null],
  ['rejects the eleventh image', 10, 1024, 400],
  ['accepts exactly 100 MiB of original bytes', 9, exact, null],
  ['rejects one byte over the original size limit', 9, exact + 1, 413],
  ['rejects by count first when both limits are exceeded', 10, exact + 1, 400],
] as const) {
  test(`inline image quota reads once under the session lock and ${scenario}`, async () => {
    const { upload, calls } = fixture(count, bytes)
    if (rejection) {
      await assert.rejects(upload, { status: rejection })
    } else {
      assert.equal((await upload()).id, row.id)
    }
    assert.deepEqual(calls, [
      `write ${row.filePath}`, 'begin', 'locked',
      { aggregate: {
        where: {
          uploadedById: row.uploadedById, uploadSessionId: row.uploadSessionId,
          deletionPendingAt: null, references: { none: {} },
        },
        _count: { _all: true },
        _sum: { originalSize: true },
      } },
      ...(rejection ? ['end', `delete ${row.filePath}`] : [{ create: { data: row } }, 'end']),
    ])
  })
}
