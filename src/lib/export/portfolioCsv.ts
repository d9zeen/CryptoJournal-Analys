/**
 * Выгрузка портфеля (0019) в CSV — «Настройки → Аккаунт → Скачать → Портфель».
 * Тот же формат, что у сделок и заметок: разделитель «;», UTF-8 с BOM, числа с точкой, текст с защитой от формул (csvCell).
 * Строки — те же, что в таблице «Портфеля» (portfolioRows), включая мелочь дешевле 1 $, которую страница прячет.
 * Проценты — числом процентов (12.5 = 12,5 %), не долей.
 */
import { exchangeName } from '@/lib/exchanges'
import type { PortfolioRow } from '@/lib/calc/portfolio'
import { csvCell } from './tradesCsv'

export const PORTFOLIO_COLUMNS = [
  'symbol', 'name', 'where', 'amount', 'avg_price', 'avg_source', 'price', 'value_usd', 'pnl_usd', 'pnl_pct', 'share_pct',
] as const

/** Подключение для подписи «где лежит» */
export type ConnLike = { id: string; exchange: string; label: string | null }

const round = (v: number | null, digits: number) => (v === null ? null : Number(v.toFixed(digits)))

/** «Bybit spot: 0.5 | manual: 0.1» — биржа (или своё название подключения) и счёт, сколько монет на каждом */
export function whereLabel(row: Pick<PortfolioRow, 'holdings'>, conns: readonly ConnLike[]): string {
  return row.holdings
    .map((h) => {
      if (h.connection_id === null) return `manual: ${h.amount}`
      const c = conns.find((x) => x.id === h.connection_id)
      const name = c ? (c.label?.trim() || exchangeName(c.exchange, c.exchange)) : '?'
      return `${name} ${h.account}: ${h.amount}`
    })
    .join(' | ')
}

export function portfolioToCsv(rows: readonly PortfolioRow[], conns: readonly ConnLike[]): string {
  const lines = [PORTFOLIO_COLUMNS.join(';')]
  for (const r of rows) {
    const cells: [unknown, boolean][] = [
      [r.symbol, true],
      [r.coin?.name ?? '', true],
      [whereLabel(r, conns), true],
      [r.amount, false],
      [r.avgPrice, false],
      [r.avgSource ?? '', false],
      [r.price, false],
      [round(r.value, 2), false],
      [round(r.pnl, 2), false],
      [r.pnlPct === null ? null : round(r.pnlPct * 100, 2), false],
      [round(r.share * 100, 2), false],
    ]
    lines.push(cells.map(([v, text]) => csvCell(v, text)).join(';'))
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n'
}

/** Имя файла: cryptohex-portfolio-2026-12-23.csv (дата по часам браузера) */
export function portfolioFilename(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `cryptohex-portfolio-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.csv`
}
