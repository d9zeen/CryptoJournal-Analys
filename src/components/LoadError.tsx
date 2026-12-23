/**
 * Данные не загрузились. Раньше вместо этого было «сделок нет», «0,00 $», «сделка не найдена» или вечная «Загрузка…» (аудит 22.12.2026):
 * человек мог решить, что записи пропали. Теперь — прямо: не загрузилось, записи на месте, «Повторить».
 *  - по умолчанию — карточка вместо содержимого страницы;
 *  - inline — строка внутри карточки (списки тегов, заметка дня);
 *  - text — своя строка, когда на экране уже есть прежние данные (stale) или не хватает только части.
 */
import type { ReactNode } from 'react'
import { useT } from '@/i18n'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'

type Query = { refetch: () => unknown; isFetching: boolean; isError: boolean }

type Props = {
  /** запросы, которые не загрузились: «Повторить» перезапускает только их */
  queries: Query[]
  inline?: boolean
  text?: string
  /** под кнопкой: ссылка «← Сделки» и т. п. */
  children?: ReactNode
}

export function LoadError({ queries, inline, text, children }: Props) {
  const t = useT()
  // без интернета запрос не «упал», а ждёт связи (isError нет) — тогда повторяем все
  const errored = queries.filter((q) => q.isError)
  const failed = errored.length ? errored : queries
  const busy = failed.some((q) => q.isFetching)
  const retry = () => failed.forEach((q) => void q.refetch())
  if (inline || text)
    return (
      <div role="alert" data-load-error className={`flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted ${inline ? '' : 'rounded-lg border border-border bg-surface px-4 py-2.5'}`}>
        <span>{text ?? t.errors.loadFailed}</span>
        <button type="button" disabled={busy} onClick={retry} className="text-primary hover:underline disabled:opacity-60">
          {t.common.retry}
        </button>
      </div>
    )
  return (
    <Card role="alert" data-load-error className="flex flex-col items-center gap-4 py-10 text-center sm:py-12">
      <div>
        <p className="font-semibold">{t.errors.loadFailed}</p>
        <p className="mt-1 max-w-md text-sm text-pretty text-muted">{t.errors.loadFailedHint}</p>
      </div>
      <Button variant="secondary" loading={busy} onClick={retry}>
        {t.common.retry}
      </Button>
      {children}
    </Card>
  )
}
