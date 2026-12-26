import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'

test('retention clock reads settings once per successful preflight', async (t) => {
  const scheduled = { archiveEnabled: true, archiveHour: 9, archiveMinute: 30, lastArchiveRunOn: null }
  const disabled = { ...scheduled, archiveEnabled: false }
  const ranToday = { ...scheduled, lastArchiveRunOn: '2026-08-26' }
  type Read = typeof scheduled | typeof ranToday | null | Error
  let replies: Read[] = []
  let calls: string[] = []

  // Install the fake before importing the clock so the real archive and alert
  // paths run against the same in-memory Prisma client.
  const savedPrisma = globalThis.prismaGlobal
  t.after(() => { globalThis.prismaGlobal = savedPrisma })
  globalThis.prismaGlobal = {
    retention_settings: {
      async findUnique({ select }: { select?: { storageAlertThresholdPct?: boolean } }) {
        if (select?.storageAlertThresholdPct) {
          calls.push('alert')
          return { storageAlertThresholdPct: 0 }
        }
        calls.push('settings')
        const reply = replies.length > 1 ? replies.shift() : replies[0]
        if (reply instanceof Error) throw reply
        return reply
      },
      async upsert() { calls.push('mark day') },
    },
    requests: {
      async updateMany() {
        calls.push('archive')
        return { count: 0 }
      },
    },
  } as unknown as NonNullable<typeof globalThis.prismaGlobal>

  const { startRetentionArchiveClock } = await import('../../src/lib/retention-scheduler')
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date(2026, 7, 26, 9, 29) })
  let started = false
  async function checkTick(name: string, rows: Read[], expected: string[]) {
    await t.test(name, async () => {
      replies = rows
      calls = []
      if (started) t.mock.timers.tick(60_000)
      else startRetentionArchiveClock()
      started = true
      await setImmediate() // Let the fire-and-forget tick finish.
      assert.deepEqual(calls, [...expected, 'alert'])
    })
  }

  const applyArchive = ['settings', 'archive', 'mark day']
  await checkTick('before schedule at startup', [scheduled], ['settings'])
  await checkTick('due at 09:30, rereads policy before writing', [scheduled], ['settings', ...applyArchive])
  await checkTick('already ran today', [ranToday], ['settings'])
  await checkTick('disabled', [disabled], ['settings'])
  await checkTick('disabled between check and apply', [scheduled, disabled], ['settings', 'settings'])
  await checkTick('missing row retries the day guard', [null, ranToday], ['settings', 'settings'])
  await checkTick('read failure retries the day guard', [new Error(), ranToday], ['settings', 'settings'])
  await checkTick('retry only supplies the day, preserving the default policy',
    [null, disabled, scheduled], ['settings', 'settings', ...applyArchive])
  await checkTick('missing throughout falls back to defaults', [null], ['settings', 'settings', ...applyArchive])
  await checkTick('failed reads fall back to defaults', [new Error()], ['settings', 'settings', ...applyArchive])
})
