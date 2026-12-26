import { resolveRetentionPolicy, shouldRunDailyArchive } from '@/lib/retention-policy'
import { applyRetentionArchive, readRetentionSettingsRow } from '@/lib/retention-archive'
import { runStorageAlertCheck } from '@/lib/storage-alert'

const CHECK_EVERY_MS = 60_000

let started = false

export function startRetentionArchiveClock() {
  if (started || process.env.NEXT_RUNTIME === 'edge') return
  started = true

  const tick = async () => {
    try {
      const row = await readRetentionSettingsRow()
      const policy = resolveRetentionPolicy(row)
      // A missing row or failed read uses the default policy. Still retry the day guard.
      const dayRow = row ?? await readRetentionSettingsRow()

      if (shouldRunDailyArchive({
        archiveEnabled: policy.archiveEnabled,
        hour: policy.archiveHour,
        minute: policy.archiveMinute,
        lastRunOn: dayRow?.lastArchiveRunOn ?? null,
        now: new Date(),
      })) {
        const result = await applyRetentionArchive('clock')
        console.log(`[retention-clock] Archived ${result.archived} requests`)
      }
    } catch (error) {
      console.error('[retention-clock] Failed to run daily archive', error)
    }

    // Disk-usage alert runs on its own once-per-day guard, independent of
    // the archive policy, so it fires even when auto-archive is off.
    try {
      const alert = await runStorageAlertCheck()
      if (alert.sent) {
        console.log(`[retention-clock] Storage alert emailed (disk ${alert.usedPercent}% full)`)
      }
    } catch (error) {
      console.error('[retention-clock] Failed to run storage alert check', error)
    }
  }

  void tick()
  setInterval(() => {
    void tick()
  }, CHECK_EVERY_MS)
}
