import { describe, expect, it } from 'vitest'
import { lastFullMonth, monthDays, nextMonth, longestStreak, monthRecap, prevMonth, recapMonths, yearRecap, yearSeason, type RecapTrade } from './recap'

let n = 0
const tr = (exit: string, pnl: number, o: Partial<RecapTrade> = {}): RecapTrade => ({
  id: `t${++n}`,
  side: 'long',
  symbol: 'BTCUSDT',
  entry_at: exit,
  exit_at: exit,
  pnl,
  r: null,
  setup_id: null,
  emotion_id: null,
  tagIds: [],
  hasStop: true,
  ...o,
})

const UTC = 'UTC'

describe('месяцы', () => {
  it('прошлый месяц через границу года', () => {
    expect(prevMonth('2026-01')).toBe('2025-12')
    expect(prevMonth('2026-11')).toBe('2026-10')
    expect(lastFullMonth('2026-12-01')).toBe('2026-11')
    expect(nextMonth('2026-12')).toBe('2027-01')
    expect(nextMonth('2026-09')).toBe('2026-10')
  })
  it('список месяцев без текущего, новые первыми', () => {
    const list = [tr('2026-10-03T10:00:00Z', 1), tr('2026-12-02T10:00:00Z', 1), tr('2026-11-05T10:00:00Z', 1), tr('2026-11-20T10:00:00Z', 1)]
    expect(recapMonths(list, UTC, '2026-12-12')).toEqual(['2026-11', '2026-10'])
  })
  it('месяц — по поясу пользователя', () => {
    // 30 ноября 23:30 UTC — в Москве уже 1 декабря
    const list = [tr('2026-11-30T23:30:00Z', 50)]
    expect(monthRecap(list, '2026-11', UTC)?.summary.closed).toBe(1)
    expect(monthRecap(list, '2026-11', 'Europe/Moscow')).toBeNull()
    expect(monthRecap(list, '2026-12', 'Europe/Moscow')?.summary.totalPnl).toBe(50)
  })
})

describe('серии', () => {
  it('самая длинная серия убытков и её сумма', () => {
    expect(longestStreak([{ pnl: -1 }, { pnl: -2 }, { pnl: 5 }, { pnl: -1 }, { pnl: -1 }, { pnl: -10 }, { pnl: 0 }], -1)).toEqual({ len: 3, pnl: -12 })
  })
  it('нет убытков — null', () => {
    expect(longestStreak([{ pnl: 1 }, { pnl: 0 }], -1)).toBeNull()
  })
})

describe('monthRecap', () => {
  const trades = [
    tr('2026-10-10T10:00:00Z', 100),
    tr('2026-10-11T10:00:00Z', -40),
    tr('2026-11-02T10:00:00Z', 300, { setup_id: 'brk', symbol: 'ETHUSDT' }),
    tr('2026-11-02T12:00:00Z', -50, { tagIds: ['fomo'], emotion_id: 'greed', hasStop: false }),
    tr('2026-11-03T10:00:00Z', -120, { tagIds: ['fomo', 'early'], emotion_id: 'greed', symbol: 'SOLUSDT', side: 'short' }),
    tr('2026-11-04T10:00:00Z', 80, { setup_id: 'brk', emotion_id: 'calm' }),
    tr('2026-11-05T10:00:00Z', -30, { tagIds: ['early'], hasStop: false }),
  ]
  const r = monthRecap(trades, '2026-11', UTC)!

  it('итог и сравнение с прошлым месяцем', () => {
    expect(r.summary.totalPnl).toBe(180)
    expect(r.summary.closed).toBe(5)
    expect(r.prev).toEqual({ pnl: 60, count: 2, winrate: 0.5 })
    expect(r.tradedDays).toBe(4)
  })
  it('лучшее и худшее', () => {
    expect(r.bestTrade?.pnl).toBe(300)
    expect(r.worstTrade?.pnl).toBe(-120)
    expect(r.bestDay).toEqual({ date: '2026-11-02', pnl: 250, count: 2 })
    expect(r.worstDay).toEqual({ date: '2026-11-03', pnl: -120, count: 1 })
    expect(r.topSetup?.key).toBe('brk')
    expect(r.topSetup?.pnl).toBe(380)
    expect(r.bestPair?.key).toBe('ETHUSDT')
    expect(r.worstPair?.key).toBe('SOLUSDT')
  })
  it('ошибки: самая дорогая, общая сумма без двойного счёта, без стопа', () => {
    expect(r.mistake?.key).toBe('fomo')
    expect(r.mistake?.lossSum).toBe(-170)
    // fomo и early — по 2 сделки, fomo дороже
    expect(r.frequentMistake?.key).toBe('fomo')
    expect(r.mistakesTotal).toEqual({ count: 3, loss: -200 })
    expect(r.noStop).toEqual({ count: 2, loss: -80 })
    expect(r.worstEmotion?.key).toBe('greed')
    expect(r.lossStreak).toEqual({ len: 2, pnl: -170 })
    expect(r.insight).toEqual({ kind: 'mistake', key: 'fomo', amount: 170 })
  })
  it('без ошибок — вывод про стоп, потом про сетап, потом про сторону', () => {
    const clean = trades.map((t) => ({ ...t, tagIds: [] }))
    expect(monthRecap(clean, '2026-11', UTC)?.insight).toEqual({ kind: 'noStop', count: 2, amount: 80 })
    const stops = clean.map((t) => ({ ...t, hasStop: true }))
    expect(monthRecap(stops, '2026-11', UTC)?.insight).toEqual({ kind: 'setup', key: 'brk', pnl: 380 })
    const plain = stops.map((t) => ({ ...t, setup_id: null }))
    expect(monthRecap(plain, '2026-11', UTC)?.insight).toEqual({ kind: 'side', side: 'long', pnl: 300 })
  })
  it('месяц без сделок — null; первый месяц — без сравнения', () => {
    expect(monthRecap(trades, '2026-09', UTC)).toBeNull()
    expect(monthRecap(trades, '2026-10', UTC)?.prev).toBeNull()
  })
  it('все в минус — нет лучшего дня, пары и сетапа', () => {
    const red = monthRecap([tr('2026-11-02T10:00:00Z', -10, { setup_id: 'x' })], '2026-11', UTC)!
    expect(red.bestDay).toBeNull()
    expect(red.bestTrade).toBeNull()
    expect(red.topSetup).toBeNull()
    expect(red.bestPair).toBeNull()
    expect(red.insight).toBeNull()
  })
})

