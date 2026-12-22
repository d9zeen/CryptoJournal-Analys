import { describe, expect, it } from 'vitest'
import { activeConnections, canConnect, connectBlock, creditDays, periodMonthly, periodSaving, periodTotal, planFor, planInfo, planSwitch, planTerm } from './plans'

describe('тарифы', () => {
  it('лимиты сделок: Basic 50, Pro и Pro Plus без лимита', () => {
    expect([planInfo('free').tradeLimit, planInfo('pro').tradeLimit, planInfo('pro_plus').tradeLimit]).toEqual([50, null, null])
  })
  it('подключения 0 / 1 / 5, скриншоты 2 / 10 / 10', () => {
    expect(['free', 'pro', 'pro_plus'].map((p) => planInfo(p as 'free').connections)).toEqual([0, 1, 5])
    expect(['free', 'pro', 'pro_plus'].map((p) => planInfo(p as 'free').screenshots)).toEqual([2, 10, 10])
  })
  it('цены: Pro $12, Pro Plus $19 в месяц; за 3 / 6 / 12 мес — скидка 4 / 8 / 12 %, до целого доллара', () => {
    const pro = planInfo('pro'), plus = planInfo('pro_plus'), free = planInfo('free')
    expect([pro.price, plus.price, free.price]).toEqual([12, 19, 0])
    expect([1, 3, 6, 12].map((m) => periodTotal(pro, m as 1))).toEqual([12, 35, 66, 127])
    expect([1, 3, 6, 12].map((m) => periodTotal(plus, m as 1))).toEqual([19, 55, 105, 201])
    expect(periodMonthly(pro, 12)).toBe(10.58)
    expect(periodMonthly(plus, 12)).toBe(16.75)
    expect(periodMonthly(plus, 1)).toBe(19)
    expect([periodSaving(pro, 12), periodSaving(plus, 12), periodSaving(plus, 1)]).toEqual([17, 27, 0])
    expect([periodTotal(free, 12), periodMonthly(free, 3)]).toEqual([0, 0])
  })
  it('Polymarket — только Pro Plus; биржи и кошельки — с Pro', () => {
    expect(canConnect('polymarket', 'pro')).toBe(false)
    expect(canConnect('polymarket', 'pro_plus')).toBe(true)
    expect(canConnect('bybit', 'pro')).toBe(true)
    expect(canConnect('hyperliquid', 'free')).toBe(false)
    expect(planFor('polymarket')).toBe('pro_plus')
    expect(planFor('bybit')).toBe('pro')
  })
  it('canConnect учитывает число уже подключённых', () => {
    expect(canConnect('bybit', 'pro', 0)).toBe(true)
    expect(canConnect('hyperliquid', 'pro', 1)).toBe(false)
    expect(canConnect('polymarket', 'pro_plus', 4)).toBe(true)
    expect(canConnect('polymarket', 'pro_plus', 5)).toBe(false)
    expect(canConnect('bybit', 'pro_plus', 9, true)).toBe(true) // админ — без лимита
    expect(connectBlock('polymarket', 'pro', 0)).toBe('type')
    expect(connectBlock('bybit', 'pro', 1)).toBe('limit')
    expect(connectBlock('bybit', 'free', 0)).toBe('type')
    expect(connectBlock('bybit', 'pro_plus', 2)).toBeNull()
  })
  it('на паузе: Polymarket на Pro и всё сверх лимита (по дате подключения)', () => {
    const conns = [
      { id: 'pm', exchange: 'polymarket', created_at: '2026-11-01' },
      { id: 'hl', exchange: 'hyperliquid', created_at: '2026-11-02' },
      { id: 'by', exchange: 'bybit', created_at: '2026-11-03' },
    ]
    expect([...activeConnections(conns, 'pro')]).toEqual(['hl'])
    expect(activeConnections(conns, 'pro_plus').size).toBe(3)
    expect(activeConnections(conns, 'free').size).toBe(0)
    expect(activeConnections(conns, 'free', true).size).toBe(3)
  })
  it('синхронизация на сервере — только Pro Plus', () => {
    expect(planInfo('pro').serverSync).toBe(false)
    expect(planInfo('pro_plus').serverSync).toBe(true)
  })
  it('срок тарифа: пробный — плашка за 2 дня, обычный — за 3', () => {
    const now = Date.UTC(2026, 10, 11, 12)
    const day = 86_400_000
    const trial = (d: number) => planTerm({ plan: 'pro_plus', plan_until: new Date(now + d * day).toISOString(), plan_trial: true }, 'pro_plus', now)
    expect(trial(6.5)).toMatchObject({ kind: 'trial', daysLeft: 7, soon: false })
    expect(trial(2)).toMatchObject({ daysLeft: 2, soon: true })
    const paid = (d: number) => planTerm({ plan: 'pro', plan_until: new Date(now + d * day).toISOString(), plan_trial: false }, 'pro', now)
    expect(paid(4)).toMatchObject({ kind: 'paid', soon: false })
    expect(paid(3)).toMatchObject({ kind: 'paid', soon: true })
    expect(planTerm({ plan: 'pro', plan_until: null }, 'pro', now)).toBeNull() // бессрочно
    expect(planTerm({ plan: 'pro', plan_until: new Date(now - day).toISOString() }, 'free', now)).toBeNull() // истёк
    expect(planTerm({ plan: 'free', plan_until: new Date(now + day).toISOString() }, 'pro_plus', now)).toBeNull() // админ
  })
  it('купил другой тариф, пока действует оплаченный, — остаток становится днями нового по цене, в обе стороны; пробный не считаем', () => {
    const now = Date.UTC(2026, 11, 22, 12)
    const day = 86_400_000
    const until = (d: number) => new Date(now + d * day)
    // 12 : 19, до целого дня вверх — те же числа проверяет rls_test.sql (0045)
    expect([19, 23, 365, 0.05, 0, -3].map((d) => creditDays('pro', 'pro_plus', until(d), now))).toEqual([12, 15, 231, 1, 0, 0])
    expect([12, 10, 23, 0.05, 0].map((d) => creditDays('pro_plus', 'pro', until(d), now))).toEqual([19, 16, 37, 1, 0])
    expect([creditDays('pro', 'pro', until(9), now), creditDays('free', 'pro', until(9), now)]).toEqual([0, 0])
    const term = (plan: 'pro' | 'pro_plus', trial = false) => planTerm({ plan, plan_until: until(23).toISOString(), plan_trial: trial }, plan, now)
    expect(planSwitch(term('pro'), 'pro_plus', now)).toEqual({ from: 'pro', left: 23, days: 15 })
    expect(planSwitch(term('pro_plus'), 'pro', now)).toEqual({ from: 'pro_plus', left: 23, days: 37 })
    expect(planSwitch(term('pro'), 'pro', now)).toBeNull()
    expect(planSwitch(term('pro_plus', true), 'pro', now)).toBeNull()
    expect(planSwitch(null, 'pro_plus', now)).toBeNull()
  })
})
