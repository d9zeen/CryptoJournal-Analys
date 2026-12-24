import { describe, expect, it } from 'vitest'
import { runSync, type SyncDeps } from './run'
import type { BybitClosedPnl } from './bybit'
import type { PmStored } from './polymarket'

const item = (orderId: string): BybitClosedPnl => ({
  symbol: 'BTCUSDT', orderId, side: 'Sell', closedSize: '0.01', cumEntryValue: '600', avgEntryPrice: '60000', cumExitValue: '610',
  avgExitPrice: '61000', closedPnl: '9.4', leverage: '10', createdTime: '1730000000000', updatedTime: String(1730000000000 + Number(orderId.slice(1))),
})

function deps(over: Partial<SyncDeps> = {}) {
  const log: { touch: [string | null, string | null][]; inserted: string[][]; expiry: (string | null)[] } = { touch: [], inserted: [], expiry: [] }
  const d: SyncDeps = {
    now: () => 1730000000000 + 3 * 86_400_000,
    cexCall: async (path, params) => {
      if (path === '/v5/user/query-api') return { retCode: 0, retMsg: 'OK', result: { readOnly: 1, expiredAt: '2027-01-01T00:00:00Z' } }
      const first = params.category === 'linear' && Number(params.endTime) >= 1730000000000
      return { retCode: 0, retMsg: 'OK', result: { list: first ? [item('o1'), item('o2'), item('o3')] : [], nextPageCursor: '' } }
    },
    existingIds: async () => new Set(['o:o1']),
    remaining: async () => null,
    insert: async ({ trades }) => {
      log.inserted.push(trades.map((t) => t.external_id))
      return { inserted: trades.length, error: null }
    },
    touch: async (c, e) => void log.touch.push([c, e]),
    setKeyExpiry: async (iso) => void log.expiry.push(iso),
    ...over,
  }
  return { d, log }
}

const conn = { id: 'c1', exchange: 'bybit', label: null, api_key: 'AbCdEf123456', cursor_at: null }

