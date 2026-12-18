import { hlSymbol } from '../sync/hyperliquid'
import { FIELDS } from './fields'
import { normalizeHeader } from './mapping'
import type { ImportParser } from './types'
import { makeParser } from './universal'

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
      if (/long|short/i.test(dir) && row[symbol]?.trim()) cells[symbol] = hlSymbol(row[symbol].trim())
      if (/^long\s*>\s*short$/i.test(dir)) cells[side] = 'Sell'
      if (/^short\s*>\s*long$/i.test(dir)) cells[side] = 'Buy'
      return cells
    })
    return parser.parse({ ...table, rows }, mapping, options)
  },
}
