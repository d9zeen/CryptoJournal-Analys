import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dismissDelete, dropPendingDeletes, hasPendingDeletes, isTradeHidden, pendingDeletesSettled, retryDelete, scheduleDelete, undoDelete, UNDO_MS, type DoomedTrade } from './pendingDelete'

const trade = (id: string): DoomedTrade => ({ id, symbol: 'SOLUSDT', title: null, screenshot_path: null, trade_screenshots: [] })
/** ключи растут подряд: узнаём ключ только что созданной строки по порядку */
let key = 0
const schedule = (ids: string[], remove: Parameters<typeof scheduleDelete>[1]) => {
  scheduleDelete(ids.map(trade), remove)
  return ++key
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  dropPendingDeletes()
  vi.useRealTimers()
})

describe('вернуть удалённое', () => {
  it('10 секунд только спрятана, потом удаляется из базы и больше не показывается', async () => {
    const remove = vi.fn(async () => undefined)
    schedule(['a'], remove)
    expect(isTradeHidden('a')).toBe(true)
    await vi.advanceTimersByTimeAsync(UNDO_MS - 1)
    expect(remove).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(remove).toHaveBeenCalledTimes(1)
    expect(isTradeHidden('a')).toBe(true)
    expect(hasPendingDeletes()).toBe(false)
  })

  it('«Вернуть» — в базу не ходим; соседнее удаление идёт своим чередом', async () => {
    const first = vi.fn(async () => undefined)
    const second = vi.fn(async () => undefined)
    const k = schedule(['a'], first)
    await vi.advanceTimersByTimeAsync(4000)
    schedule(['b', 'c'], second)
    undoDelete(k)
    expect([isTradeHidden('a'), isTradeHidden('b'), isTradeHidden('c')]).toEqual([false, true, true])
    await vi.advanceTimersByTimeAsync(UNDO_MS)
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('сбой посреди пачки: удалённые спрятаны, остальные снова видны, «Повторить» — только остаток', async () => {
    const remove = vi.fn<Parameters<typeof scheduleDelete>[1]>(async (_trades, onGone) => {
      onGone(['a'])
      throw new Error('нет связи')
    })
    const k = schedule(['a', 'b'], remove)
    await vi.advanceTimersByTimeAsync(UNDO_MS)
    expect([isTradeHidden('a'), isTradeHidden('b')]).toEqual([true, false])

    remove.mockImplementation(async () => undefined)
    retryDelete(k)
    expect(isTradeHidden('b')).toBe(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(remove.mock.lastCall?.[0].map((t) => t.id)).toEqual(['b'])
    expect(isTradeHidden('b')).toBe(true)
  })

  it('строку о сбое можно закрыть — сделка остаётся', async () => {
    const k = schedule(['a'], async () => Promise.reject(new Error('нет связи')))
    await vi.advanceTimersByTimeAsync(UNDO_MS)
    dismissDelete(k)
    expect(isTradeHidden('a')).toBe(false)
    expect(hasPendingDeletes()).toBe(false)
  })

  it('вышли из аккаунта — ничего не удаляется', async () => {
    const remove = vi.fn(async () => undefined)
    schedule(['a'], remove)
    dropPendingDeletes()
    await vi.advanceTimersByTimeAsync(UNDO_MS * 2)
    expect(remove).not.toHaveBeenCalled()
    expect(isTradeHidden('a')).toBe(false)
  })

  it('загрузка файла ждёт, пока удаление решится', async () => {
    let settled = false
    let finish = () => {}
    schedule(['a'], () => new Promise<void>((done) => (finish = done)))
    void pendingDeletesSettled().then(() => (settled = true))
    await vi.advanceTimersByTimeAsync(UNDO_MS)
    expect(settled).toBe(false) // база ещё удаляет
    finish()
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(true)
  })
})
