/**
 * Полоска «Удалено · Вернуть» (владелец 23.12.2026: «10 секунд висит полоска, как в почте»; образец — 21st.dev held-undo-toast):
 * слева внизу на любой странице дневника, на телефоне — под шапкой (внизу меню и панель выбранных сделок).
 * Линия под текстом — сколько ещё можно вернуть. Удалили несколько раз подряд — строка на каждое удаление.
 * Не удалилось — та же строка: «Не удалось удалить», причина и «Повторить»; сделка в это время снова в списке. Логика — trades/pendingDelete.ts.
 */
import { useState } from 'react'
import { fmt, plural, useT } from '@/i18n'
import { baseCoin, quoteCoin } from '@/lib/coin'
import { dbErrorMessage } from '@/lib/errors'
import { dismissDelete, retryDelete, undoDelete, UNDO_MS, usePendingDeletes, type DoomedTrade, type PendingDelete } from '@/features/trades/pendingDelete'

const nameOf = (tr: DoomedTrade) => {
  const quote = quoteCoin(tr.symbol)
  return tr.title ?? (quote ? `${baseCoin(tr.symbol)}/${quote}` : baseCoin(tr.symbol))
}

export function UndoStrip() {
  const t = useT()
  const items = usePendingDeletes()
  // role=status стоит на странице всегда: иначе диктор не прочтёт первую строку
  return (
    <section role="status" aria-label={t.trades.undo.label} data-undo className="undo-strip pointer-events-none fixed z-40 flex flex-col gap-2">
      {items.map((x) => (
        <Row key={`${x.key}:${x.status}`} item={x} />
      ))}
    </section>
  )
}

function Row({ item }: { item: PendingDelete }) {
  const t = useT()
  const u = t.trades.undo
  const n = item.trades.length
  const failed = item.status === 'failed'
  // страница перерисовалась заново (сменили язык) — линия продолжает с того же места
  const [passed] = useState(() => Date.now() - item.since)
  return (
    <div data-undo-row={item.status} className="activity-toast pointer-events-auto relative flex items-center gap-3 overflow-hidden rounded-xl border border-border bg-surface py-2 pr-2 pl-4 text-text shadow-2xl">
      <div className="min-w-0 flex-1 text-sm">
        <p className="truncate font-medium">{failed ? plural(n, u.failed) : n === 1 ? fmt(u.one, { name: nameOf(item.trades[0]) }) : plural(n, u.many)}</p>
        {failed && <p className="text-xs text-muted">{dbErrorMessage(item.error, t)}</p>}
      </div>
      <button
        type="button"
        onClick={() => (failed ? retryDelete(item.key) : undoDelete(item.key))}
        className="shrink-0 rounded-lg px-3 py-2 text-sm font-semibold text-primary-ink transition-colors hover:bg-surface-2"
      >
        {failed ? u.retry : u.restore}
      </button>
      {failed ? (
        <button type="button" onClick={() => dismissDelete(item.key)} aria-label={u.close} className="grid size-9 shrink-0 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-text">
          <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2.2} aria-hidden>
            <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
          </svg>
        </button>
      ) : (
        <i aria-hidden className="undo-time absolute inset-x-0 bottom-0 h-0.5 bg-primary" style={{ animationDuration: `${UNDO_MS}ms`, animationDelay: `-${passed}ms` }} />
      )}
    </div>
  )
}
