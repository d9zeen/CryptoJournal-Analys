/**
 * Что показать про старые сделки (lib/calc/lateTrades.ts) в окошке угла и до какой записи человек это уже видел.
 * Висит, пока не закроют или не откроют сделки: сумма в «Статистике» изменилась — объяснение не должно пропасть само.
 */
import { useSyncExternalStore } from 'react'
import type { Late } from './calc/lateTrades'

/** Без отметки «видел» смотрим не дальше недели назад */
export const LATE_WINDOW_MS = 7 * 24 * 3600_000
const key = (userId: string) => `cj-late-seen:${userId}`

let shown: { userId: string; late: Late } | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

/** Записанное после этого момента человек ещё не видел */
export function lateSince(userId: string, now = Date.now()): string {
  const from = new Date(now - LATE_WINDOW_MS).toISOString()
  let seen: string | null = null
  try {
    seen = localStorage.getItem(key(userId))
  } catch {
    /* хранилище закрыто — покажем ещё раз */
  }
  return seen && Date.parse(seen) > Date.parse(from) ? seen : from
}

export function setLate(userId: string, late: Late | null): void {
  // закрыли, а данные в кэше ещё прежние (сменили язык — всё нарисовано заново) — второй раз не показываем
  const next = late && Date.parse(late.until) > Date.parse(lateSince(userId)) ? { userId, late } : null
  if (!next && !shown) return
  shown = next
  emit()
}

/** Закрыли или открыли сделки — больше об этих не говорим */
export function dismissLate(): void {
  if (!shown) return
  try {
    localStorage.setItem(key(shown.userId), shown.late.until)
  } catch {
    /* хранилище закрыто — до перезагрузки всё равно спрячем */
  }
  shown = null
  emit()
}

export function useLate(): Late | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => void listeners.delete(cb)
    },
    () => shown?.late ?? null,
  )
}
