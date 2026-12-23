/**
 * «Вернуть удалённое» (владелец 23.12.2026: «10 секунд висит полоска „Удалено“ с кнопкой „Вернуть“, как в почте»).
 * Удалённая сделка 10 секунд только спрятана на сайте (useTrades / useTrade её пропускают), в базе она цела — поэтому «Вернуть»
 * возвращает всё: теги, свои группы, заметку, скриншоты. Прошло 10 секунд — удаляем по-настоящему.
 * Закрыли вкладку, обновили страницу или вышли раньше — сделка осталась. Синхронизация за эти секунды двойника не запишет:
 * сделка ещё в базе, а после удаления её помнит deleted_trades (0042).
 */
import { useSyncExternalStore } from 'react'
import type { TradeWithTags } from '@/types/db'

/** Сколько можно вернуть */
export const UNDO_MS = 10_000

export type DoomedTrade = Pick<TradeWithTags, 'id' | 'symbol' | 'title' | 'screenshot_path' | 'trade_screenshots'>
/** Удалить по-настоящему; onGone — что уже удалено (сбой посреди пачки: вернуть в список надо только остаток) */
type Remove = (trades: DoomedTrade[], onGone: (ids: string[]) => void) => Promise<void>

export type PendingDelete = {
  key: number
  trades: DoomedTrade[]
  /** Date.now() последнего нажатия «Удалить» — от него идёт полоска времени */
  since: number
  /** waiting — ещё можно вернуть; failed — база не удалила, сделки снова в списке; error — причина */
  status: 'waiting' | 'failed'
  error?: unknown
}
type Entry = PendingDelete & { remove: Remove; timer?: ReturnType<typeof setTimeout> }

let entries: Entry[] = []
/** что спрятано: ждёт удаления, удаляется или уже удалено (старые списки в памяти её не покажут) */
let hidden: ReadonlySet<string> = new Set()
/** идущие сейчас удаления */
let running: Promise<void>[] = []
let nextKey = 1
/** вышли из аккаунта — ответы прежних удалений уже ни на что не влияют */
let session = 0
const listeners = new Set<() => void>()
const waiters = new Set<() => void>()

function change(next: Entry[], hide: string[] = [], show: string[] = []) {
  entries = next
  if (hide.length || show.length) {
    const ids = new Set(hidden)
    for (const id of hide) ids.add(id)
    for (const id of show) ids.delete(id)
    hidden = ids
  }
  for (const l of listeners) l()
  if (!busy()) {
    for (const w of waiters) w()
    waiters.clear()
  }
}

const busy = () => running.length > 0 || entries.some((e) => e.status === 'waiting')
const idsOf = (e: Entry) => e.trades.map((t) => t.id)

/** «Удалить»: спрятать сразу, удалить через 10 секунд */
export function scheduleDelete(trades: DoomedTrade[], remove: Remove) {
  if (!trades.length) return
  const entry: Entry = { key: nextKey++, trades, since: Date.now(), status: 'waiting', remove }
  entry.timer = setTimeout(() => commit(entry.key), UNDO_MS)
  change([...entries, entry], idsOf(entry))
}

/** «Вернуть»: сделка снова в списке, база ничего не заметила */
export function undoDelete(key: number) {
  const entry = entries.find((e) => e.key === key)
  if (!entry || entry.status !== 'waiting') return
  clearTimeout(entry.timer)
  change(entries.filter((e) => e !== entry), [], idsOf(entry))
}

/** «Повторить» после сбоя: снова прячем и удаляем сразу */
export function retryDelete(key: number) {
  const entry = entries.find((e) => e.key === key && e.status === 'failed')
  if (!entry) return
  change(entries, idsOf(entry))
  commit(key)
}

/** Убрать строку о сбое */
export function dismissDelete(key: number) {
  change(entries.filter((e) => e.key !== key || e.status !== 'failed'))
}

function commit(key: number) {
  const entry = entries.find((e) => e.key === key)
  if (!entry) return
  const mine = session
  const gone = new Set<string>()
  const job = entry
    .remove(entry.trades, (ids) => ids.forEach((id) => gone.add(id)))
    .then(() => null)
    .catch((error: unknown) => {
      const left = entry.trades.filter((t) => !gone.has(t.id))
      return left.length ? { ...entry, trades: left, status: 'failed' as const, error, timer: undefined } : null
    })
    .then((failed) => {
      running = running.filter((r) => r !== job)
      if (mine !== session) return
      change(failed ? [...entries, failed] : entries, [], failed ? idsOf(failed) : [])
    })
  running.push(job)
  // полоски больше нет, а сделка остаётся спрятанной
  change(entries.filter((e) => e !== entry))
}

/** Вышли из аккаунта или вошёл другой человек: ничего не удаляем, всё забываем */
export function dropPendingDeletes() {
  for (const e of entries) clearTimeout(e.timer)
  session++
  running = []
  change([], [], [...hidden])
}

/**
 * Дождаться, пока решится судьба удалённого (вернули или удалили — не дольше 10 секунд). Нужно загрузке файла: спрятанная сделка
 * ещё в базе и сошла бы за «уже есть», а через секунду её бы не стало.
 */
export const pendingDeletesSettled = (): Promise<void> => (busy() ? new Promise((done) => waiters.add(done)) : Promise.resolve())
export const hasPendingDeletes = busy

/** Спрятана ли сделка — вне React (выгрузка CSV) */
export const isTradeHidden = (id: string) => hidden.has(id)

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}
export const useHiddenTrades = () => useSyncExternalStore(subscribe, () => hidden)
export const usePendingDeletes = (): PendingDelete[] => useSyncExternalStore(subscribe, () => entries)