describe('runSync', () => {
  it('Bybit: новые сделки без дублей, курсор = сейчас, срок ключа сохранён', async () => {
    const { d, log } = deps()
    const r = await runSync(conn, d)
    expect(r).toEqual({ found: 3, inserted: 2, overLimit: 0 })
    expect(log.inserted).toEqual([['o:o2', 'o:o3']])
    expect(log.touch).toEqual([[new Date(d.now!()).toISOString(), null]])
    expect(log.expiry).toEqual(['2027-01-01T00:00:00Z'])
  })

  it('спот: проданное становится сделкой, баланс спрашиваем только при новых продажах; сбой спота фьючерсы не роняет', async () => {
    const at = (min: number) => new Date(1730000000000 + min * 60_000).toISOString()
    const base = { connection_id: 'c1', asset: 'SOL', quote: 'USDT', fee: 0, fee_asset: null }
    const fills = [
      { ...base, external_id: 'bb:1', side: 'buy' as const, qty: 10, price: 100, at: at(0) },
      { ...base, external_id: 'bb:2', side: 'sell' as const, qty: 10, price: 110, at: at(60) },
    ]
    let asked = 0
    const spot = { fills: async () => fills, held: async () => (asked++, {}) }
    const { d, log } = deps({ spot })
    expect(await runSync(conn, d)).toEqual({ found: 4, inserted: 3, overLimit: 0 })
    expect(log.inserted).toEqual([['o:o2', 'o:o3', 's:bb:2']])
    expect(asked).toBe(1)

    const known = deps({ spot, existingIds: async () => new Set(['o:o1', 's:bb:2']) })
    expect(await runSync(conn, known.d)).toEqual({ found: 3, inserted: 2, overLimit: 0 })
    const deleted = deps({ spot, deletedIds: async () => new Map([['s:bb:2', at(90)]]) })
    expect((await runSync(conn, deleted.d)).inserted).toBe(2)
    expect(asked).toBe(1)

    const broken = deps({ spot: { fills: async () => fills, held: async () => { throw new Error('down') } } })
    expect(await runSync(conn, broken.d)).toEqual({ found: 3, inserted: 2, overLimit: 0 })
    expect(broken.log.touch[0][1]).toBeNull()
  })

  it('та же сделка уже есть с другим номером (файлом) — не пишем второй раз', async () => {
    const asked: string[][] = []
    const { d, log } = deps({
      twins: async (_ex, list) => {
        asked.push(list.map((t) => t.external_id))
        return new Set(['o:o2'])
      },
    })
    const r = await runSync(conn, d)
    expect(asked).toEqual([['o:o2', 'o:o3']]) // o1 уже есть по номеру — двойника не ищем
    expect(r).toEqual({ found: 3, inserted: 1, overLimit: 0 })
    expect(log.inserted).toEqual([['o:o3']])
  })

  it('удалённую в дневнике сделку не возвращаем; закрылась после удаления — это новая с тем же номером', async () => {
    const closed = (n: number) => new Date(1730000000000 + n).toISOString()
    const { d, log } = deps({
      existingIds: async () => new Set(),
      // o1 удалили позже закрытия, o2 — раньше закрытия (номер занят прошлой сделкой)
      deletedIds: async () => new Map([['o:o1', closed(60_000)], ['o:o2', closed(-60_000)]]),
    })
    const r = await runSync(conn, d)
    expect(log.inserted).toEqual([['o:o2', 'o:o3']])
    expect(r).toEqual({ found: 3, inserted: 2, overLimit: 0 })
    expect(log.touch).toEqual([[new Date(d.now!()).toISOString(), null]])
  })

  describe('Bybit: время входа по исполнениям', () => {
    const T = 1730000000000
    const D = 86_400_000
    /** o1 открыта 40 дней назад, o2 / o3 — за минуты до закрытия */
    const opened: Record<string, number> = { o1: T - 40 * D, o2: T - 120_000, o3: T - 180_000 }
    const setup = (known: string[]) => {
      const fixes: unknown[] = []
      const rows: { external_id: string; entry_at: string }[] = []
      const searches: number[] = []
      const execs = ['o1', 'o2', 'o3'].flatMap((o, i) => [
        { symbol: `S${o}`.toUpperCase(), side: 'Buy', execPrice: '1', execQty: '1', execTime: String(opened[o]), execId: `in${o}`, orderId: `i${o}`, closedSize: '0', execType: 'Trade' },
        { symbol: `S${o}`.toUpperCase(), side: 'Sell', execPrice: '1', execQty: '1', execTime: String(T + i + 1), execId: `out${o}`, orderId: o, closedSize: '1', execType: 'Trade' },
      ])
      const { d } = deps({
        cexCall: async (path, params) => {
          if (path === '/v5/user/query-api') return { retCode: 0, retMsg: 'OK', result: { readOnly: 1, expiredAt: null } }
          const [from, to] = [Number(params.startTime), Number(params.endTime)]
          let list: unknown[] = []
          if (path === '/v5/execution/list') {
            if (params.symbol) searches.push(from)
            if (params.category === 'linear') list = execs.filter((e) => (!params.symbol || e.symbol === params.symbol) && Number(e.execTime) >= from && Number(e.execTime) <= to)
          } else if (params.category === 'linear' && from <= T && to >= T + 3) list = ['o1', 'o2', 'o3'].map((o) => ({ ...item(o), symbol: `S${o}`.toUpperCase() }))
          return { retCode: 0, retMsg: 'OK', result: { list, nextPageCursor: '' } }
        },
        existingIds: async () => new Set(known),
        insert: async ({ trades }) => {
          rows.push(...trades.map(({ external_id, entry_at }) => ({ external_id, entry_at })))
          return { inserted: trades.length, error: null }
        },
        sameTimeTrades: async () => [{ external_id: 'o:o1', symbol: 'SO1', market_type: 'linear', exit_at: new Date(T + 1).toISOString() }],
        fixEntryTimes: async (_ex, items) => void fixes.push(...items),
      })
      return { d, fixes, rows, searches }
    }
    const at = (o: string) => new Date(opened[o]).toISOString()
    const cursor_at = new Date(T + 2 * D).toISOString()

    it('новая сделка из долгой позиции — вход найден за окном, сразу при записи', async () => {
      const { d, rows } = setup([])
      await runSync({ ...conn, cursor_at, last_sync_at: new Date(d.now!()).toISOString() }, d)
      expect(rows).toEqual(['o1', 'o2', 'o3'].map((o) => ({ external_id: `o:${o}`, entry_at: at(o) })))
    })

    it('уже записанная без входа — дописываем; второй раз за сутки биржу не гоняем', async () => {
      const first = setup(['o:o1', 'o:o2', 'o:o3'])
      await runSync({ ...conn, cursor_at, last_sync_at: new Date(first.d.now!() - D).toISOString() }, first.d)
      expect(first.fixes).toEqual([{ external_id: 'o:o1', entry_at: at('o1'), was: new Date(T + 1).toISOString() }])
      const again = setup(['o:o1', 'o:o2', 'o:o3'])
      await runSync({ ...conn, cursor_at, last_sync_at: new Date(again.d.now!()).toISOString() }, again.d)
      expect(again.fixes).toEqual([])
      expect(again.searches).toEqual([])
    })
  })

  it('лимит Free: лишнее не пишем и курсор не двигаем', async () => {
    const { d, log } = deps({ remaining: async () => 1 })
    const r = await runSync(conn, d)
    expect(r).toEqual({ found: 3, inserted: 1, overLimit: 1 })
    expect(log.touch).toEqual([[null, null]])
  })

  it('ключ стал с правом торговли — ошибка, ничего не качаем', async () => {
    const { d, log } = deps({ cexCall: async () => ({ retCode: 0, retMsg: 'OK', result: { readOnly: 0 } }) })
    await expect(runSync(conn, d)).rejects.toMatchObject({ code: 'KEY_NOT_READONLY' })
    expect(log.inserted).toEqual([])
    expect(log.touch).toEqual([[null, 'KEY_NOT_READONLY']])
  })

  it('ключ отозван (10003) — ошибка KEY_INVALID сохраняется', async () => {
    const { d, log } = deps({ cexCall: async () => ({ retCode: 10003, retMsg: 'API key is invalid.', result: {} }) })
    await expect(runSync(conn, d)).rejects.toMatchObject({ code: 'KEY_INVALID' })
    expect(log.touch[0][1]).toMatch(/^KEY_INVALID \| 10003/)
  })

  it('лимит из базы (FREE_LIMIT_REACHED) — понятный код', async () => {
    const { d, log } = deps({ insert: async () => ({ inserted: 0, error: { message: 'FREE_LIMIT_REACHED' } }) })
    await expect(runSync(conn, d)).rejects.toMatchObject({ code: 'FREE_LIMIT' })
    expect(log.touch[0][1]).toBe('FREE_LIMIT')
  })
})

