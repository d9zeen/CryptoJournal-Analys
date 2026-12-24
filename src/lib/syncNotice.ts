/**
 * Что показать про сделки с биржи (lib/calc/syncNews.ts) в окошке угла и до какой записи человек это уже видел.
 *  - «Добавлены старые сделки» висит, пока не закроют или не откроют сделки: сумма в «Статистике» изменилась — объяснение не должно пропасть само;
 *  - «Новая сделка» уходит сама (ActivityToast), но помнит, что её видели: после перезагрузки не вернётся.
 * Отметки — в этом браузере, у каждого аккаунта свои.
 */
import { useSyncExternalStore } from 'react'
import type { SyncNews } from './calc/syncNews'

/** Старые сделки без отметки «видел» ищем не дальше недели назад */
export const LATE_WINDOW_MS = 7 * 24 * 3600_000
const PREFIX = { late: 'cj-late-seen:', fresh: 'cj-new-seen:' } as const

/** хранилище закрыто — помним до перезагрузки */
const memory = new Map<string, string>()
function read(key: string): string | null {
  try {
    return localStorage.getItem(key) ?? memory.get(key) ?? null
  } catch {
    return memory.get(key) ?? null
  }
}
function write(key: string, value: string) {
  memory.set(key, value)
  try {
    localStorage.setItem(key, value)
  } catch {
    /* хранилище закрыто — осталось в памяти */
  }
}

let shown: ({ userId: string } & SyncNews) | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

/** Старые сделки, записанные после этого момента, человек ещё не видел */
export function lateSince(userId: string, now = Date.now()): string {
  const from = new Date(now - LATE_WINDOW_MS).toISOString()
  const seen = read(PREFIX.late + userId)
  return seen && Date.parse(seen) > Date.parse(from) ? seen : from
}

/** Новые сделки, записанные после этого момента, человек ещё не видел; null — отметки нет: он тут впервые, всё записанное для него не новость */
export const freshSince = (userId: string): string | null => read(PREFIX.fresh + userId)
export const markFreshSeen = (userId: string, until: string) => write(PREFIX.fresh + userId, until)

/** Без того, что уже закрыли: данные в кэше могли остаться прежними (сменили язык, закрыли окошко в соседней вкладке) */
function unseen(userId: string, { late, fresh }: SyncNews): SyncNews {
  const from = freshSince(userId)
  return {
    late: late && Date.parse(late.until) > Date.parse(lateSince(userId)) ? late : null,
    fresh: fresh && (!from || Date.parse(fresh.until) > Date.parse(from)) ? fresh : null,
  }
}

export function setNews(userId: string, news: SyncNews): void {
  const next = unseen(userId, news)
  if (!next.late && !next.fresh && !shown) return
  shown = next.late || next.fresh ? { userId, ...next } : null
  emit()
}

/** Закрыли или открыли сделки — больше об этих не говорим */
export function dismissNews(what: 'late' | 'fresh'): void {
  const part = shown?.[what]
  if (!shown || !part) return
  write(PREFIX[what] + shown.userId, part.until)
  const next = { ...shown, [what]: null }
  shown = next.late || next.fresh ? next : null
  emit()
}

function subscribe(l: () => void) {
  listeners.add(l)
  // закрыли в соседней вкладке — уходит и здесь
  const onStorage = (e: StorageEvent) => {
    if (shown && (e.key === PREFIX.late + shown.userId || e.key === PREFIX.fresh + shown.userId)) setNews(shown.userId, shown)
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(l)
    window.removeEventListener('storage', onStorage)
  }
}

/** Только своё: вышли и вошли под другим аккаунтом — чужих сделок в окошке нет */
export function useNews(userId: string | undefined): SyncNews | null {
  const news = useSyncExternalStore(subscribe, () => shown)
  return news && news.userId === userId ? news : null
}
