import { describe, expect, it } from 'vitest'
import { CHUNK, CONTRACTS, MAX_CHUNKS, SOL_MINTS, TON_PAGE, ataOf, b58decode, b58encode, scanEvm, scanSolana, scanTon, scanTron, toAmount, tonRaw, topicOf, type Fetch } from './watch'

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

describe('tonRaw', () => {
  it('дружелюбный адрес (EQ / UQ) → raw заглавными, как отвечает toncenter', () => {
    expect(tonRaw(CONTRACTS.ton.USDT!)).toBe('0:B113A994B5024A16719F69139328EB759596C38A25F59028B146FECDC3621DFE')
    expect(tonRaw('UQAx0i8F6U3qgc9jPnPOlunRsCcZ0epkLkRQjotqGCOyiqwO')).toBe('0:31D22F05E94DEA81CF633E73CE96E9D1B02719D1EA642E44508E8B6A1823B28A')
    expect(tonRaw('EQCFJEP4WZ_mpdo0_kMEmsTgvrMHG7K_tWY16pQhKHwoOoy2')).toBe('0:852443F8599FE6A5DA34FE43049AC4E0BEB3071BB2BFB56635EA9421287C283A')
  })
  it('raw в любом регистре — тот же raw; испорченный адрес (crc) — ошибка', () => {
    expect(tonRaw('0:b113a994b5024a16719f69139328eb759596c38a25f59028b146fecdc3621dfe')).toBe(tonRaw(CONTRACTS.ton.USDT!))
    expect(() => tonRaw('UQAx0i8F6U3qgc9jPnPOlunRsCcZ0epkLkRQjotqGCOyiqwA')).toThrow('TON_ADDRESS')
  })
})

describe('scanTon', () => {
  const me = 'UQAx0i8F6U3qgc9jPnPOlunRsCcZ0epkLkRQjotqGCOyiqwO'
  const meRaw = '0:31D22F05E94DEA81CF633E73CE96E9D1B02719D1EA642E44508E8B6A1823B28A'
  const usdt = '0:B113A994B5024A16719F69139328EB759596C38A25F59028B146FECDC3621DFE'
  const tr = (o: Record<string, unknown>) => ({
    source: '0:68A4DB88724701AB80157C3BB21743C9963B623357A1194B632CEA739C9074D1',
    destination: meRaw,
    amount: '12004700',
    jetton_master: usdt,
    transaction_hash: 'h1',
    transaction_lt: '100',
    transaction_now: 1_700_000_000,
    transaction_aborted: false,
    ...o,
  })
  it('находит USDT на наш адрес (raw ↔ дружелюбный), чужой jetton, aborted и исходящие — пропускает; курсор — lt последнего', async () => {
    let url = ''
    const f: Fetch = async (u) => {
      url = u
      return ok({
        jetton_transfers: [
          tr({}),
          tr({ transaction_hash: 'h2', transaction_lt: '101', jetton_master: '0:' + 'A'.repeat(64) }),
          tr({ transaction_hash: 'h3', transaction_lt: '102', transaction_aborted: true }),
          tr({ transaction_hash: 'h4', transaction_lt: '103', destination: '0:' + 'B'.repeat(64) }),
        ],
      })
    }
    const r = await scanTon(f, me, '99')
    expect(r.transfers).toEqual([
      { network: 'ton', token: 'USDT', tx: 'h1', log: 0, from: '0:68A4DB88724701AB80157C3BB21743C9963B623357A1194B632CEA739C9074D1', to: me, amount: '12.004700', at: new Date(1_700_000_000_000).toISOString() },
    ])
    expect(r.cursor).toBe('103')
    expect(url).toContain('/jetton/transfers?')
    expect(url).toContain('direction=in')
    expect(url).toContain(`owner_address=${me}`)
    expect(url).toContain('start_lt=100')
    expect(url).toContain('sort=asc')
  })
  it('первый раз — с двух часов назад; пусто — курсор не двигается; ошибка сети — исключение', async () => {
    let url = ''
    const f: Fetch = async (u) => {
      url = u
      return ok({ jetton_transfers: [] })
    }
    expect((await scanTon(f, me, null, 1_700_000_000_000)).cursor).toBe('')
    expect(url).toContain(`start_utime=${1_700_000_000 - 7200}`)
    expect((await scanTon(f, me, '555')).cursor).toBe('555')
    const bad: Fetch = async () => ({ ok: false, status: 429, json: async () => ({}) })
    await expect(scanTon(bad, me, null)).rejects.toThrow('TONCENTER_HTTP_429')
  })
  it('полная страница — следующая с паузой (toncenter без ключа: 1 запрос в секунду)', async () => {
    const urls: string[] = []
    let waits = 0
    const f: Fetch = async (u) => {
      urls.push(u)
      const n = urls.length === 1 ? TON_PAGE : 1
      return ok({ jetton_transfers: Array.from({ length: n }, (_, i) => tr({ transaction_hash: `p${urls.length}-${i}`, transaction_lt: String(200 + urls.length * 1000 + i) })) })
    }
    const r = await scanTon(f, me, '1', Date.now(), async () => void waits++)
    expect(urls.length).toBe(2)
    expect(urls[1]).toContain(`offset=${TON_PAGE}`)
    expect(waits).toBe(1)
    expect(r.transfers.length).toBe(TON_PAGE + 1)
  })
})