describe('runSync: биржи с ключом API (OKX, BingX, Bitget, Binance)', () => {
  const okxConn = { id: 'c2', exchange: 'okx', label: 'OKX', api_key: 'key-okx-1234', cursor_at: null }
  const pos = (posId: string) => ({
    instId: 'BTC-USDT-SWAP', posId, direction: 'long', type: '2', openAvgPx: '60000', closeAvgPx: '61000', closeTotalPos: '10',
    realizedPnl: '9.4', fee: '-0.6', fundingFee: '0', lever: '10', cTime: '1730000000000', uTime: '1730100000000',
  })
  const okxCall = (perm: string) => async (path: string) => {
    if (path === '/api/v5/account/config') return { code: '0', msg: '', data: [{ perm }] }
    if (path === '/api/v5/public/instruments') return { code: '0', msg: '', data: [{ instId: 'BTC-USDT-SWAP', ctVal: '0.001', ctType: 'linear' }] }
    return { code: '0', msg: '', data: [pos('p1'), pos('p2')] }
  }

  it('OKX: ключ только для чтения → сделки записаны, курсор = сейчас, срок ключа не трогаем', async () => {
    const { d, log } = deps({ cexCall: okxCall('read_only'), existingIds: async () => new Set() })
    const r = await runSync(okxConn, d)
    expect(r).toEqual({ found: 2, inserted: 2, overLimit: 0 })
    expect(log.inserted[0]).toEqual(['okx:p1:1730000000000', 'okx:p2:1730000000000'])
    expect(log.touch).toEqual([[new Date(d.now!()).toISOString(), null]])
    expect(log.expiry).toEqual([])
  })

  it('OKX: ключ с правом торговли — отказ, ничего не качаем', async () => {
    const { d, log } = deps({ cexCall: okxCall('read_only,trade') })
    await expect(runSync(okxConn, d)).rejects.toMatchObject({ code: 'KEY_NOT_READONLY' })
    expect(log.inserted).toEqual([])
  })

  it('ошибка ключа у биржи → понятный код (KEY_INVALID)', async () => {
    const { d, log } = deps({ cexCall: async () => ({ code: '50111', msg: 'Invalid OK-ACCESS-KEY', data: [] }) })
    await expect(runSync(okxConn, d)).rejects.toMatchObject({ code: 'KEY_INVALID' })
    expect(log.touch[0][1]).toMatch(/^KEY_INVALID \| 50111/)
  })

  it('неизвестная биржа — UNSUPPORTED', async () => {
    const { d } = deps()
    await expect(runSync({ ...okxConn, exchange: 'mexc' }, d)).rejects.toMatchObject({ code: 'UNSUPPORTED' })
  })
})

