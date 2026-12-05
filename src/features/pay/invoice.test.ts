import { describe, expect, it } from 'vitest'
import { invoiceExpired, payAmount } from './api'

describe('счёт оплаты', () => {
  const now = Date.parse('2026-12-05T10:00:00Z')
  it('истёк: не оплачен и час прошёл — опрос останавливается (аудит 04.12.2026)', () => {
    expect(invoiceExpired({ status: 'pending', expires_at: '2026-12-05T09:59:59Z' }, now)).toBe(true)
    expect(invoiceExpired({ status: 'pending', expires_at: '2026-12-05T10:30:00Z' }, now)).toBe(false)
    // оплаченный — не «истёкший», даже если час прошёл
    expect(invoiceExpired({ status: 'paid', expires_at: '2026-12-05T09:00:00Z' }, now)).toBe(false)
  })
  it('сумма без хвостовых нулей', () => {
    expect(payAmount('19.004700')).toBe('19.0047')
    expect(payAmount('194.000000')).toBe('194')
  })
})
