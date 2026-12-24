import { Link } from 'react-router'
import { plural, useT } from '@/i18n'
import { ExchangeLogo } from '@/components/ExchangeLogo'
import { CoinChip } from '@/features/portfolio/CoinChip'
import { exchangeName } from '@/lib/exchanges'
import { formatDateTime, formatPnl, tradePnlClass } from '@/lib/format'
import { dismissNews } from '@/lib/syncNotice'
import type { ApiTrade } from '@/lib/calc/syncNews'

/** Столько строк, остальные — одной «и ещё N»: окошко не закрывает страницу */
const ROWS = 3

/** «Новая сделка» в окошке угла (components/ActivityToast): последние закрытые, строка — ссылка на сделку; их несколько — внизу общий итог */
export default function FreshRows({ trades }: { trades: ApiTrade[] }) {
  const t = useT()
  const f = t.activity.fresh
  const total = trades.reduce((s, x) => s + Number(x.pnl ?? 0), 0)
  const more = trades.length - ROWS
  return (
    <>
      {trades.slice(0, ROWS).map((x) => (
        <li key={x.id} data-activity-item="fresh" className="border-t border-border first:border-t-0">
          {/* открыл единственную — видел; из нескольких — остальные ещё ждут */}
          <Link to={`/trades/${x.id}`} onClick={trades.length === 1 ? () => dismissNews('fresh') : undefined} className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-surface-2/60">
            <ExchangeLogo id={x.exchange} className="size-8 rounded-lg" />
            <span className="min-w-0 flex-1">
              <span className="flex items-center justify-between gap-2 text-sm">
                <CoinChip symbol={x.symbol} title={x.title} size="xs" className="text-sm" />
                <span className={`num shrink-0 font-medium ${tradePnlClass(x)}`}>{formatPnl(x.pnl)}</span>
              </span>
              <span className="mt-0.5 block truncate text-xs text-muted">
                {exchangeName(x.exchange, x.exchange)} · {t.side[x.side]} · {formatDateTime(x.exit_at)}
              </span>
            </span>
          </Link>
        </li>
      ))}
      {trades.length > 1 && (
        <li data-activity-total className="flex items-baseline justify-between gap-2 border-t border-border px-4 py-2 text-xs text-muted">
          <span>{more > 0 ? plural(more, f.more) : f.total}</span>
          <span className="flex items-baseline gap-1.5">
            {more > 0 && f.total}
            <span className={`num text-sm font-medium ${tradePnlClass({ pnl: total })}`}>{formatPnl(total)}</span>
          </span>
        </li>
      )}
    </>
  )
}