describe('runSync: Binance — комиссия в BNB у уже записанных сделок (23.12.2026)', () => {
  const T = Date.UTC(2026, 11, 7, 8, 30)
  const fill = (id: number, side: string, price: string, realizedPnl: string, commission: string, commissionAsset: string) => ({ id, orderId: id, symbol: 'SOLUSDT', side, positionSide: 'BOTH', price, qty: '10', realizedPnl, commission, commissionAsset, time: T + id * 60_000, maker: false })
  // вход — комиссия в USDT, выход — в BNB: 0,0005 BNB по 800 $ = 0,4 $
  const fills = [fill(1, 'BUY', '100', '0', '0.5', 'USDT'), fill(2, 'SELL', '110', '100', '0.0005', 'BNB')]
  const inside = (t: number, q: Record<string, unknown>) => t >= Number(q.startTime ?? 0) && t <= Number(q.endTime ?? Infinity)
  const row = (over: Partial<PmStored> = {}): PmStored => ({ external_id: 'bn:SOLUSDT|BOTH:1', entry_price: 100, exit_price: 110, exit_at: new Date(T + 120_000).toISOString().replace('Z', '+00:00'), size_usd: 1000, fee: 0.5, pnl: 99.5, pnl_manual: false, stop_loss: 95, ...over })
  const run = async (known: PmStored[], cursor_at: string | null = null) => {
    const updates: unknown[] = []
    const { d, log } = deps({
      now: () => T + 86_400_000,
      cexCall: async (path, q) => {
        if (path === '/sapi/v1/account/apiRestrictions') return { enableReading: true, enableWithdrawals: false, enableFutures: false }
        if (path === '/api/v3/account') return { uid: 1 }
        if (path === '/fapi/v1/income') return [{ symbol: 'SOLUSDT', incomeType: 'REALIZED_PNL', income: '100', time: T + 120_000, tranId: 1 }].filter((x) => inside(x.time, q))
        if (path === '/fapi/v1/userTrades') return fills.filter((f) => inside(f.time, q))
        return []
      },
      fetchFn: (async (url: string) => {
        const from = Number(new URL(url).searchParams.get('startTime'))
        return new Response(JSON.stringify([[from, '800', '800', '800', '800', '1']]))
      }) as typeof fetch,
      existingIds: async () => new Set(known.map((k) => k.external_id)),
      storedTrades: async () => known,
      updateTrades: async (_e, items) => void updates.push(...items),
    })
    const r = await runSync({ id: 'c4', exchange: 'binance', label: null, api_key: 'binance-key-1234', cursor_at }, d)
    return { r, updates, inserted: log.inserted.flat() }
  }
  it('история перечитана — недостающая комиссия дописана, PnL и R пересчитаны', async () => {
    const { r, updates, inserted } = await run([row()])
    expect(inserted).toEqual([])
    expect(r.updated).toBe(1)
    expect(updates).toHaveLength(1)
    const u = updates[0] as { external_id: string; was: string; set: { fee: number; pnl: number; r_multiple: number } }
    expect(u).toMatchObject({ external_id: 'bn:SOLUSDT|BOTH:1', was: row().exit_at })
    expect(u.set.fee).toBeCloseTo(0.9, 6)
    expect(u.set.pnl).toBeCloseTo(99.1, 6)
    expect(u.set.r_multiple).toBeCloseTo(99.1 / 50, 3)
  })
  it('правка руками, другие цены, комиссия уже верная, обычная синхронизация — не трогаем', async () => {
    for (const over of [{ pnl_manual: true }, { entry_price: 101 }, { pnl: 50 }, { fee: 0.9, pnl: 99.1 }, { size_usd: 900 }]) expect((await run([row(over)])).updates, JSON.stringify(over)).toEqual([])
    expect((await run([row()], new Date(T).toISOString())).updates).toEqual([])
  })
})

