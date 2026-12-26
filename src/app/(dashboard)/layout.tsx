import { auth } from '@/lib/auth-config'
import { redirect } from 'next/navigation'
import { AuthenticatedNavigation } from '@/components/navigation/authenticated-navigation'
import { AUTHENTICATED_SHELL_CLASS } from '@/lib/authenticated-shell'
import { cn } from '@/lib/utils'

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const session = await auth()

  if (!session?.user?.id) {
    redirect('/sign-in')
  }

  const showBudgetMonitor = process.env.SHOW_BUDGET_MONITOR_NAV === 'true'

  return (
    <div className="min-h-screen bg-gray-50">
      <AuthenticatedNavigation showBudgetMonitor={showBudgetMonitor} />

      {/* Main content with top padding on mobile for fixed nav */}
      <main data-auth-shell className={cn(AUTHENTICATED_SHELL_CLASS, 'pb-8 pt-20 lg:py-8')}>
        {children}
      </main>
    </div>
  )
}
