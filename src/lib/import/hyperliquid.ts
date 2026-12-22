import { hlSymbol } from '../sync/hyperliquid'
import { FIELDS } from './fields'
import { normalizeHeader, type ColumnMapping } from './mapping'
import type { ImportParser } from './types'
import { makeParser } from './universal'
import { parseDateCell, parseNumberCell } from './values'

// Portfolio → Trade History → Export as CSV. Короткие названия относятся только к этой бирже.
const parser = makeParser('hyperliquid', 'opening', {
  fields: {
    ...FIELDS,
    symbol: ['coin', ...FIELDS.symbol],
    side: ['dir', ...FIELDS.side],
    price: ['px', ...FIELDS.price],
    qty: ['sz', ...FIELDS.qty],
    value: ['ntl', ...FIELDS.value],
  },
})

/**
 * Идём по времени и ведём позицию по каждой монете (меняет rows на месте):
 *  - «Auto-Deleveraging» и «Liquidated…» — биржа принудительно закрыла позицию, стороны в строке нет: ставим закрывающую. Иначе закрытие терялось
 *    и позиция склеивалась со следующими сделками;
 *  - закрыто больше, чем открыто в файле, — берём только свою часть (комиссию и PnL — пропорционально), а не «шорт» из остатка;
 *  - закрытие без открытия (позиция старше файла) — не сделка: убираем пару, номера таких строк возвращаем для понятной ошибки.
 */
function resolvePositions(rows: string[][], { symbol, side, qty, fee, pnl, closeTime }: ColumnMapping<string>, offset: number, dayFirst?: boolean): Set<number> {
  const tails = new Set<number>()
  const at = rows.map((r) => parseDateCell(r[closeTime], offset, dayFirst) ?? '')
  const newestFirst = rows.length > 1 && at[0] > at[rows.length - 1]
  const order = rows.map((_, i) => i).sort((a, b) => at[a].localeCompare(at[b]) || (newestFirst ? b - a : a - b))
  const pos = new Map<string, number>()
  for (const i of order) {
    const row = rows[i]
    const coin = row[symbol]
    const dir = row[side]?.trim() ?? ''
    let size = Math.abs(parseNumberCell(row[qty]) ?? 0)
    if (!coin || !size) continue
    const now = pos.get(coin) ?? 0
    const adl = /auto.?delever|liquidat/i.test(dir)
    if (now === 0 && (adl || /close/i.test(dir))) {
      tails.add(i + 2)
      row[symbol] = ''
      continue
    }
    if ((adl || /close/i.test(dir)) && size > Math.abs(now) * (1 + 1e-9)) {
      const part = Math.abs(now) / size
      for (const col of [fee, pnl]) {
        const v = parseNumberCell(row[col])
        if (v !== null) row[col] = String(v * part)
      }
      size = Math.abs(now)
      row[qty] = String(size)
    }
    if (adl) row[side] = now > 0 ? 'Sell' : 'Buy'
    const sell = /^sell$|open short|close long/i.test(row[side])
    const next = now + (sell ? -size : size)
    pos.set(coin, Math.abs(next) < 1e-9 * Math.max(1, size) ? 0 : next)
  }
  return tails
}

export const hyperliquidParser: ImportParser = {
  ...parser,
  parse(table, mapping, options) {
    const { symbol, side, closeTime } = mapping
    if (normalizeHeader(table.headers[symbol] ?? '') !== 'coin') return parser.parse(table, mapping, options)

    const rows = table.rows.map((row) => {
      const cells = [...row]
      // В выгрузке между датой и временем стоит дефис. Часовой пояс выбирается при импорте.
      cells[closeTime] = (row[closeTime] ?? '').replace(/\s+-\s+(?=\d{1,2}:)/, ' ')
      const dir = row[side]?.trim() ?? ''
      // Бессрочные контракты обозначаем как в API, чтобы находить повторы между файлом и кошельком.
      if (/long|short|auto.?delever|liquidat/i.test(dir) && row[symbol]?.trim()) cells[symbol] = hlSymbol(row[symbol].trim())
      if (/^long\s*>\s*short$/i.test(dir)) cells[side] = 'Sell'
      if (/^short\s*>\s*long$/i.test(dir)) cells[side] = 'Buy'
      return cells
    })
    const tails = resolvePositions(rows, mapping, options.utcOffsetMinutes, options.dayFirst)
    return parser.parse({ ...table, rows }, mapping, options).map((r) => (tails.has(r.line) ? { ...r, error: 'closeNoOpen' as const, detail: undefined } : r))
  },
}