describe('runSync: Polymarket — тот же исход открыли ещё раз (21.12.2026)', () => {
  const DAY_S = 86_400
  const T = 1_793_000_000
  const now = () => (T + 10 * DAY_S) * 1000
  const row = (over: object) => ({ condition_id: '0xabcdef0123456789', title: 'BTC 150k?', outcome: 'Yes', avg_price: 0.4, total_size: 100, realized_pnl: 60, first_entry_at: T, last_event_at: T + DAY_S, ...over })
  const id = 'pm:0xabcdef0123456789:Yes'
  const was = new Date((T + DAY_S) * 1000).toISOString()
  const stored = (over: Partial<PmStored> = {}): PmStored => ({ external_id: id, entry_price: 0.4, exit_price: 1, exit_at: was, size_usd: 40, pnl: 60, pnl_manual: false, stop_loss: null, ...over })
  const conn = { id: 'c3', exchange: 'polymarket', label: null, api_key: '0x' + 'a'.repeat(40), cursor_at: new Date((T + 8 * DAY_S) * 1000).toISOString() }
  const run = async (rows: object[], known: PmStored[], c: typeof conn | (Omit<typeof conn, 'cursor_at'> & { cursor_at: null }) = conn) => {
    const updates: unknown[] = []
    const { d, log } = deps({
      now,
      polymarketGet: async () => ({ data: rows, pagination: {} }),
      existingIds: async (_e, ids) => new Set(ids.filter((x) => known.some((k) => k.external_id === x))),
      storedTrades: async () => known,
      updateTrades: async (_e, items) => void updates.push(...items),
    })
    const { updated = 0 } = await runSync(c, d)
    return { updates, updated, inserted: log.inserted.flat() }
  }

  it('общий итог по исходу изменился — обновляем записанную сделку', async () => {
    const r = await run([row({ total_size: 200, realized_pnl: 20, last_event_at: T + 9 * DAY_S })], [stored()])
    expect(r.inserted).toEqual([])
    expect(r.updated).toBe(1) // открытые страницы обновятся и без новых сделок
    expect(r.updates).toMatchObject([{ external_id: id, was, set: { pnl: 20, size_usd: 80, exit_at: new Date((T + 9 * DAY_S) * 1000).toISOString() } }])
  })
  it('биржа отдала отдельную позицию (первая покупка — после прошлого закрытия) — новая сделка', async () => {
    const r = await run([row({ first_entry_at: T + 8 * DAY_S, last_event_at: T + 9 * DAY_S, realized_pnl: -10 })], [stored()])
    expect(r).toEqual({ updates: [], updated: 0, inserted: [`${id}:${T + 9 * DAY_S}`] })
  })
  it('ничего нового или PnL поправлен руками — не трогаем', async () => {
    expect(await run([row({})], [stored()])).toEqual({ updates: [], updated: 0, inserted: [] })
    expect(await run([row({ total_size: 200, last_event_at: T + 9 * DAY_S })], [stored({ pnl_manual: true })])).toEqual({ updates: [], updated: 0, inserted: [] })
  })
  it('кошелёк подключили заново — изменившийся итог тоже замечаем', async () => {
    const r = await run([row({ total_size: 200, realized_pnl: 20, last_event_at: T + 5 * DAY_S })], [stored()], { ...conn, cursor_at: null })
    expect(r.updates).toMatchObject([{ external_id: id, set: { pnl: 20 } }])
  })
  it('первая загрузка: две отдельные позиции по одному исходу — обе сделки', async () => {
    const r = await run([row({ first_entry_at: T + 8 * DAY_S, last_event_at: T + 9 * DAY_S }), row({})], [], { ...conn, cursor_at: null })
    expect(r.inserted.sort()).toEqual([id, `${id}:${T + 9 * DAY_S}`])
  })
})

