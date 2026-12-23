/**
 * Страница не открылась (errorElement роутера): файл страницы не загрузился или в ней ошибка. Раньше — белый экран «Unexpected Application Error!»
 * на английском (аудит 22.12.2026). Внутри дневника (inApp) меню остаётся — можно уйти на другую страницу; ошибка сбрасывается сама при переходе.
 */
import { Link, useRouteError } from 'react-router'
import { useT } from '@/i18n'
import { Logo } from '@/components/Logo'
import { SupportLink } from '@/components/SupportLink'
import { Button } from '@/components/ui/Button'

/** Не загрузился файл страницы (Chrome / Safari / Firefox пишут по-разному) — это связь, а не ошибка в коде */
const CHUNK = /dynamically imported module|importing a module script failed|unable to preload/i

export function PageError({ inApp = false }: { inApp?: boolean }) {
  const t = useT()
  const e = t.errors.page
  const error = useRouteError()
  const network = CHUNK.test(error instanceof Error ? error.message : String(error))
  const body = (
    <>
      <div role="alert">
        <h1 className="text-xl font-semibold">{e.title}</h1>
        <p className="mx-auto mt-2 max-w-md text-sm text-pretty text-muted">{network ? e.network : e.crash}</p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-3">
        <Button onClick={() => window.location.reload()}>{t.common.reload}</Button>
        {!inApp && (
          <Link to="/welcome" className="text-sm text-primary hover:underline">
            {t.common.toHome}
          </Link>
        )}
        {!network && <SupportLink className="text-sm text-muted" />}
      </div>
    </>
  )
  if (inApp)
    return (
      <div data-page-error className="flex min-h-[50dvh] flex-col items-center justify-center gap-6 text-center">
        {body}
      </div>
    )
  return (
    <main data-page-error className="flex min-h-dvh flex-col items-center justify-center gap-6 px-4 text-center">
      <Logo size="lg" />
      {body}
    </main>
  )
}
