/**
 * Монета из тикера пары (для плашек «логотип + тикер», владелец 28.11.2026: «везде, где есть монета»):
 * BTCUSDT → BTC, ETH-USDT-SWAP → ETH, SOL/USDC → SOL, HYPE-PERP → HYPE, 1000PEPEUSDT → PEPE, kPEPE → PEPE.
 * Пустая строка / непонятный тикер — как есть (в верхнем регистре).
 */
const QUOTES = /[-_/:]?(USDT|USDC|FDUSD|BUSD|USDE|USD|PERP)$/
const MULT = /^(1000000|100000|10000|1000|100)(?=[A-Z]{2,})/
/**
 * Монеты «×1000» у Hyperliquid (kPEPE = 1000 PEPE). В дневнике пара записана заглавными (KPEPEUSDC), строчной k уже нет,
 * поэтому — по списку: иначе отрезали бы K у настоящих монет (KAVA, KAS, KAITO). Тот же список — в SQL (coin_symbol, 0043).
 */
export const K_COINS = /^K(PEPE|SHIB|BONK|FLOKI|LUNC|NEIRO|DOGS)$/
/**
 * Опцион: Bybit — BTC-27DEC24-100000-C, ETH-3JAN25-3500-P-USDT (без котировки — расчёт в USDC);
 * Binance — BTC-241227-100000-C (дата ГГММДД, расчёт в USDT)
 */
export const OPTION_SYMBOL = /^([A-Z0-9]+)-(\d{1,2}[A-Z]{3}\d{2}|\d{6})-([\d.]+)-([CP])(?:-(USDT|USDC))?$/

/** срочный фьючерс: BTCUSDT-26DEC25 (Bybit), BTCUSDT-261225 (OKX) — дата в конце отрезается */
const DATED = /-(\d{6}|\d{1,2}[A-Z]{3}\d{2})$/

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

/** Дата опциона из тикера: 27DEC24 / 241227 → { y, m (0…11), d }; null — не дата */
export function optionDate(code: string): { y: number; m: number; d: number } | null {
  const a = /^(\d{1,2})([A-Z]{3})(\d{2})$/.exec(code)
  if (a) {
    const m = MONTHS.indexOf(a[2])
    return m >= 0 ? { y: 2000 + Number(a[3]), m, d: Number(a[1]) } : null
  }
  const b = /^(\d{2})(\d{2})(\d{2})$/.exec(code)
  if (b && Number(b[2]) >= 1 && Number(b[2]) <= 12) return { y: 2000 + Number(b[1]), m: Number(b[2]) - 1, d: Number(b[3]) }
  return null
}

/** Дата опциона одним видом для плашки: 241227 → 27DEC24 (как у Bybit) */
export function optionDateLabel(code: string): string {
  const d = optionDate(code)
  return d ? `${d.d}${MONTHS[d.m]}${String(d.y % 100).padStart(2, '0')}` : code
}

export function baseCoin(symbol: string): string {
  let s = symbol.trim().toUpperCase()
  if (!s) return s
  const opt = OPTION_SYMBOL.exec(s)
  if (opt) s = opt[1]
  s = s.replace(/-SWAP$/, '').replace(DATED, '').replace(/[-_/]?PERP$/, '')
  // не отрезаем котировку, если от тикера ничего не останется (USDT → USDT)
  const cut = s.replace(QUOTES, '').replace(/[-_/:]$/, '')
  if (cut) s = cut
  // kPEPE у Hyperliquid: строчная k в исходной записи — или заглавная у монет из списка
  if (/^k[A-Z]{2,}/.test(symbol.trim()) || K_COINS.test(s)) s = s.slice(1)
  else s = s.replace(MULT, '')
  // множитель в конце (Bybit SHIB1000USDT)
  s = s.replace(/^([A-Z]{2,})(1000000|1000)$/, '$1')
  return s
}

/**
 * Тикер биржи → тикер монеты в нашей базе (coins.symbol, CoinGecko), когда они расходятся (проверка 28.11.2026 по всем сделкам и портфелям):
 * TON — CoinGecko переименовал Toncoin в GRAM, а биржи торгуют TONUSDT; PUMPFUN — у Bybit, у CoinGecko PUMP.
 * Этот же список — в SQL (public.trade_coin_symbol, 0027): сервер цен ищет монеты из сделок по тем же правилам.
 */
export const COIN_ALIAS: Record<string, string> = { TON: 'GRAM', PUMPFUN: 'PUMP' }

/** Монета с биржи → наша: обёртки Hyperliquid (UBTC → BTC) и расхождения тикеров. Один список для балансов и для истории покупок */
export const ASSET_ALIAS: Record<string, string> = { UBTC: 'BTC', UETH: 'ETH', USOL: 'SOL', USDT0: 'USDT', ...COIN_ALIAS }

/** Под какими тикерами монету торгуют на биржах: GRAM → GRAM и TON (историю сделок спрашиваем по паре — нужен тикер биржи) */
export const exchangeTickers = (coin: string): string[] => [coin, ...Object.keys(COIN_ALIAS).filter((k) => COIN_ALIAS[k] === coin)]

/** ключ монеты в базе (для логотипа, цвета, цены): BTCUSDT → BTC, TONUSDT → GRAM */
export function coinKey(symbol: string): string {
  const b = baseCoin(symbol)
  return COIN_ALIAS[b] ?? b
}

const QUOTE_ONLY = /(?:^|[-_/:])?(USDT|USDC|FDUSD|BUSD|USDE|USD)$/
/**
 * Котировка пары (владелец 28.11.2026: «а USDT где потерял? где иконки USDT, USDC?»): BTCUSDT → USDT, ETH-USDT-SWAP → USDT,
 * HYPEUSDC → USDC, SOL/USD → USD. Котировки нет (XAUT, HYPE-PERP) или тикер сам стейблкоин (USDT) — null.
 */
export function quoteCoin(symbol: string): string | null {
  const t = symbol.trim().toUpperCase()
  const opt = OPTION_SYMBOL.exec(t)
  const s = t.replace(/-SWAP$/, '').replace(DATED, '').replace(/[-_/]?PERP$/, '')
  if (opt) return opt[5] ?? (/^\d{6}$/.test(opt[2]) ? 'USDT' : 'USDC')
  const m = QUOTE_ONLY.exec(s)
  if (!m) return null
  // сам стейблкоин без пары (USDT) — не «USDT / USDT»
  if (s === m[1] || s.replace(/[-_/:]$/, '') === m[1]) return null
  return m[1]
}