describe('runSync: биржа отказала посередине (21.12.2026)', () => {
  it('BingX: загруженное записано, ошибка показана, курсор на месте', async () => {
    const pos = { positionId: '1', symbol: 'A-USDT', positionSide: 'LONG', openTime: 1, updateTime: 2, avgPrice: '100', avgClosePrice: '110', realisedProfit: '10', netProfit: '9' }
    const { d, log } = deps({
      now: () => 5000,
      cexCall: async (path, params) => {
        if (path.endsWith('income')) return { code: 0, data: params.currency === 'USDT' ? [{ symbol: 'A-USDT' }, { symbol: 'B-USDT' }] : [] }
        if (path.endsWith('positionHistory')) return params.symbol === 'A-USDT' ? { code: 0, data: { positionHistory: [pos] } } : { code: 100410, msg: 'limit' }
        return { code: 0, data: { permissions: [2] } }
      },
      existingIds: async () => new Set(),
    })
    // курсор недавний — окон мало, тест быстрый
    await expect(runSync({ id: 'c4', exchange: 'bingx', label: null, api_key: 'key-bingx-1234', cursor_at: new Date(4000).toISOString() }, d)).rejects.toMatchObject({ code: 'RATE_LIMIT' })
    expect(log.inserted).toEqual([['bx:1']])
    expect(log.touch.map((x) => x[0])).toEqual([null])
    expect(log.touch[0][1]).toMatch(/^RATE_LIMIT/)
  })
})

