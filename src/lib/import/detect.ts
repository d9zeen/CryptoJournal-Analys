/**
 * Определяем биржу по имени файла и колонкам — чтобы пользователю ничего не выбирать.
 * Биржа нужна для защиты от дублей (id сделки уникален внутри биржи) и для подписи в журнале.
 */
import { normalizeHeader } from './mapping'

const NAMES = ['bybit', 'binance', 'okx', 'bingx', 'bitget', 'hyperliquid', 'lighter', 'mexc', 'trading212'] as const
export type DetectedExchange = (typeof NAMES)[number] | 'cryptohex' | 'other'

/** Характерные колонки бирж (после normalizeHeader): все из набора должны быть в файле */
const SIGNATURES: [DetectedExchange, string[]][] = [
  ['cryptohex', ['entryat', 'exitat', 'sizeusd', 'pnlmanual', 'externalid']], // своя выгрузка (own.ts)
  ['lighter', ['market', 'side', 'tradevalue', 'closedpnl', 'role']],
  ['hyperliquid', ['coin', 'dir', 'px', 'sz']],
  ['bybit', ['contracts', 'closingdirection']],
  ['bybit', ['contracts', 'closedpl']],
  ['bybit', ['execfee', 'execprice']],
  ['binance', ['symbol', 'side', 'price', 'quantity', 'realizedprofit']],
  ['binance', ['pair', 'executed']],
  ['okx', ['instrument', 'positiondirection']],
  ['okx', ['instrument', 'avgopenprice']],
  ['okx', ['instrument', 'tradingunit']],
  ['bitget', ['futures', 'averageopeningprice']],
  ['trading212', ['noofshares', 'priceshare']],
  ['trading212', ['recordtype', 'positionid']], // CFD-счёт
]

/** Только характерное сочетание колонок может перевесить имя файла или выбранную карточку. */
export function exchangeFromColumns(headers: string[]): DetectedExchange | undefined {
  const cols = new Set(headers.map(normalizeHeader))
  return SIGNATURES.find(([, sig]) => sig.every((c) => cols.has(c)))?.[0]
}

export function detectExchange(headers: string[], filename = ''): DetectedExchange {
  const name = filename.toLowerCase()
  const found = exchangeFromColumns(headers) ?? NAMES.find((n) => name.includes(n))
  if (found) return found
  // Эти колонки встречаются и у других бирж. Используем их только как подсказку.
  const cols = new Set(headers.map(normalizeHeader))
  if (cols.has('closingdirection')) return 'bybit'
  if (cols.has('realizedprofit')) return 'binance'
  if (['avgopenprice', 'avgcloseprice', 'positionsize'].every((c) => cols.has(c))) return 'bingx'
  return 'other'
}
