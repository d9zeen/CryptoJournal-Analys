/**
 * BingX (бессрочные USDT / USDC) → сделки. Источник — /openApi/swap/v1/trade/positionHistory (закрытые позиции).
 * Пара, startTs и endTs обязательны, за раз — не больше 90 дней. До 23.12.2026 спрашивали v2 со startTime / endTime:
 * так в чужих рабочих программах и в CCXT не делают — на своём счёте не проверено (BingX никто ещё не подключал).
 * BingX отдаёт историю только по одной паре — список пар берём из движения средств (/openApi/swap/v2/user/income,
 * записи REALIZED_PNL: пара, в которой что-то закрывалось). Глубина — 90 дней.
 */
import { round, type Side } from '@/lib/calc/trade'
import type { ImportedTrade } from '@/lib/import/types'
import { DAY, ExchangeError, clampLeverage, inBatches, num, paced, plainSymbol, windows, type CexCall, type CexModule, type FetchedTrades, type KeyInfo } from './cex'

export type BingxPosition = {
  positionId: string
  symbol: string // BTC-USDT
  positionSide: string // LONG / SHORT
  openTime: number | string
  updateTime?: number | string
  closeTime?: number | string
  avgPrice: string
  avgClosePrice: string
  realisedProfit?: string
  realizedProfit?: string // так в документации; в ответах API — realisedProfit
  netProfit: string
  positionAmt?: string
  closePositionAmt?: string
  leverage?: number | string
  closeAllPositions?: boolean
  positionCommission?: string
  totalFunding?: string
}

type BingxReply<T> = { code: number; msg?: string; data?: T }

function bingxError(r: { code?: number; msg?: string } | null): ExchangeError {
  const code = Number(r?.code ?? -1)
  const detail = `${code}: ${r?.msg ?? ''}`
  // 100421 — время запроса разошлось с часами биржи: сбой на миг, ключ ни при чём
  if (code === 100421) return new ExchangeError('EXCHANGE_DOWN', detail)
  if ([100001, 100412, 100413].includes(code)) return new ExchangeError('KEY_INVALID', detail)
  if (code === 100419) return new ExchangeError('KEY_IP', detail)
  if (code === 100004) return new ExchangeError('KEY_NO_PERMISSION', detail)
  if (code === 100410 || code === 109429) return new ExchangeError('RATE_LIMIT', detail)
  return new ExchangeError('EXCHANGE', detail)
}

export async function bingxGet<T>(call: CexCall, path: string, params: Record<string, string | number>): Promise<T> {
  const r = (await call(path, params)) as BingxReply<T> | null
  if (!r || (r.code !== undefined && r.code !== 0)) throw bingxError(r)
  return (r.data ?? r) as T
}

/**
 * Одна закрытая позиция → сделка. Количество монет считаем из валового PnL и цен:
 * поле positionAmt у BingX бывает в контрактах, а realisedProfit = (выход − вход) × количество — точно.
 */
export function bingxPositionToTrade(p: BingxPosition): ImportedTrade | null {
  if (p.closeAllPositions === false) return null
  const entry = num(p.avgPrice)
  const exit = num(p.avgClosePrice)
  const gross = num(p.realisedProfit ?? p.realizedProfit)
  const net = num(p.netProfit)
  const opened = num(p.openTime)
  const closed = num(p.updateTime) || num(p.closeTime)
  if (!entry || !exit || entry <= 0 || exit <= 0 || gross === null || net === null || !closed) return null
  const side: Side = String(p.positionSide).toUpperCase() === 'SHORT' ? 'short' : 'long'
  const move = side === 'long' ? exit - entry : entry - exit
  const qty = Math.abs(move) / entry > 1e-7 && gross !== 0 ? gross / move : num(p.closePositionAmt ?? p.positionAmt)
  if (!qty || qty <= 0) return null
  return {
    exchange: 'bingx',
    market_type: 'linear',
    symbol: plainSymbol(p.symbol),
    side,
    entry_at: new Date(opened ?? closed).toISOString(),
    exit_at: new Date(closed).toISOString(),
    entry_price: entry,
    exit_price: exit,
    size_usd: round(qty * entry, 8),
    leverage: clampLeverage(num(p.leverage)),
    fee: round(Math.abs(num(p.positionCommission) ?? 0), 8),
    funding: round(num(p.totalFunding) ?? 0, 8),
    pnl: round(net, 8),
    pnl_manual: false,
    external_id: `bx:${p.positionId}`,
  }
}