describe('runSync: Lighter — длинная история (21.12.2026)', () => {
  const start = Date.UTC(2026, 0, 3)
  const H = 3_600_000
  const now = start + 300 * 24 * H
  const N = 9000 // 4500 сделок по 2 исполнения, раз в 48 минут
  const step = Math.floor((299 * 24 * H) / N)
  const all = Array.from({ length: N }, (_, i) => ({
    account_index: 12, market_id: 2, market_kind: 'perps', market_symbol: 'SOL', type: 'trade', first_trade_id: String(10_000 + i), last_trade_id: String(10_000 + i),
    is_ask: i % 2 === 1, first_timestamp: start + i * step, last_timestamp: start + i * step, position_size_before: i % 2 ? '1' : '0', size: '1', average_price: i % 2 ? '101' : '100', pnl: i % 2 ? '1' : '0', fee: '0', integrator_fee: '0',
  }))
  const PAGE = 100 // биржа отдаёт меньше, чем просим
  const conn = { id: 'c5', exchange: 'lighter', label: null, api_key: '0x' + 'a'.repeat(40) + ':12', cursor_at: null as string | null }
  const setup = (over: Partial<SyncDeps> = {}) => {
    const ids = new Set<string>()
    let calls = 0
    const { d, log } = deps({
      now: () => now,
      cexCall: async (path, p) => {
        calls++
        if (path === 'positionFunding') return { code: 200, position_fundings: [] }
        const rows = all.filter((x) => x.first_timestamp >= Number(p.start_timestamp) && x.first_timestamp < Number(p.end_timestamp))
        const at = Number(p.cursor ?? 0)
        return { code: 200, trades: rows.slice(at, at + PAGE), ...(at + PAGE < rows.length ? { next_cursor: String(at + PAGE) } : {}) }
      },
      existingIds: async (_e, list) => new Set(list.filter((x) => ids.has(x))),
      insert: async ({ trades }) => {
        for (const t of trades) ids.add(t.external_id)
        return { inserted: trades.length, error: null }
      },
      ...over,
    })
    return { d, log, ids, calls: () => calls }
  }

  it('грузится целиком за один заход: отрезок за отрезком, курсор двигается после каждого', async () => {
    const { d, log, ids, calls } = setup()
    const r = await runSync(conn, d)
    expect(ids.size).toBe(N / 2)
    expect(r).toEqual({ found: expect.any(Number), inserted: N / 2, overLimit: 0 })
    const cursors = log.touch.map((x) => Date.parse(x[0]!))
    expect(cursors.length).toBeGreaterThan(5)
    expect(cursors).toEqual([...cursors].sort((a, b) => a - b))
    expect(calls()).toBeLessThan(300) // запрос в секунду: не часы, а минуты
  })
  it('время вышло — сообщаем, до какого дня загружено; следующий заход продолжает', async () => {
    const { d, log, ids } = setup({ budgetMs: 0 })
    const first = await runSync(conn, d)
    expect(first.until).toBeGreaterThan(start)
    expect(first.until).toBeLessThan(now)
    let cursor = log.touch.at(-1)![0]
    for (let i = 0; i < 200; i++) {
      const r = await runSync({ ...conn, cursor_at: cursor }, d)
      cursor = log.touch.at(-1)![0]
      if (r.until === undefined) break
    }
    expect(ids.size).toBe(N / 2)
    expect(cursor).toBe(new Date(now).toISOString())
  })
  it('позиция длиннее отрезка — отрезок растёт вдвое, а не до всей истории', async () => {
    const D = 24 * H
    // вторая монета: позиция на 60 дней
    const eth = { ...all[0], market_id: 1, market_symbol: 'ETH' }
    const long = [
      { ...eth, first_trade_id: '1', first_timestamp: start + 100 * D, last_timestamp: start + 100 * D },
      { ...eth, first_trade_id: '2', first_timestamp: start + 160 * D, last_timestamp: start + 160 * D, is_ask: true, position_size_before: '1', average_price: '110', pnl: '10' },
    ]
    const rowsAll = [...all, ...long].sort((a, b) => a.first_timestamp - b.first_timestamp)
    let wide = 0
    const { d, ids } = setup({
      cexCall: async (path, p) => {
        if (path === 'positionFunding') return { code: 200, position_fundings: [] }
        const at = Number(p.cursor ?? 0)
        const rows = rowsAll.filter((x) => x.first_timestamp >= Number(p.start_timestamp) && x.first_timestamp < Number(p.end_timestamp))
        if (at >= PAGE * 6) wide = Math.max(wide, Number(p.end_timestamp) - Number(p.start_timestamp))
        return { code: 200, trades: rows.slice(at, at + PAGE), ...(at + PAGE < rows.length ? { next_cursor: String(at + PAGE) } : {}) }
      },
    })
    await runSync(conn, d)
    expect(ids.size).toBe(N / 2 + 1)
    expect(wide).toBeGreaterThan(0)
    expect(wide).toBeLessThan(130 * D)
  })
  it('пропущенная позиция — пометка PARTIAL, курсор всё равно двигается', async () => {
    const bad = [all[0], { ...all[1], position_size_before: '3', size: '3' }]
    const { d, log } = setup({ cexCall: async (path) => (path === 'positionFunding' ? { code: 200, position_fundings: [] } : { code: 200, trades: bad }) })
    expect(await runSync(conn, d)).toMatchObject({ inserted: 0, skipped: ['SOLUSDC'] })
    expect(log.touch).toEqual([[new Date(now).toISOString(), 'PARTIAL | SOLUSDC']])
  })
  it('пометка PARTIAL держится и после следующих синхронизаций, и после временного отказа; «Обновить» (last_error = null) её снимает', async () => {
    const empty = async (path: string) => (path === 'positionFunding' ? { code: 200, position_fundings: [] } : { code: 200, trades: [] })
    const run = async (last_error: string | null, cexCall: SyncDeps['cexCall']) => {
      const { d, log } = setup({ cexCall })
      await runSync({ ...conn, last_error }, d).catch(() => undefined)
      return log.touch.at(-1)![1]
    }
    expect(await run('PARTIAL | SOLUSDC', empty)).toBe('PARTIAL | SOLUSDC')
    expect(await run('PARTIAL | SOLUSDC', async () => { throw new Error('network') })).toBe('PARTIAL | SOLUSDC')
    expect(await run(null, empty)).toBeNull()
    expect(await run('EXCHANGE_DOWN | сеть', empty)).toBeNull()
  })
})
