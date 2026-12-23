import { describe, expect, it } from 'vitest'
import { DEMO_FEATURED, DEMO_TRADES, demoAccount, demoReceipts, welcomeTrades } from './demo'

describe('demoAccount', () => {
  it('одно и то же зерно — одни и те же сделки (главная выглядит одинаково)', () => {
    expect(demoAccount(0).summary).toEqual(demoAccount(0).summary)
  })

  it('пары и направления вперемешку, суммы не повторяются', () => {
    for (const seed of [1, 2, 3, 20261106]) {
      const tr = demoAccount(0, seed).trades
      expect(tr).toHaveLength(DEMO_TRADES)
      // не «лонг, шорт, лонг, шорт»: хотя бы где-то две одинаковые стороны подряд
      expect(tr.some((x, i) => i > 0 && x.side === tr[i - 1].side)).toBe(true)
      expect(new Set(tr.map((x) => x.symbol)).size).toBeGreaterThan(4)
      expect(new Set(tr.map((x) => x.pnl)).size).toBe(tr.length)
    }
  })

  it('другое зерно — другие сделки', () => {
    const a = demoAccount(0, 1).trades.map((x) => x.pnl)
    const b = demoAccount(0, 2).trades.map((x) => x.pnl)
    expect(a).not.toEqual(b)
  })

  it('0–4 сделки в день, бывают пустые дни и выходные, всего около двух месяцев', () => {
    const DAY = 86_400_000
    const now = Date.UTC(2026, 10, 11, 12)
    for (const seed of [1, 2, 3, 20261106]) {
      const { trades, days } = demoAccount(now, seed)
      expect(Math.max(...days.map((d) => d.count))).toBeLessThanOrEqual(4)
      expect(days.some((d) => d.count >= 2)).toBe(true)
      const first = Date.parse(days[0].date)
      const last = Date.parse(days[days.length - 1].date)
      const span = (last - first) / DAY + 1
      expect(span).toBeGreaterThan(days.length) // внутри есть дни без сделок
      expect(span).toBeGreaterThanOrEqual(40)
      expect(span).toBeLessThanOrEqual(75)
      expect(days.some((d) => [0, 6].includes(new Date(d.date).getUTCDay()))).toBe(true)
      // последний день со сделками — не в будущем
      expect(last).toBeLessThan(now)
      // сделки идут по времени
      expect(trades.every((x, i) => i === 0 || x.exit_at >= trades[i - 1].exit_at)).toBe(true)
    }
  })

  it('в середине — просадка, итог в плюс', () => {
    const a = demoAccount(0)
    expect(a.summary.totalPnl).toBeGreaterThan(0)
    expect(a.period).not.toBeNull()
  })

  it('сделка-пример — та самая, с ошибкой «Вход без стопа»', () => {
    const a = demoAccount(0)
    const tr = a.trades.find((x) => x.id === a.featuredId)!
    expect([tr.symbol, tr.side, tr.pnl]).toEqual([DEMO_FEATURED.symbol, DEMO_FEATURED.side, DEMO_FEATURED.pnl])
    expect(tr.tagIds).toEqual([DEMO_FEATURED.mistake])
  })

  it('чеки за ошибки: в любой день года — все три, каждая сделка в своём чеке, итог = сумма строк', () => {
    const DAY = 86_400_000
    for (let k = 0; k < 73; k++) {
      const a = demoAccount(Date.UTC(2026, 0, 1, 12) + k * 5 * DAY)
      const { month, receipts } = demoReceipts(a.trades, a.featuredId)
      expect(receipts.map((r) => r.key)).toEqual(['late', 'nostop', 'hold'])
      for (const r of receipts) {
        expect(r.trades.length).toBeGreaterThanOrEqual(2)
        expect(r.trades.length).toBeLessThanOrEqual(7)
        expect(r.trades.every((x) => x.exit_at.startsWith(month) && x.pnl < 0)).toBe(true)
        expect(r.total).toBeCloseTo(r.trades.reduce((s, x) => s + x.pnl, 0), 2)
      }
      expect(receipts[1].trades.some((x) => x.id === a.featuredId)).toBe(true)
    }
  })

  it('живой пример первого входа: сразу в плюс, без ухода в минус, итог ~+2 400 $ и винрейт ~55 %, по пути есть убытки', () => {
    for (const seed of [1, 7, 42, 20261106, 987654321]) {
      const tr = welcomeTrades(seed, Date.UTC(2026, 10, 12, 12))
      expect(tr).toHaveLength(DEMO_TRADES)
      expect(tr[0].pnl).toBeGreaterThan(0)
      expect(tr[1].pnl).toBeGreaterThan(0)
      let cum = 0
      for (const x of tr) {
        cum += x.pnl
        expect(cum).toBeGreaterThan(0)
      }
      expect(cum).toBeGreaterThan(2000)
      expect(cum).toBeLessThan(2800)
      const wr = tr.filter((x) => x.pnl > 0).length / tr.length
      expect(wr).toBeGreaterThan(0.5)
      expect(wr).toBeLessThan(0.62)
      // убыточные — по всей ленте, не пачкой в конце: в первой трети уже есть хотя бы две
      expect(tr.slice(0, 20).filter((x) => x.pnl < 0).length).toBeGreaterThanOrEqual(2)
      // даты по порядку, суммы не повторяются
      expect(tr.every((x, i) => i === 0 || x.exit_at >= tr[i - 1].exit_at)).toBe(true)
      expect(new Set(tr.map((x) => x.id)).size).toBe(tr.length)
    }
  })
})
