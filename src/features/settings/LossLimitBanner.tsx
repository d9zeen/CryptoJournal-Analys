/**
 * Напоминание над страницами дневника: убыток за сегодня (по дню закрытия, в поясе профиля) дошёл до дневного лимита
 * из «Настройки → Торговля» (0028). Вид — как плашка демо (DemoBanner): одна строка, действия справа.
 * «Скрыть до завтра» — запоминается в этом браузере на текущий день.
 */
import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { fmt, useT } from '@/i18n'
import { useCapitalProfile } from './cashflowApi'
import { useTrades } from '@/features/trades/api'
import { useTimeZone } from '@/lib/useTimeZone'
import { addDays, zonedMidnight, zonedParts } from '@/lib/tz'
import { dailyLossLimitUsd, dayPnl, lossLimitHit } from '@/lib/calc/tradingSettings'
import { formatPnl, formatUsd } from '@/lib/format'

const KEY = 'cj-loss-limit-dismissed'

function readDismissed(): string | null {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

export function LossLimitBanner() {
  const profile = useCapitalProfile()
  const limit = dailyLossLimitUsd(profile)
  // без лимита — ни одного лишнего запроса
  return limit === null ? null : <Banner limit={limit} />
}

function Banner({ limit }: { limit: number }) {
  const t = useT()
  const l = t.settings.lossLimit
  const tz = useTimeZone()
  const today = zonedParts(new Date().toISOString(), tz).date
  // сделки, закрытые сегодня, могли открыться раньше — берём по дате входа с запасом в 3 дня
  const range = useMemo(() => ({ from: zonedMidnight(addDays(today, -3), tz).toISOString(), to: null }), [today, tz])
  const { data: trades } = useTrades(range)
  const [dismissed, setDismissed] = useState(readDismissed)
  const pnl = trades ? dayPnl(trades, today, tz) : 0
  if (!trades || dismissed === today || !lossLimitHit(pnl, limit)) return null

  const dismiss = () => {
    setDismissed(today)
    try {
      localStorage.setItem(KEY, today)
    } catch {
      /* нет хранилища — скроется до перезагрузки */
    }
  }

  return (
    <div role="status" data-loss-limit className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-loss/50 bg-surface px-4 py-2.5 text-sm">
      <p className="min-w-0">
        <span className="font-semibold text-loss">{l.title}.</span>{' '}
        <span className="text-muted">{fmt(l.text, { pnl: formatPnl(pnl), limit: formatUsd(limit) })}</span>
      </p>
      <div className="flex shrink-0 items-center gap-2">
        <Link to="/settings#trading" className="rounded-lg px-3 py-1.5 text-muted hover:text-text">
          {l.settings}
        </Link>
        <button type="button" onClick={dismiss} className="rounded-lg border border-border px-3 py-1.5 font-medium hover:border-muted/60">
          {l.dismiss}
        </button>
      </div>
    </div>
  )
}
