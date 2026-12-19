import { lighterSymbol } from '../sync/lighter'
import type { ImportParser } from './types'
import { makeParser } from './universal'

// Trade History: Market, Side, Date, Trade Value, Size, Price, Closed PnL, Fee, Role, Type.
// В файле сделок нет фандинга. Не используем Closed PnL как чистую прибыль.
const parser = makeParser('lighter', 'opening', { market: { fills: 'linear' } })

export const lighterParser: ImportParser = {
  ...parser,
  parse(table, mapping, options) {
    const { symbol, side, closeTime } = mapping
    const rows = table.rows.map((row) => {
      const cells = [...row]
      const raw = row[symbol]?.trim() ?? ''
      // В выгрузке также встречается спот (LIT/USDC). Не выдаём его за фьючерсы.
      cells[symbol] = raw.includes('/') ? '' : lighterSymbol(raw)
      const dir = row[side]?.trim() ?? ''
      if (/^long\s*(?:>|→|to)\s*short$/i.test(dir)) cells[side] = 'Sell'
      if (/^short\s*(?:>|→|to)\s*long$/i.test(dir)) cells[side] = 'Buy'
      cells[closeTime] = (row[closeTime] ?? '').replace(/\s+UTC$/i, 'Z').replace(/(\.\d{3})\d+/, '$1')
      return cells
    })
    const parsed = parser.parse({ ...table, rows }, { ...mapping, pnl: -1 }, options)
    for (const { trade } of parsed) if (trade) trade.external_id = 'ltf:' + trade.external_id
    return parsed
  },
}
