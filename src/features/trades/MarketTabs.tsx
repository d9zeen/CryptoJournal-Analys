/**
 * Вкладки рынка: Все · Фьючерсы · Опционы · Спот (· Предсказания) — владелец 09.12.2026: «заходим в сделки — фьючи, опционы, спот».
 * У каждой — число сделок за период. Вкладку без сделок не показываем (владелец 19.12.2026, как раньше «Предсказания»); «Все» — всегда,
 * выбранная — тоже, даже пустая (ссылка ?market=spot открывает понятный пустой экран).
 * Два вида:
 *  - «Сделки» — капсула (образец — 21st.dev tubelight-navbar): над выбранной — «лампа»;
 *  - header — под заголовком «Разбора», слева на одной линии с периодом (23.12.2026): тот же вид и та же высота, что у PeriodFilter;
 *    на телефоне подписи 12px, не влезли — переносятся второй строкой, без прокрутки вбок.
 */
import { useT } from '@/i18n'
import { radioKeys } from '@/lib/radioKeys'
import { MARKET_TABS, type MarketTab } from './filters'

type Props = {
  value: MarketTab
  counts: Record<Exclude<MarketTab, ''>, number>
  total: number
  onChange: (v: MarketTab) => void
  /** вид, как у выбора периода — для шапки страницы */
  header?: boolean
}

/** какие вкладки видны: «Все», рынки со сделками и выбранная */
function visibleMarketTabs(value: MarketTab, counts: Props['counts']): MarketTab[] {
  return ['', ...MARKET_TABS.filter((k) => counts[k] > 0 || value === k)]
}

export function MarketTabs({ value, counts, total, onChange, header = false }: Props) {
  const t = useT()
  const m = t.trades.market
  const tabs = visibleMarketTabs(value, counts)
  return (
    <div
      role="tablist"
      aria-label={m.label}
      onKeyDown={radioKeys}
      data-market-tabs
      className={
        header
          ? 'flex max-w-full flex-wrap items-center rounded-lg border border-border bg-surface p-1 sm:flex-nowrap'
          : 'flex max-w-full self-start items-center gap-0 overflow-x-auto overflow-y-hidden rounded-full border border-border bg-surface p-1 shadow-sm sm:gap-0.5'
      }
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
            className={
              header
                ? `flex shrink-0 items-center gap-1 rounded-md px-2 py-1.5 text-xs whitespace-nowrap transition-colors sm:gap-1.5 sm:px-3 sm:text-sm ${active ? 'bg-surface-2 text-text' : 'text-muted hover:text-text'}`
                : `relative flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors sm:px-4 sm:text-sm ${
                    active ? 'bg-surface-2 text-text' : 'text-muted hover:text-text'
                  }`
            }
          >
            {active && !header && <span className="absolute -top-1 left-1/2 h-1 w-6 -translate-x-1/2 rounded-full bg-primary" aria-hidden />}
            {k ? m[k] : m.all}
            <span className={`num rounded-full px-1.5 text-xs ${active ? 'bg-primary/15 text-primary-ink' : n ? 'bg-surface-2 text-muted' : 'text-muted'}`}>{n}</span>
          </button>
        )
      })}
    </div>
  )
}