/** Ключ: только право «Чтение» (2). 1 — спот, 3 — фьючерсы, 4 — переводы, 5 — вывод, 7 — переводы субаккаунтов */
export async function checkBingxKey(call: CexCall): Promise<KeyInfo> {
  const d = await bingxGet<{ permissions?: number[] }>(call, '/openApi/v1/account/apiPermissions', {})
  const perms = (d?.permissions ?? []).map(Number)
  return { readOnly: perms.length > 0 && perms.every((p) => p === 2) }
}

const INCOME_WINDOW = 7 * DAY
const HISTORY_WINDOW = 89 * DAY
const PAGE = 100

/** Пары, в которых с from по to что-то закрывалось (USDT- и USDC-контракты) */
export async function bingxSymbols(call: CexCall, from: number, to: number): Promise<string[]> {
  const found = new Set<string>()
  const jobs = (['USDT', 'USDC'] as const).flatMap((currency) => windows(from, to, INCOME_WINDOW).map((w) => ({ currency, w })))
  const load = async (currency: string, start: number, end: number): Promise<void> => {
    const rows = await bingxGet<{ symbol?: string }[]>(call, '/openApi/swap/v2/user/income', { currency, incomeType: 'REALIZED_PNL', startTime: start, endTime: end, limit: 1000 })
    const list = Array.isArray(rows) ? rows : []
    for (const r of list) if (r.symbol) found.add(r.symbol)
    // полная страница — в окне больше 1000 записей: берём его половинами, иначе часть пар потеряется
    if (list.length >= 1000 && end - start > 60_000) {
      const mid = start + Math.floor((end - start) / 2)
      await load(currency, start, mid)
      await load(currency, mid + 1, end)
    }
  }
  await inBatches(jobs, 3, ({ currency, w }) => load(currency, w[0], w[1]))
  return [...found].sort()
}

/** BingX: 5 запросов в секунду на аккаунт, за превышение — отказ на 5 минут. Берём с запасом: рядом может идти «Портфель» */
const PER_SECOND = 4

/**
 * Закрытые позиции с from по to. Упёрлись в лимит посередине — отдаём, что успели, вместе с ошибкой:
 * runSync их запишет и покажет ошибку, а курсор останется на месте — следующая попытка дозагрузит остальное.
 */
export async function fetchBingxTrades(raw: CexCall, from: number, to: number): Promise<FetchedTrades> {
  const call = paced(raw, PER_SECOND)
  const symbols = await bingxSymbols(call, from, to)
  const out = new Map<string, ImportedTrade>()
  const seen = new Set<string>()
  const jobs = symbols.flatMap((symbol) => windows(from, to, HISTORY_WINDOW).map((w) => ({ symbol, w })))
  const loadPair = async ({ symbol, w }: (typeof jobs)[number]) => {
    for (let pageIndex = 0; pageIndex < 50; pageIndex++) {
      const d = await bingxGet<{ positionHistory?: BingxPosition[] } | BingxPosition[]>(call, '/openApi/swap/v1/trade/positionHistory', {
        symbol,
        currency: symbol.endsWith('-USDC') ? 'USDC' : 'USDT',
        startTs: w[0],
        endTs: w[1],
        pageIndex,
        pageSize: PAGE,
      }).catch((e: unknown) => {
        // нулевую страницу не приняли — счёт с единицы
        if (pageIndex === 0 && e instanceof ExchangeError && /page/i.test(e.detail)) return []
        throw e
      })
      const list = Array.isArray(d) ? d : (d?.positionHistory ?? [])
      let fresh = 0
      for (const p of list) {
        if (seen.has(p.positionId)) continue
        seen.add(p.positionId)
        fresh++
        const t = bingxPositionToTrade(p)
        if (t) out.set(t.external_id, t)
      }
      // счёт страниц — с нуля или с единицы, документация и живые ответы расходятся: пустую нулевую и повтор в первой переживаем.
      // дальше страница неполная или ничего нового — конец
      if (pageIndex === 0 ? list.length > 0 && list.length < PAGE : list.length < PAGE || (fresh === 0 && pageIndex > 1)) break
    }
  }
  try {
    await inBatches(jobs, 3, loadPair)
  } catch (e) {
    if (e instanceof ExchangeError && (e.kind === 'RATE_LIMIT' || e.kind === 'EXCHANGE_DOWN')) return { trades: [...out.values()], cursor: null, error: e }
    throw e
  }
  return { trades: [...out.values()], cursor: to }
}

export const bingxModule: CexModule = {
  historyDays: 90,
  overlapMs: 2 * DAY,
  check: checkBingxKey,
  fetch: fetchBingxTrades,
}
