/**
 * OKX API v5 → сделки. Источник — /api/v5/account/positions-history (закрытые позиции за 3 месяца):
 * одна запись = одна позиция с ценами входа / выхода, PnL, комиссиями и фандингом от биржи.
 * Размер — в контрактах: стоимость контракта (ctVal) берём из списка инструментов (/api/v5/public/instruments).
 * Бессрочные (SWAP) и срочные (FUTURES, BTC-USDT-261225) контракты. У истёкшего срочного контракта в списке инструментов уже нет —
 * стоимость контракта берём у бессрочного той же пары (BTC-USDT-SWAP: у OKX они одинаковые).
 * Контракт сняли с торгов — в списках его нет вовсе: тогда количество считаем по PnL и ценам (23.12.2026, раньше такая сделка терялась).
 * X-Perps (Европа, BTC-USD_UM_XPERP-310404) биржа числит срочными, но это обычный бессрочный за доллары — BTCUSD без даты.
 * Опционы OKX — расчёт в монете (BTC-USD), без цены монеты в долларах их не перевести — пока не берём.
 * Регион ключа (общий, Европа, США) подбирает подпись (callExchange).
 */
import { round, type MarketType, type Side } from '@/lib/calc/trade'
import type { ImportedTrade } from '@/lib/import/types'
import { DAY, ExchangeError, clampLeverage, num, plainSymbol, uidOf, type CexCall, type CexModule, type KeyInfo } from './cex'

export type OkxPosition = {
  instId: string // BTC-USDT-SWAP, BTC-USDT-261225
  instType?: string // SWAP / FUTURES
  posId: string
  direction: string // long / short
  type: string // 1 — частично, 2 — полностью, 3 — ликвидация, 4 — частичная ликвидация, 5 — ADL
  openAvgPx: string
  closeAvgPx: string
  closeTotalPos: string // в контрактах
  realizedPnl: string // = pnl + fee + fundingFee + liqPenalty + settledPnl
  /** валовый PnL закрытия */
  pnl?: string
  /** срочные на общей марже: openAvgPx после ежедневного расчёта — уже не цена входа; настоящая — здесь, рассчитанное — в settledPnl */
  nonSettleAvgPx?: string
  settledPnl?: string
  fee: string // отрицательная — заплачено
  fundingFee: string
  liqPenalty?: string
  lever: string
  cTime: string
  uTime: string
}

export type OkxInstrument = { instId: string; ctVal: string; ctType: string }

/** Тикер сделки: BTC-USDT-SWAP → BTCUSDT, срочный BTC-USDT-261225 → BTCUSDT-261225 (дата остаётся — иначе не отличить от бессрочного) */
export function okxSymbol(instId: string): string {
  const id = instId.toUpperCase().replace(/_UM_XPERP-\d{6}$/, '').replace(/_UM(?=-|$)/, '')
  const m = /^(.+)-(\d{6})$/.exec(id)
  return m ? `${plainSymbol(m[1])}-${m[2]}` : plainSymbol(id)
}

/** Инструмент позиции: свой; срочный истёкший — бессрочный той же пары (BTC-USDT-261225 → BTC-USDT-SWAP) или соседний срок */
export function okxInstrumentFor(instId: string, instruments: Map<string, OkxInstrument>): OkxInstrument | undefined {
  const own = instruments.get(instId)
  if (own) return own
  const m = /^([A-Z0-9]+-[A-Z0-9_]+)-\d{6}$/.exec(instId)
  if (!m) return undefined
  const family = `${m[1]}-`
  return instruments.get(`${family}SWAP`) ?? [...instruments.values()].find((i) => i.instId.startsWith(family) && /^\d{6}$/.test(i.instId.slice(family.length)))
}

type OkxReply<T> = { code: string; msg: string; data?: T[] }

function okxError(r: { code?: string; msg?: string } | null): ExchangeError {
  const code = String(r?.code ?? '')
  const detail = `${code}: ${r?.msg ?? ''}`
  if (['50100', '50101', '50105', '50111', '50113', '50119'].includes(code)) return new ExchangeError('KEY_INVALID', detail)
  if (code === '50110') return new ExchangeError('KEY_IP', detail)
  if (code === '50120' || code === '50030') return new ExchangeError('KEY_NO_PERMISSION', detail)
  if (code === '50011' || code === '50061') return new ExchangeError('RATE_LIMIT', detail)
  return new ExchangeError('EXCHANGE', detail)
}

export async function okxGet<T>(call: CexCall, path: string, params: Record<string, string | number>): Promise<T[]> {
  const r = (await call(path, params)) as OkxReply<T> | null
  if (!r || r.code !== '0') throw okxError(r)
  return r.data ?? []
}

/**
 * Полностью закрытые: 2 — закрыта целиком, 3 — ликвидация, 6 — ADL целиком. Частичные (1, 4 — часть ликвидирована, 5 — ADL не до конца)
 * придут позже целой позицией с тем же posId — записать их раньше нельзя: итог отсеялся бы как дубль (проверка 21.12.2026)
 */
