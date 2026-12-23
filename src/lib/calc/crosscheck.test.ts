/**
 * Перекрёстная сверка (аудит 23.12.2026): одни и те же сделки обязаны дать одну и ту же сумму везде —
 * «Статистика» за месяц, «Календарь», «Итоги месяца», «Разбор», дневной лимит, — в любом часовом поясе.
 */
import { describe, expect, it } from 'vitest'
import { rangeFor } from '@/lib/period'
import { inRange } from '@/lib/tradeDate'
import { addDays, zonedMidnight, zonedParts } from '@/lib/tz'
import { monthSummary, monthWeeks, profitCalendar } from './calendar'
import { monthDays, monthRecap } from './recap'
import { byEmotion, bySetup, bySide, bySymbol, closedTrades, groupTotal, pnlByDay, summarize, type StatTrade } from './stats'
import { dayPnl } from './tradingSettings'

// половинные и «сорокапятиминутные» сдвиги, полуночный перевод часов (Каир, Сантьяго, Бейрут), дальние края
const ZONES = ['UTC', 'Europe/Moscow', 'Europe/Berlin', 'America/New_York', 'Asia/Kolkata', 'Asia/Kathmandu', 'Pacific/Chatham', 'Pacific/Kiritimati', 'Africa/Cairo', 'America/Santiago', 'Asia/Beirut', 'America/Havana']

function rng(seed: number) {
  let s = seed >>> 0
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32)
}

/** Сделки около границ месяца и суток — там и расходится */
function gen(seed: number): StatTrade[] {
  const r = rng(seed)
  return Array.from({ length: 80 }, (_, i) => {
    const edge = Date.UTC(2026, 3 + Math.floor(r() * 3), 1)
    const exit = r() < 0.5 ? edge + Math.round((r() - 0.5) * 30 * 3600_000) : edge + Math.floor(r() * 30 * 86_400_000)
    return {
      id: `t${i}`, side: r() < 0.5 ? 'long' : 'short', symbol: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'][i % 3],
      entry_at: new Date(exit - Math.floor(r() * 40 * 86_400_000)).toISOString(),
      exit_at: r() < 0.05 ? null : new Date(exit).toISOString(),
      pnl: r() < 0.05 ? 0 : Math.round((r() - 0.48) * 50_000) / 100, r_multiple: null,
      setup_id: r() < 0.3 ? null : `s${i % 4}`, emotion_id: r() < 0.5 ? null : `e${i % 3}`, tagIds: r() < 0.3 ? ['m1'] : [],
    } as StatTrade
  })
}

describe('перекрёстная сверка', () => {
  it('сутки: полночь пояса — начало этого дня, секундой раньше — ещё вчера (весь год, все пояса)', () => {
    for (const tz of ZONES)
      for (let day = '2026-01-01'; day < '2027-01-01'; day = addDays(day, 1)) {
        const t = zonedMidnight(day, tz).getTime()
        expect(zonedParts(new Date(t).toISOString(), tz).date, `${tz} ${day}`).toBe(day)
        expect(zonedParts(new Date(t - 1000).toISOString(), tz).date, `${tz} до ${day}`).toBe(addDays(day, -1))
      }
  })

  it('месяц: статистика = календарь = итоги месяца = разбор = сумма дней', () => {
    for (const tz of ZONES)
      for (let seed = 1; seed <= 12; seed++) {
        const all = gen(seed)
        const closed = closedTrades(all)
        for (const month of [3, 4, 5]) {
          const ym = `2026-0${month + 1}`
          const at = `${tz} ${ym} seed ${seed}`
          const range = rangeFor('month', { from: '', to: '' }, new Date(`${ym}-15T12:00:00Z`), tz)
          const stat = closedTrades(all.filter((t) => inRange(t, range)))
          const s = summarize(stat)
          const cal = profitCalendar(closed, 2026, month, tz)
          expect(cal.month.count, at).toBe(s.closed)
          expect(cal.month.pnl, at).toBeCloseTo(s.totalPnl, 6)
          expect(cal.weeks.reduce((a, w) => a + w.total.pnl, 0), at).toBeCloseTo(s.totalPnl, 6)
          for (const mode of ['rows', 'merge', 'days'] as const) expect(monthWeeks(cal, mode).reduce((a, w) => a + w.cell.pnl, 0), at).toBeCloseTo(s.totalPnl, 6)
          const ms = monthSummary(cal)
          const days = pnlByDay(stat, tz)
          expect(ms.tradedDays, at).toBe(days.length)
          const top = Math.max(...days.map((d) => d.pnl))
          if (top > 1e-9) expect(ms.best?.pnl, at).toBeCloseTo(top, 6)
          expect(ms.weekdays.reduce((a, w) => a + w.pnl, 0), at).toBeCloseTo(s.totalPnl, 6)
          const recap = monthRecap(closed.map((t) => ({ ...t, hasStop: true })) as never, ym, tz)
          if (!s.closed) expect(recap, at).toBeNull()
          else {
            expect(recap!.summary.totalPnl, at).toBeCloseTo(s.totalPnl, 6)
            expect(recap!.tradedDays, at).toBe(days.length)
          }
          expect(monthDays(closed, ym, tz).reduce((a, d) => a + d.pnl, 0), at).toBeCloseTo(s.totalPnl, 6)
          for (const groups of [bySetup(stat), bySymbol(stat), byEmotion(stat), bySide(stat)]) {
            expect(groups.reduce((a, g) => a + g.pnl, 0), at).toBeCloseTo(s.totalPnl, 6)
            expect(groups.reduce((a, g) => a + g.count, 0), at).toBe(s.closed)
          }
          expect(groupTotal(stat).pnl, at).toBeCloseTo(s.totalPnl, 6)
          for (const d of days) expect(dayPnl(all, d.date, tz), `${at} ${d.date}`).toBeCloseTo(d.pnl, 6)
        }
      }
  })
})
