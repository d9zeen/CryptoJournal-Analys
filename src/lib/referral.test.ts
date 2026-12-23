import { beforeEach, describe, expect, it, vi } from 'vitest'
import { captureRef, clearRef, inviteUrl, pendingRef } from './referral'

const store = new Map<string, string>()
vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) })
vi.stubGlobal('window', { location: { origin: 'https://x.test' } })

describe('код приглашения', () => {
  beforeEach(() => clearRef())
  it('запоминает код из ссылки на 30 дней', () => {
    captureRef('?ref=ab12cd34', 1000)
    expect(pendingRef(1000 + 29 * 86_400_000)).toBe('AB12CD34')
    expect(pendingRef(1000 + 31 * 86_400_000)).toBeNull()
  })
  it('мусор в ссылке не запоминает и прежний код не стирает', () => {
    captureRef('?ref=GOOD0001', 1000)
    captureRef('?ref=<script>', 2000)
    captureRef('?ref=short', 2000)
    expect(pendingRef(3000)).toBe('GOOD0001')
  })
  it('ссылка ведёт на регистрацию', () => {
    expect(inviteUrl('AB12CD34')).toMatch(/\/register\?ref=AB12CD34$/)
  })
})