const FULL = new Set(['2', '3', '6'])

/** Одна закрытая позиция OKX → сделка (null — неполная запись или размер никак не узнать) */
export function okxPositionToTrade(p: OkxPosition, inst: OkxInstrument | undefined): ImportedTrade | null {
  if (!FULL.has(p.type)) return null
  const entry = num(p.nonSettleAvgPx) || num(p.openAvgPx)
  const exit = num(p.closeAvgPx)
  const contracts = num(p.closeTotalPos)
  const ctVal = num(inst?.ctVal)
  const pnlRaw = num(p.realizedPnl)
  const opened = num(p.cTime)
  const closed = num(p.uTime)
  if (!entry || !exit || entry <= 0 || exit <= 0 || !contracts || contracts <= 0 || pnlRaw === null || !closed) return null
  const market: MarketType = (inst ? inst.ctType === 'inverse' : /-USD-(SWAP|\d{6})$/.test(p.instId)) ? 'inverse' : 'linear'
  const side: Side = p.direction === 'short' ? 'short' : 'long'
  // linear: контракт = ctVal монет, PnL в USDT / USDC; inverse: контракт = ctVal долларов, PnL в монете
  let size = market === 'inverse' ? contracts * (ctVal ?? 0) : contracts * (ctVal ?? 0) * entry
  if (!ctVal) {
    // стоимость контракта неизвестна: PnL = размер × движение цены (у инверсных — в монете)
    const move = (side === 'long' ? 1 : -1) * (market === 'inverse' ? 1 / entry - 1 / exit : exit / entry - 1)
    size = ((num(p.pnl) ?? 0) + (num(p.settledPnl) ?? 0)) / move
    if (!(size > 0) || !Number.isFinite(size)) return null
  }
  const toUsd = (v: number) => (market === 'inverse' ? v * exit : v)
  return {
    exchange: 'okx',
    market_type: market,
    symbol: okxSymbol(p.instId),
    side,
    entry_at: new Date(opened ?? closed).toISOString(),
    exit_at: new Date(closed).toISOString(),
    entry_price: entry,
    exit_price: exit,
    size_usd: round(size, 8),
    leverage: clampLeverage(num(p.lever)),
    fee: round(toUsd(Math.abs(num(p.fee) ?? 0) + Math.abs(num(p.liqPenalty) ?? 0)), 8),
    funding: round(toUsd(num(p.fundingFee) ?? 0), 8),
    pnl: round(toUsd(pnlRaw), 8),
    pnl_manual: false,
    external_id: `okx:${p.posId}:${p.cTime}`,
  }
}

/** Ключ: права только «Чтение» (perm = read_only; trade / withdraw — отказ) */
export async function checkOkxKey(call: CexCall): Promise<KeyInfo> {
  const [cfg] = await okxGet<{ perm?: string; uid?: string; mainUid?: string }>(call, '/api/v5/account/config', {})
  const perms = (cfg?.perm ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  return { readOnly: perms.length > 0 && perms.every((p) => p === 'read_only'), uid: uidOf(cfg?.uid) }
}

const PAGE = 100

/** Закрытые позиции с from по to: страницы по 100 от новых к старым (after = uTime последней) */
export async function fetchOkxTrades(call: CexCall, from: number, to: number): Promise<ImportedTrade[]> {
  const swaps = await okxGet<OkxInstrument>(call, '/api/v5/public/instruments', { instType: 'SWAP' })
  // срочные: список не ответил — не беда, стоимость контракта возьмём у бессрочного
  const futures = await okxGet<OkxInstrument>(call, '/api/v5/public/instruments', { instType: 'FUTURES' }).catch(() => [] as OkxInstrument[])
  const instruments = new Map([...swaps, ...futures].map((i) => [i.instId, i]))
  const out: ImportedTrade[] = []
  for (const instType of ['SWAP', 'FUTURES'] as const) {
    let after = String(to)
    for (let page = 0; page < 200; page++) {
      let list: OkxPosition[]
      try {
        list = await okxGet<OkxPosition>(call, '/api/v5/account/positions-history', { instType, limit: PAGE, after })
      } catch (e) {
        // срочные не ответили — бессрочные уже есть, не роняем синхронизацию
        if (instType === 'FUTURES') break
        throw e
      }
      for (const p of list) {
        const t = (num(p.uTime) ?? 0) >= from ? okxPositionToTrade(p, okxInstrumentFor(p.instId, instruments)) : null
        if (t) out.push(t)
      }
      const oldest = Math.min(...list.map((p) => num(p.uTime) ?? Infinity))
      if (list.length < PAGE || !Number.isFinite(oldest) || oldest < from || String(oldest) === after) break
      after = String(oldest)
    }
  }
  return out
}

export const okxModule: CexModule = {
  historyDays: 90,
  overlapMs: 2 * DAY,
  check: checkOkxKey,
  fetch: async (call, from, to) => ({ trades: await fetchOkxTrades(call, from, to), cursor: to }),
}
