'use client'

import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, useTransition, type ReactNode } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { Check, Globe2 } from 'lucide-react'
import { RadioItem, RadioGroup } from '@radix-ui/react-dropdown-menu'
import { DropdownMenuLabel, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { useLocale, useTranslations } from '@/lib/i18n/client'
import type { Locale } from '@/lib/i18n/locale'
import { saveLanguage } from '@/server-actions/language'

const options = [
  { locale: 'th', label: 'common.languageThai' },
  { locale: 'en', label: 'common.languageEnglish' },
] as const

const track = 'grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1'
const segment = 'flex min-h-[44px] cursor-pointer items-center justify-center gap-1 rounded-lg px-2 text-sm font-medium'
const active = 'bg-white text-blue-700 shadow-sm ring-1 ring-slate-200'
const inactive = 'text-slate-600 hover:bg-slate-200 peer-hover:bg-slate-200'

type SelectorPlacement = 'menu' | 'public'

type FailedSelection = { pathname: string; locale: Locale; placement: SelectorPlacement }

const LanguageSelectionContext = createContext<{
  pending: boolean
  failed: boolean
  selectLanguage: (locale: Locale, placement: SelectorPlacement) => void
  setMenuMounted: (mounted: boolean) => void
} | null>(null)

function restoreAvatarFocus(retryButton: HTMLButtonElement | null) {
  if (!retryButton || document.activeElement !== retryButton) return
  // Both shells are mounted; focus the laid-out trigger and let the browser scroll it into view.
  const triggers = document.querySelectorAll<HTMLButtonElement>('[data-language-menu-trigger]')
  Array.from(triggers).find(trigger => trigger.getClientRects().length > 0)?.focus()
}

// Work stays in flight even if the menu closes or the viewport changes shells.
// The selected locale itself always comes from the server's LocaleProvider.
export function LanguageSelectionProvider({ children }: { children: ReactNode }) {
  const locale = useLocale()
  const t = useTranslations()
  const router = useRouter()
  const pathname = usePathname()
  const [pending, startTransition] = useTransition()
  const [failedSelection, setFailedSelection] = useState<FailedSelection | null>(null)
  const [menuMounted, setMenuMounted] = useState(false)
  const saving = useRef(false)
  const retryButton = useRef<HTMLButtonElement>(null)
  const failure = failedSelection?.pathname === pathname ? failedSelection : null

  // A different refresh can confirm a write whose response never arrived.
  useLayoutEffect(() => {
    if (failedSelection?.locale === locale) {
      restoreAvatarFocus(retryButton.current)
      setFailedSelection(null)
    }
  }, [failedSelection, locale])

  function selectLanguage(next: Locale, placement: SelectorPlacement, retry = false) {
    if (saving.current || pending || next === locale) return
    saving.current = true
    if (!retry) setFailedSelection(null)
    const attemptedSelection = { pathname, locale: next, placement }
    startTransition(async () => {
      try {
        const result = await saveLanguage(next)
        if (result.ok) {
          if (retry) {
            restoreAvatarFocus(retryButton.current)
            setFailedSelection(null)
          }
          router.refresh()
        } else {
          setFailedSelection(attemptedSelection)
        }
      } catch {
        setFailedSelection(attemptedSelection)
      } finally {
        saving.current = false
      }
    })
  }

  return (
    <LanguageSelectionContext.Provider value={{ pending, failed: failure !== null, selectLanguage, setMenuMounted }}>
      {children}
      {failure?.placement === 'menu' && !menuMounted && (
        <div className="fixed inset-x-4 bottom-4 z-50 mx-auto flex max-w-md flex-wrap items-center gap-x-4 rounded-lg border border-red-200 bg-white px-4 py-2 text-sm text-red-700 shadow-lg">
          <div className="flex-1">
            <p role="alert">{!pending && t('common.languageSaveFailed')}</p>
            {pending && <p role="status">{t('common.saving')}</p>}
          </div>
          <button
            ref={retryButton}
            type="button"
            className="min-h-[44px] rounded px-2 font-semibold underline focus-visible:outline focus-visible:outline-2 aria-disabled:opacity-50"
            aria-disabled={pending || undefined}
            onClick={() => selectLanguage(failure.locale, 'menu', true)}
          >
            {t('common.languageRetry')}
          </button>
        </div>
      )}
    </LanguageSelectionContext.Provider>
  )
}

export function LanguageSelector({ placement }: { placement: SelectorPlacement }) {
  const locale = useLocale()
  const t = useTranslations()
  const id = useId()
  const selection = useContext(LanguageSelectionContext)
  const setMenuMounted = selection?.setMenuMounted

  // Radix hides page content from assistive technology while its modal portal is mounted.
  useEffect(() => {
    if (placement !== 'menu' || !setMenuMounted) return
    setMenuMounted(true)
    return () => setMenuMounted(false)
  }, [placement, setMenuMounted])

  if (!selection) throw new Error('LanguageSelector requires LanguageSelectionProvider')
  const { pending, failed, selectLanguage } = selection
  const failure = failed && !pending ? <p role="alert" className="px-2 py-1 text-sm text-red-700">{t('common.languageSaveFailed')}</p> : null

  if (placement === 'menu') {
    return (
      <>
        <DropdownMenuSeparator className="mx-2 my-1 bg-slate-100" />
        <RadioGroup value={locale} aria-labelledby={id} className="px-1 pb-1">
          <DropdownMenuLabel id={id} className="flex items-center gap-3 py-2 text-xs font-medium text-slate-600">
            <Globe2 aria-hidden="true" className="size-4" />
            {t('common.languageLabel')}
          </DropdownMenuLabel>
          <div className={track}>
            {options.map(option => (
              <RadioItem
                key={option.locale}
                value={option.locale}
                disabled={pending}
                onSelect={event => {
                  event.preventDefault()
                  selectLanguage(option.locale, placement)
                }}
                className={`${segment} ${locale === option.locale ? active : inactive} outline-none focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-slate-800 data-[disabled]:opacity-50`}
              >
                {locale === option.locale && <Check aria-hidden="true" className="size-4" />}
                <span lang={option.locale}>{t(option.label)}</span>
              </RadioItem>
            ))}
          </div>
        </RadioGroup>
        {failure}
      </>
    )
  }

  return (
    <fieldset className="min-w-0">
      <legend className="sr-only">{t('common.languageLabel')}</legend>
      <div className="flex flex-wrap items-center justify-center gap-3">
        <span aria-hidden="true" className="flex grow items-center justify-center gap-2 text-xs font-medium text-slate-600">
          <Globe2 className="size-4" />
          {t('common.languageLabel')}
        </span>
        <div className={`${track} grow-[2] basis-44`}>
          {options.map(option => (
            <label key={option.locale} className="relative">
              <input
                type="radio"
                name={id}
                checked={locale === option.locale}
                aria-disabled={pending || undefined}
                onChange={() => selectLanguage(option.locale, placement)}
                className="peer absolute inset-0 size-full cursor-pointer opacity-0"
              />
              <span lang={option.locale} className={`${segment} ${locale === option.locale ? active : inactive} peer-focus-visible:outline peer-focus-visible:-outline-offset-2 peer-focus-visible:outline-2 peer-focus-visible:outline-slate-800 peer-aria-disabled:opacity-50`}>
                {locale === option.locale && <Check aria-hidden="true" className="size-4" />}
                {t(option.label)}
              </span>
            </label>
          ))}
        </div>
      </div>
      {failure}
    </fieldset>
  )
}