describe('Solana', () => {
  it('счёт монеты (ATA) — как у кошельков и бирж (сверено с сетью)', async () => {
    expect(await ataOf('BNzAdwHLBP8s6a9664cDzipWcYeZepqJaenHvu3YwDnm', CONTRACTS.solana.USDC!)).toBe('Dt7j1F1zAW9S4EcT6zYZoy7qFwyNEGDLmQbdwkM1WLee')
    expect(b58encode(b58decode(CONTRACTS.solana.USDT!))).toBe(CONTRACTS.solana.USDT)
  })

  const me = 'BNzAdwHLBP8s6a9664cDzipWcYeZepqJaenHvu3YwDnm'
  const USDC = CONTRACTS.solana.USDC!
  const USDT = CONTRACTS.solana.USDT!
  const bal = (accountIndex: number, mint: string, owner: string, amount: string) => ({ accountIndex, mint, owner, uiTokenAmount: { amount, decimals: 6 } })
  const txs: Record<string, unknown> = {
    s1: {
      blockTime: 1_700_000_000,
      meta: { err: null, preTokenBalances: [bal(1, USDC, 'Sender', '50000000'), bal(2, USDC, me, '1000000')], postTokenBalances: [bal(1, USDC, 'Sender', '34995300'), bal(2, USDC, me, '16004700')] },
      transaction: { message: { accountKeys: [{ pubkey: 'Payer' }] } },
    },
    // чужой токен в той же подписке: у владельца прибавилось не USDC
    s2: {
      blockTime: 1_700_000_100,
      meta: { err: null, preTokenBalances: [bal(2, 'OtherMint1111111111111111111111111111111111', me, '0')], postTokenBalances: [bal(2, 'OtherMint1111111111111111111111111111111111', me, '5000000')] },
      transaction: { message: { accountKeys: [{ pubkey: 'Payer' }] } },
    },
    // исходящий USDC — у владельца убыло
    s3: {
      blockTime: 1_700_000_200,
      meta: { err: null, preTokenBalances: [bal(2, USDC, me, '16004700')], postTokenBalances: [bal(2, USDC, me, '4700')] },
      transaction: { message: { accountKeys: [{ pubkey: me }] } },
    },
  }
  function fake(sigs: { signature: string; blockTime: number; err: unknown }[]) {
    const calls: { method: string; params: unknown[] }[] = []
    const f: Fetch = async (_url, init) => {
      const { method, params } = JSON.parse(init!.body!)
      calls.push({ method, params })
      if (method === 'getSignaturesForAddress') {
        const until = (params[1] as { until?: string }).until
        const i = until ? sigs.findIndex((s) => s.signature === until) : -1
        return ok({ result: i >= 0 ? sigs.slice(0, i) : sigs })
      }
      if (method === 'getTransaction') return ok({ result: txs[params[0] as string] ?? null })
      return ok({ error: { message: 'unknown' } })
    }
    return { f, calls }
  }
  const now = 1_700_000_300_000
  // узел отдаёт новые сначала
  const sigs = [
    { signature: 's3', blockTime: 1_700_000_200, err: null },
    { signature: 'sErr', blockTime: 1_700_000_150, err: { InstructionError: [0, 'x'] } },
    { signature: 's2', blockTime: 1_700_000_100, err: null },
    { signature: 's1', blockTime: 1_700_000_000, err: null },
  ]

  it('находит входящий USDC по разнице балансов владельца; чужой токен, исходящие и неудачные — нет; log_index — номер mint', async () => {
    const { f, calls } = fake(sigs)
    const r = await scanSolana(f, me, ['USDC'], null, now)
    expect(r.transfers).toEqual([
      { network: 'solana', token: 'USDC', tx: 's1', log: SOL_MINTS.indexOf('USDC'), from: 'Sender', to: me, amount: '15.004700', at: new Date(1_700_000_000_000).toISOString() },
    ])
    expect(JSON.parse(r.cursor)).toEqual({ Dt7j1F1zAW9S4EcT6zYZoy7qFwyNEGDLmQbdwkM1WLee: 's3' })
    expect(calls.filter((c) => c.method === 'getTransaction').map((c) => c.params[0])).toEqual(['s1', 's2', 's3']) // неудачную не открываем
    const q = calls.find((c) => c.method === 'getSignaturesForAddress')!
    expect(q.params[0]).toBe('Dt7j1F1zAW9S4EcT6zYZoy7qFwyNEGDLmQbdwkM1WLee')
    expect(q.params[1]).toMatchObject({ commitment: 'finalized' })
  })

  it('повтор с курсором — until = последняя подпись, тот же перевод второй раз не приходит', async () => {
    const { f, calls } = fake(sigs)
    const first = await scanSolana(f, me, ['USDC'], null, now)
    const again = await scanSolana(f, me, ['USDC'], first.cursor, now)
    expect(again.transfers).toEqual([])
    expect(again.cursor).toBe(first.cursor)
    expect((calls.filter((c) => c.method === 'getSignaturesForAddress').at(-1)!.params[1] as { until?: string }).until).toBe('s3')
  })

  it('USDT ищется на своём счёте монеты (другой ATA), USDC-перевод в него не попадает', async () => {
    const { f, calls } = fake(sigs)
    const r = await scanSolana(f, me, ['USDT'], null, now)
    expect(r.transfers).toEqual([])
    const ata = calls.find((c) => c.method === 'getSignaturesForAddress')!.params[0]
    expect(ata).toBe(await ataOf(me, USDT))
    expect(ata).not.toBe('Dt7j1F1zAW9S4EcT6zYZoy7qFwyNEGDLmQbdwkM1WLee')
  })

  it('без курсора — только за 2 часа; узел не отдал транзакцию — исключение (курсор не сдвинется)', async () => {
    const old = [{ signature: 's1', blockTime: 1_700_000_000, err: null }]
    const { f, calls } = fake(old)
    const r = await scanSolana(f, me, ['USDC'], null, 1_700_000_000_000 + 3 * 3600_000)
    expect(r.transfers).toEqual([])
    expect(calls.some((c) => c.method === 'getTransaction')).toBe(false)
    const missing = fake([{ signature: 'nope', blockTime: 1_700_000_000, err: null }])
    await expect(scanSolana(missing.f, me, ['USDC'], null, now)).rejects.toThrow('SOLANA_TX_MISSING')
  })
})
