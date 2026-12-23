/**
 * Отметка «правило нарушено» у сделки (0039, «Настройки → Торговля → Правила риска»): убыток больше разрешённого или плечо больше разрешённого.
 * В списке — короткая плашка цветом предупреждения (полный текст — в подсказке и для дикторов), на странице сделки — full: предложением.
 */
import { fmt, useT } from '@/i18n'
import { formatNumber, formatUsd } from '@/lib/format'
import { ruleBreaks, type RuleBreak } from '@/lib/calc/tradingSettings'
import { useRiskRules } from './api'
import type { Trade } from '@/types/db'

export function RuleBadge({ trade, full = false }: { trade: Pick<Trade, 'pnl' | 'leverage' | 'market_type'>; full?: boolean }) {
  const t = useT()
  const r = t.trades.rules
  const rules = useRiskRules()
  const breaks = ruleBreaks(trade, rules)
  if (!breaks.length) return null
  const text = (b: RuleBreak) =>
    b === 'loss' ? fmt(r.lossFull, { limit: formatUsd(rules.maxLossUsd) }) : fmt(r.leverageFull, { lev: formatNumber(Number(trade.leverage), 2), limit: formatNumber(rules.maxLeverage, 2) })
  const all = breaks.map(text).join(' ')
  if (full) {
    return (
      <p data-rule-break className="text-sm text-warning">
        {all}
      </p>
    )
  }
  return (
    <span data-rule-break title={all} className="mt-0.5 mr-1.5 inline-block rounded bg-warning/10 px-1.5 py-0.5 font-sans text-xs font-medium whitespace-nowrap text-warning">
      <span aria-hidden>{breaks.map((b, i) => (i ? r[b].toLowerCase() : r[b])).join(', ')}</span>
      <span className="sr-only">{all}</span>
    </span>
  )
}
