import { RequestExportCard } from "@/components/admin/request-export-card"
import { DateRangeExportCard } from "@/components/admin/date-range-export-card"
import { BackButton } from '@/components/admin/back-button'
import { createTranslator } from '@/lib/i18n/messages'
import { getRequestLocale } from '@/lib/i18n/server'

export default async function AuditExportPage() {
  const t = createTranslator(await getRequestLocale())
  return (
    <div>
      <BackButton />
      <div className="space-y-4 sm:space-y-6 sm:rounded-xl sm:border sm:border-gray-200 sm:bg-white sm:p-6 sm:shadow-sm md:p-8 dark:sm:border-gray-800 dark:sm:bg-gray-900">
        <div>
          <h1 className="text-2xl font-bold sm:text-3xl">{t('admin.auditExport')}</h1>
          <p className="mt-2 text-sm text-muted-foreground sm:text-base">
            {t('admin.auditDescription')}
          </p>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:gap-6 md:grid-cols-2">
          <RequestExportCard />
          <DateRangeExportCard />
        </div>
      </div>
    </div>
  )
}
