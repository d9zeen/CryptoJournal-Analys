/**
 * Ленивые куски сайта, которые не роняют страницу, если их файл не загрузился (аудит 22.12.2026: белый экран после обновления сайта).
 *  - lazyPage — целая страница: сайт обновили → вкладка один раз перезагружается сама, нет связи → страница ошибки (PageError);
 *  - lazyPart — часть страницы (график, окно «Купить», «Мозг»): сама вкладка не перезагружается — в формах рядом могло остаться
 *    несохранённое; на месте куска — строка «не загрузилось» и кнопка.
 */
import { lazy, Suspense, type ComponentType, type LazyExoticComponent } from 'react'
import { useT } from '@/i18n'
import { PageSkeleton } from '@/components/Skeleton'
import { activityRunning } from '@/lib/activity'
import { reloadIfOutdated } from '@/lib/freshness'

export function lazyPage<K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) {
  const Page = lazy<ComponentType>(() =>
    load().then(
      (m) => ({ default: m[name] }),
      async (e) => {
        // перезагружаемся — оставляем заготовку на экране, пока браузер не откроет новую версию;
        // идёт запись файла импорта — не обрываем её, а показываем страницу ошибки с кнопкой
        if (!activityRunning() && (await reloadIfOutdated())) return new Promise<never>(() => {})
        throw e
      },
    ),
  )
  return function LazyPage() {
    return (
      <Suspense fallback={<PageSkeleton />}>
        <Page />
      </Suspense>
    )
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyComponent = ComponentType<any>

export function lazyPart<T extends AnyComponent>(load: () => Promise<{ default: T }>, fallback: AnyComponent = PartFailed): LazyExoticComponent<T> {
  return lazy(() => load().catch(() => ({ default: fallback as unknown as T })))
}

/** Кусок без вида (фоновая синхронизация): не загрузился — ничего не показываем */
export const Nothing = () => null

function PartFailed() {
  const t = useT()
  return (
    <div role="alert" data-part-failed className="flex h-full min-h-24 flex-col items-center justify-center gap-2 p-4 text-center text-sm text-muted">
      <p>{t.errors.partFailed}</p>
      <button type="button" className="text-primary hover:underline" onClick={() => window.location.reload()}>
        {t.common.reload}
      </button>
    </div>
  )
}
