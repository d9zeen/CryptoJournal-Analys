/**
 * Общее для бирж с ключом API (BingX, OKX, Bitget, Binance; Bybit — свой модуль bybit.ts).
 * Модуль биржи получает `call` — подписанный запрос «только чтение» (в браузере — через exchange-proxy, на сервере — напрямую)
 * и отдаёт закрытые сделки. Ошибки биржи — ExchangeError с понятным кодом (тексты — connections.errors в i18n).
 */
import type { ImportedTrade } from '@/lib/import/types'

/** Подписанный GET к бирже; ответ — JSON биржи как есть (в том числе с ошибкой) */
export type CexCall = (path: string, params: Record<string, string | number>) => Promise<unknown>

/** KEY_… останавливает автосинхронизацию, пока человек не поправит ключ; временный отказ биржи — RATE_LIMIT или EXCHANGE_DOWN */
export type ExchangeErrorKind = 'KEY_INVALID' | 'KEY_NO_PERMISSION' | 'KEY_IP' | 'RATE_LIMIT' | 'EXCHANGE_DOWN' | 'EXCHANGE'

export class ExchangeError extends Error {
  constructor(
    public kind: ExchangeErrorKind,
    public detail: string,
  ) {
    super(detail)
  }
}

/** uid — номер аккаунта на бирже: один аккаунт — одно подключение (0025; нет у биржи такого — не передаём) */
export type KeyInfo = { readOnly: boolean; expiresAt?: string | null; uid?: string | null }

/** error — биржа отказала посередине: загруженное всё равно записываем, ошибку показываем, курсор не двигаем (cursor: null) */
export type FetchedTrades = { trades: ImportedTrade[]; cursor: number | null; error?: ExchangeError }

export type CexModule = {
  /** первая синхронизация — за столько дней (сколько хранит биржа) */
  historyDays: number
  /** следующая синхронизация — с запасом назад от прошлой (биржа может отдать закрытие позже) */
  overlapMs: number
  /** ключ рабочий и только для чтения */
  check: (call: CexCall) => Promise<KeyInfo>
  /** закрытые сделки с from по to (мс) и с какого места продолжить (null — с того же) */
  fetch: (call: CexCall, from: number, to: number, fetchFn?: typeof fetch) => Promise<FetchedTrades>
}

export const DAY = 86_400_000

/** Номер аккаунта биржи → строка (0 / пусто / мусор — null) */
export const uidOf = (v: unknown): string | null => {
  const s = typeof v === 'number' || typeof v === 'string' ? String(v).trim() : ''
  return s && s !== '0' && s.length <= 64 ? s : null
}

/** Число из строки биржи; пусто / мусор — null */
export const num = (v: unknown): number | null => {
  if (v === undefined || v === null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** Отрезок [from, to] → окна не длиннее size */
export function windows(from: number, to: number, size: number): [number, number][] {
  const out: [number, number][] = []
  for (let s = from; s < to; s += size) out.push([s, Math.min(s + size - 1, to)])
  return out
}

/** Задачи по `parallel` одновременно (биржи ограничивают число запросов в секунду) */
export async function inBatches<T>(items: T[], parallel: number, fn: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += parallel) await Promise.all(items.slice(i, i + parallel).map(fn))
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Не больше `perSecond` запросов за любую секунду — для бирж, которые за превышение блокируют (BingX — на 5 минут) */
export function paced(call: CexCall, perSecond: number, wait = sleep, now = Date.now): CexCall {
  const starts: number[] = []
  let queue: Promise<unknown> = Promise.resolve()
  return (path, params) => {
    const turn = queue.then(async () => {
      if (starts.length >= perSecond) {
        const left = starts[starts.length - perSecond] + 1000 - now()
        if (left > 0) await wait(left)
      }
      starts.push(now())
    })
    queue = turn
    return turn.then(() => call(path, params))
  }
}

/** Не больше `perMinute` «веса» за любую минуту (Binance): лёгкая синхронизация идёт без пауз, тяжёлая — ждёт, пока освободится место */
export function weighted(call: CexCall, perMinute: number, weightOf: (path: string) => number, wait = sleep, now = Date.now): CexCall {
  const spent: { at: number; w: number }[] = []
  let queue: Promise<unknown> = Promise.resolve()
  return (path, params) => {
    const w = weightOf(path)
    const turn = queue.then(async () => {
      for (;;) {
        const t = now()
        while (spent.length && spent[0].at <= t - 60_000) spent.shift()
        if (!spent.length || spent.reduce((s, x) => s + x.w, 0) + w <= perMinute) break
        await wait(spent[0].at + 60_000 - t)
      }
      spent.push({ at: now(), w })
    })
    queue = turn
    return turn.then(() => call(path, params))
  }
}

/** BTC-USDT, BTC-USDT-SWAP, BTC_USDT → BTCUSDT (как у Bybit) */
export const plainSymbol = (s: string) =>
  s
    .toUpperCase()
    .replace(/-SWAP$/, '')
    .replace(/[-_/]/g, '')

export const clampLeverage = (v: number | null) => Math.min(1000, Math.max(1, v && v > 0 ? v : 1))
