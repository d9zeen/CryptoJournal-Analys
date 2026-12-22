import { describe, expect, it } from 'vitest'
import { callLighter } from './lighter'

const wallet = '0x' + 'a'.repeat(40)
const key = wallet + ':22'
const token = 'ro:22:single:4102444800:deadbeef'
const reserve = async () => 0
const range = { start_timestamp: 1767225600000, end_timestamp: 1767225660000 }

describe('Lighter через exchange-proxy и sync-worker', () => {
  it('находит только счета запрошенного адреса, убирает лишние данные', async () => {
    const result = await callLighter(wallet, 'accountsByL1Address', {}, reserve, null, async (url, init) => {
      expect(new URL(String(url)).searchParams.get('l1_address')).toBe(wallet)
      expect(new Headers(init?.headers).has('Authorization')).toBe(false)
      return Response.json({ code: 200, sub_accounts: [
        { index: 21, account_type: 0, l1_address: wallet, status: 1 },
        { index: 22, account_type: 1, l1_address: wallet, status: 1 },
        { index: 23, account_type: 1, l1_address: 'other', status: 1 },
        { index: 24, account_type: 2, l1_address: wallet, status: 1 },
      ] })
    })
    expect(result.accounts).toEqual([{ index: 21, main: true }, { index: 22, main: false }])
  })

  it('принимает только индекс подключения, секрет уходит только в заголовок, сообщения биржи не возвращаются', async () => {
    const result = await callLighter(key, 'aggregatedTrades', { ...range, account_index: 35, auth: 'ignored' }, reserve, token,
      async (url, init) => {
        const u = new URL(String(url))
        expect(u.hostname).toBe('mainnet.zklighter.elliot.ai')
        expect(u.pathname).toBe('/api/v1/aggregatedTrades')
        expect(u.searchParams.get('account_index')).toBe('22')
        expect(u.searchParams.has('auth')).toBe(false)
        expect(String(url)).not.toContain(token)
        expect(new Headers(init?.headers).get('Authorization')).toBe(token)
        expect(init?.redirect).toBe('error')
        return Response.json({ code: 401, message: token })
      })
    // token — отказали при сохранённом токене: сайт попросит проверить его
    expect(result).toEqual({ code: 401, token: true })
    const echoed = await callLighter(key, 'positionFunding', range, reserve, token,
      async () => Response.json({ code: 200, next_cursor: token, position_fundings: [] }))
    expect(echoed).toEqual({ code: 502 })
  })

  it('отказывает до запроса для токена другого счёта, истёкшего или с неподходящими правами', async () => {
    const never = async (): Promise<number> => { throw new Error('unexpected request') }
    for (const bad of [token.replace('22:', '23:'), token.replace('4102444800', '1000000000'), 'not-read-only']) {
      expect(await callLighter(key, 'positionFunding', range, never, bad)).toEqual({ code: 401, token: true })
    }
    await expect(callLighter(key, 'sendTx', {}, never, token)).rejects.toThrow('NOT_ALLOWED')
  })

  it('отказ без токена — не сломанный ключ: пометки token нет', async () => {
    expect(await callLighter(key, 'positionFunding', range, reserve, null, async () => new Response('', { status: 403 }))).toEqual({ code: 403 })
  })

  it('каждому запросу нужен слот в очереди, даже после 429', async () => {
    let calls = 0, slots = 0
    const result = await callLighter(key, 'positionFunding', range, async () => ++slots === 1 ? 0 : -1, null, async () => {
      calls++
      return new Response('', { status: 429 })
    })
    expect(result).toEqual({ code: 429 })
    expect(slots).toBe(2)
    expect(calls).toBe(1)
  })
})
