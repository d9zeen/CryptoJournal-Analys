/**
 * Вкладки рынка над списком сделок (владелец 09.12.2026: «заходим в сделки — фьючи, опционы, спот»).
 * Вид — та же капсула, что вкладки «Разбора» (образец — 21st.dev tubelight-navbar): над выбранной — «лампа», у каждой — число сделок за период.
 * Фьючерсы, опционы и спот видны всегда (пустая — бледным числом 0), «Предсказания» — только если такие сделки есть.
 */
import { useT } from '@/i18n'
import { radioKeys } from '@/lib/radioKeys'
import { MARKET_TABS, type MarketTab } from './filters'

type Props = {
  value: MarketTab
  counts: Record<Exclude<MarketTab, ''>, number>
  total: number
  onChange: (v: MarketTab) => void
}

export function MarketTabs({ value, counts, total, onChange }: Props) {
  const t = useT()
  const m = t.trades.market
  const tabs: MarketTab[] = ['', ...MARKET_TABS.filter((k) => k !== 'prediction' || counts.prediction > 0 || value === 'prediction')]
  return (
    <div
      role="tablist"
      aria-label={m.label}
      onKeyDown={radioKeys}
      data-market-tabs
      className="flex max-w-full self-start items-center gap-0 overflow-x-auto overflow-y-hidden rounded-full border border-border bg-surface p-1 shadow-sm sm:gap-0.5"
    >
      {tabs.map((k) => {
        const active = value === k
        const n = k ? counts[k] : total
        return (
          <button
            key={k || 'all'}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            data-market={k || 'all'}
            onClick={() => onChange(k)}
            className={`relative flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors sm:px-4 sm:text-sm ${
              active ? 'bg-surface-2 text-text' : 'text-muted hover:text-text'
            }`}
          >
            {active && <span className="absolute -top-1 left-1/2 h-1 w-6 -translate-x-1/2 rounded-full bg-primary" aria-hidden />}
            {k ? m[k] : m.all}
            <span className={`num rounded-full px-1.5 text-xs ${active ? 'bg-primary/15 text-primary-ink' : n ? 'bg-surface-2 text-muted' : 'text-muted'}`}>{n}</span>
          </button>
        )
      })}
    </div>
  )
}
