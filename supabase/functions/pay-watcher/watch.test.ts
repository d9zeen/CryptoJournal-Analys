import { describe, expect, it } from 'vitest'
import { CHUNK, CONTRACTS, MAX_CHUNKS, scanEvm, scanTron, toAmount, topicOf, type Fetch } from './watch'

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })

describe('toAmount', () => {
  it('6 знаков (TRON, Arbitrum): 15004700 → 15.004700', () => {
    expect(toAmount('15004700', 6)).toBe('15.004700')
  })
  it('18 знаков (BNB Chain): лишнее отбрасывается', () => {
    expect(toAmount(15004700000000000000n, 18)).toBe('15.004700')
    expect(toAmount('0x' + (96123400000000000000n).toString(16), 18)).toBe('96.123400')
  })
  it('меньше единицы и ноль', () => {
    expect(toAmount('5', 6)).toBe('0.000005')
    expect(toAmount('0', 6)).toBe('0.000000')
  })
})

describe('scanEvm', () => {
  const me = '0x1111111111111111111111111111111111111111'
  const usdt = CONTRACTS.bsc.USDT!
  function fake(latest: number, logs: unknown[]) {
    const calls: { method: string; params: unknown[] }[] = []
    const f: Fetch = async (_url, init) => {
      const { method, params } = JSON.parse(init!.body!)
      calls.push({ method, params })
      if (method === 'eth_blockNumber') return ok({ result: '0x' + latest.toString(16) })
      if (method === 'eth_call') return ok({ result: '0x12' }) // 18 знаков
      if (method === 'eth_getLogs') return ok({ result: logs })
      return ok({ error: { message: 'unknown' } })
    }
    return { f, calls }
  }
  const log = {
    address: usdt.toLowerCase(),
    topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', topicOf('0x9999999999999999999999999999999999999999'), topicOf(me)],
    data: '0x' + (15004700000000000000n).toString(16),
    transactionHash: '0xabc',
    logIndex: '0x3',
    blockNumber: '0x10',
  }

  it('находит перевод на наш адрес, сумма по decimals контракта, курсор — последний подтверждённый блок', async () => {
    const { f, calls } = fake(100_000, [log])
    const r = await scanEvm(f, 'bsc', me, ['USDT'], '99000')
    expect(r.transfers).toEqual([{ network: 'bsc', token: 'USDT', tx: '0xabc', log: 3, from: '0x9999999999999999999999999999999999999999', to: me, amount: '15.004700', at: null }])
    expect(r.cursor).toBe(String(100_000 - 15))
    const q = calls.find((c) => c.method === 'eth_getLogs')!.params[0] as { fromBlock: string; topics: unknown[] }
    expect(Number(q.fromBlock)).toBe(99001)
    expect(q.topics[2]).toBe(topicOf(me))
  })

  it('первый раз — с двух часов назад; сильно отстали — не больше MAX_CHUNKS запросов', async () => {
    const a = fake(1_000_000, [])
    await scanEvm(a.f, 'bsc', me, ['USDT'], null)
    const first = a.calls.filter((c) => c.method === 'eth_getLogs')
    expect(Number((first[0].params[0] as { fromBlock: string }).fromBlock)).toBe(1_000_000 - 15 - 9600)
    const b = fake(1_000_000, [])
    await scanEvm(b.f, 'bsc', me, ['USDT'], '1')
    expect(b.calls.filter((c) => c.method === 'eth_getLogs').length).toBeLessThanOrEqual(MAX_CHUNKS + 1)
    expect(CHUNK).toBeGreaterThan(0)
  })

  it('чужой контракт в ответе — пропускаем', async () => {
    const { f } = fake(100_000, [{ ...log, address: '0xdeadbeef00000000000000000000000000000000' }])
    expect((await scanEvm(f, 'bsc', me, ['USDT'], '99000')).transfers).toEqual([])
  })
})

describe('scanTron', () => {
  const me = 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE'
  it('берёт подтверждённые USDT на наш адрес, курсор — время последнего', async () => {
    let url = ''
    const f: Fetch = async (u) => {
      url = u
      return ok({
        data: [
          { transaction_id: 't1', token_info: { address: CONTRACTS.tron.USDT, decimals: 6 }, block_timestamp: 1_700_000_000_000, from: 'Tfrom', to: me, type: 'Transfer', value: '15004700' },
          { transaction_id: 't2', token_info: { address: 'Tother', decimals: 6 }, block_timestamp: 1_700_000_001_000, from: 'Tfrom', to: me, type: 'Transfer', value: '1' },
          { transaction_id: 't3', token_info: { address: CONTRACTS.tron.USDT, decimals: 6 }, block_timestamp: 1_700_000_002_000, from: me, to: 'Tx', type: 'Transfer', value: '1' },
        ],
        meta: {},
      })
    }
    const r = await scanTron(f, me, '1699999999000')
    expect(r.transfers).toEqual([{ network: 'tron', token: 'USDT', tx: 't1', log: 0, from: 'Tfrom', to: me, amount: '15.004700', at: new Date(1_700_000_000_000).toISOString() }])
    expect(r.cursor).toBe('1700000000000')
    expect(url).toContain(`/v1/accounts/${me}/transactions/trc20?`)
    expect(url).toContain('only_confirmed=true')
    expect(url).toContain('min_timestamp=1699999999001')
  })
  it('ничего нового — курсор не двигается', async () => {
    const f: Fetch = async () => ok({ data: [], meta: {} })
    expect((await scanTron(f, me, '123')).cursor).toBe('123')
  })
  it('сеть ответила ошибкой — исключение (курсор не сдвинется)', async () => {
    const f: Fetch = async () => ({ ok: false, status: 429, json: async () => ({}) })
    await expect(scanTron(f, me, null)).rejects.toThrow('TRONGRID_HTTP_429')
  })
})
