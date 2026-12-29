/**
 * Вход, регистрация и чек «Принято» — в две половины (владелец 29.12.2026: «второй и первый вариант совместим», «и ещё просто со входом»):
 * слева большой глаз (WatchingEye) и форма, справа живой дневник (RegisterDiary) — только от 1024px, уже его нет вовсе.
 * Это общая раскладка маршрутов (App.tsx): переходишь со входа на регистрацию — глаз и дневник на месте, меняется только форма.
 * Страница внутри сообщает, что происходит, через useAuthScene. Высоту задаёт левая половина, дневник уходит за нижний край.
 * Образец — 21st.dev solaceui/auth-section-3. Сброс пароля, новый пароль и код 2FA — по-прежнему AuthLayout.
 */
import { Suspense, useLayoutEffect, useState, type RefObject } from 'react'
import { Link, Outlet, useOutletContext } from 'react-router'
import { useT } from '@/i18n'
import { DocLinks } from '@/features/legal/DocPage'
import { LangSwitch } from '@/components/LangSwitch'
import { ThemeToggle } from '@/components/ThemeToggle'
import { lazyPart, Nothing } from '@/components/lazyPart'
import { useMediaQuery } from '@/lib/useMediaQuery'
import { WatchingEye, type EyeState } from './WatchingEye'

const RegisterDiary = lazyPart(() => import('./RegisterDiary').then((m) => ({ default: m.RegisterDiary })), Nothing)

type Scene = {
  /** почта из формы: сразу видна в шапке дневника справа */
  email: string
  /** слова над дневником: новичку — что будет, вернувшемуся — «С возвращением» */
  side: 'signup' | 'login'
  eye: EyeState
  /** в форме ошибка */
  failed: boolean
  /** форма, за которой глаз следит; null — вместо формы чек */
  box: RefObject<HTMLElement | null> | null
}

/** Глаз — сколько осталось места по высоте: на ноутбуке форма целиком на экране, на большом мониторе глаз крупный */
const EYE_FORM = 'h-[clamp(4.5rem,100dvh-42.5rem,11.5rem)] max-lg:h-24'
const EYE_RECEIPT = 'h-[clamp(4.5rem,100dvh-37rem,11.5rem)] max-lg:h-24'

export function AuthSplit() {
  const t = useT()
  const wide = useMediaQuery('(min-width: 1024px)')
  const [scene, setScene] = useState<Scene>({ email: '', side: 'signup', eye: 'form', failed: false, box: null })
  return (
    <main className="relative grid min-h-dvh lg:grid-cols-[minmax(27rem,5fr)_minmax(0,7fr)]" data-auth-split>
      <section className="flex min-w-0 flex-col px-5 pt-4 pb-5 sm:px-8">
        <Link to="/" className="self-start font-display text-base font-semibold tracking-tight">
          {t.app.name}
        </Link>
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-3 min-[2200px]:[zoom:1.2]">
          <WatchingEye box={scene.box} state={scene.eye} failed={scene.failed} className={scene.box ? EYE_FORM : EYE_RECEIPT} />
          <Outlet context={setScene} />
        </div>
        <p className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-center text-xs">
          <DocLinks className="text-muted hover:text-text hover:underline" />
        </p>
        <p className="mx-auto mt-4 max-w-sm text-center text-xs leading-relaxed text-muted lg:hidden">{t.app.authFooter}</p>
      </section>
      {wide && (
        <section aria-label={t.auth.side.label} className="relative border-l border-border bg-surface">
          <Suspense fallback={null}>
            <RegisterDiary email={scene.email} title={t.auth.side[scene.side].title} text={t.auth.side[scene.side].text} />
          </Suspense>
        </section>
      )}
      {/* язык и тема — в углу, до входа их тоже можно поменять */}
      <div className="absolute top-3 right-3 flex items-center gap-1">
        <LangSwitch />
        <ThemeToggle />
      </div>
    </main>
  )
}

/** Страница внутри AuthSplit рассказывает глазу и дневнику, что происходит в форме */
export function useAuthScene({ email, side, eye, failed, box }: Scene) {
  const setScene = useOutletContext<(s: Scene) => void>()
  useLayoutEffect(() => setScene({ email, side, eye, failed, box }), [setScene, email, side, eye, failed, box])
}