describe('monthDays — дни месяца для заставки', () => {
  it('все дни месяца, пустые — нулём, накопленный итог по порядку', () => {
    const days = monthDays([tr('2026-11-03T10:00:00Z', 100), tr('2026-11-03T12:00:00Z', -40), tr('2026-11-30T23:00:00Z', 15), tr('2026-10-31T10:00:00Z', 999)], '2026-11', UTC)
    expect(days).toHaveLength(30)
    expect(days[0]).toEqual({ date: '2026-11-01', pnl: 0, count: 0, cum: 0 })
    expect(days[2]).toEqual({ date: '2026-11-03', pnl: 60, count: 2, cum: 60 })
    expect(days[29]).toEqual({ date: '2026-11-30', pnl: 15, count: 1, cum: 75 })
  })
  it('день — по закрытию в поясе пользователя', () => {
    // 30 ноября 23:30 UTC — в Москве уже 1 декабря
    const days = monthDays([tr('2026-11-30T23:30:00Z', 50)], '2026-11', 'Europe/Moscow')
    expect(days.every((d) => d.count === 0)).toBe(true)
    expect(monthDays([tr('2026-02-10T10:00:00Z', 1)], '2026-02', UTC)).toHaveLength(28)
  })
})

describe('итоги года', () => {
  it('сезон: 31 декабря — этот год, январь — прошлый, иначе нет', () => {
    expect(yearSeason('2026-12-30')).toBeNull()
    expect(yearSeason('2026-12-31')).toBe('2026')
    expect(yearSeason('2027-01-01')).toBe('2026')
    expect(yearSeason('2027-01-31')).toBe('2026')
    expect(yearSeason('2027-02-01')).toBeNull()
  })
  const list = [
    tr('2025-06-05T10:00:00Z', 40),
    tr('2026-03-05T10:00:00Z', 100, { symbol: 'SOLUSDT' }),
    tr('2026-03-06T10:00:00Z', -30, { symbol: 'SOLUSDT', tagIds: ['fomo'] }),
    tr('2026-05-01T10:00:00Z', -90, { tagIds: ['fomo'] }),
    tr('2026-10-01T10:00:00Z', 200, { symbol: 'ETHUSDT' }),
  ]
  it('закрытый год: месяцы от первой сделки до декабря, итог = сумма месяцев = конец кривой', () => {
    const y = yearRecap(list, '2026', UTC, '2027-01-02')!
    expect(y.months.map((m) => m.month)).toEqual(['03', '04', '05', '06', '07', '08', '09', '10', '11', '12'].map((m) => `2026-${m}`))
    expect(y.summary.totalPnl).toBe(180)
    expect(y.months.reduce((a, m) => a + m.pnl, 0)).toBe(180)
    expect(y.days[y.days.length - 1]).toMatchObject({ date: '2026-12-31', cum: 180 })
    expect(y.days[0].date).toBe('2026-03-01')
    // индексы месяца указывают на его дни
    expect(y.days[y.months[2].from].date).toBe('2026-05-01')
    expect(y.days[y.months[2].to].date).toBe('2026-05-31')
    expect(y.bestMonth?.month).toBe('2026-10')
    expect(y.worstMonth?.month).toBe('2026-05')
    expect([y.monthsUp, y.monthsTraded]).toEqual([2, 3])
    expect(y.favorite?.key).toBe('SOLUSDT')
    expect(y.mistake).toMatchObject({ key: 'fomo', lossSum: -120, count: 2 })
    expect(y.prev?.pnl).toBe(40)
  })
  it('идущий год — до сегодня, пустой — null', () => {
    const y = yearRecap(list, '2026', UTC, '2026-11-10')!
    expect(y.months[y.months.length - 1].month).toBe('2026-11')
    expect(y.days[y.days.length - 1].date).toBe('2026-11-10')
    expect(yearRecap(list, '2024', UTC, '2026-11-10')).toBeNull()
  })
  it('граница года — по поясу пользователя', () => {
    const edge = [tr('2026-12-31T22:30:00Z', 10)]
    expect(yearRecap(edge, '2026', UTC, '2027-01-02')?.summary.closed).toBe(1)
    expect(yearRecap(edge, '2026', 'Europe/Moscow', '2027-01-02')).toBeNull()
    expect(yearRecap(edge, '2027', 'Europe/Moscow', '2027-01-02')?.months[0].month).toBe('2027-01')
  })
})
