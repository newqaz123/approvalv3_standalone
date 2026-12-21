import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SubTaskStageSettings } from '@/components/admin/sub-task-stage-settings'
import { getSubTaskStagesForAdmin } from '@/server-actions/sub-task-stages'
import { createTranslator } from '@/lib/i18n/messages'
import { getRequestLocale } from '@/lib/i18n/server'

export async function generateMetadata() {
  const t = createTranslator(await getRequestLocale())
  return { title: `${t('admin.stagesTileTitle')} | ${t('admin.admin')}` }
}

export default async function AdminSubTaskStagesPage() {
  const t = createTranslator(await getRequestLocale())
  const subTaskStages = await getSubTaskStagesForAdmin()

  return (
    <div className="space-y-6 md:p-8">
      <div className="flex flex-col gap-3">
        <Button asChild variant="ghost" className="w-fit gap-2 px-0">
          <Link href="/admin">
            <ChevronLeft className="h-4 w-4" />
            {t('admin.admin')}
          </Link>
        </Button>
        <div>
          <h1 className="text-2xl font-bold sm:text-3xl">{t('admin.stagesTitle')}</h1>
          <p className="mt-2 text-sm text-muted-foreground sm:text-base">
            {t('admin.stagesDescription')}
          </p>
        </div>
      </div>

      <SubTaskStageSettings initialStages={subTaskStages} />
    </div>
  )
}
