import { Suspense } from 'react'
import { getUsers } from '@/server-actions/users'
import { UserTable } from '@/components/admin/user-table'
import { CreateUserDialog } from '@/components/admin/create-user-dialog'
import { AdminPageSkeleton } from '@/components/admin/admin-skeleton'
import { BackButton } from '@/components/admin/back-button'
import { createTranslator } from '@/lib/i18n/messages'
import { getRequestLocale } from '@/lib/i18n/server'

async function UsersList() {
  const t = createTranslator(await getRequestLocale())
  const users = await getUsers()

  return (
    <div>
      <BackButton />
      <div className="space-y-4 sm:space-y-6 sm:rounded-xl sm:border sm:border-gray-200 sm:bg-white sm:p-6 sm:shadow-sm md:p-8 dark:sm:border-gray-800 dark:sm:bg-gray-900">
        <div className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2 sm:flex sm:justify-between">
          <div className="contents sm:block">
            <h1 className="text-2xl font-bold">{t('admin.users')}</h1>
            <p className="col-span-2 row-start-2 text-sm text-muted-foreground sm:text-base">
              {t('admin.usersDescription')}
            </p>
          </div>
          <CreateUserDialog />
        </div>

        <UserTable data={users} />
      </div>
    </div>
  )
}

export default function UsersPage() {
  return (
    <Suspense fallback={<AdminPageSkeleton />}>
      <UsersList />
    </Suspense>
  )
}
