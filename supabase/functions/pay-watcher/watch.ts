/**
 * Чтение входящих переводов USDT / USDC на кошелёк владельца (0029) — без ключей и без касс, только публичные данные сетей.
 *  * TRON (USDT TRC-20) — TronGrid: /v1/accounts/{адрес}/transactions/trc20, только подтверждённые, по времени.
 *  * BNB Chain / Base — публичные узлы PublicNode (JSON-RPC eth_getLogs по событию Transfer на наш адрес),
 *    только блоки с запасом подтверждений; знаки после запятой — у самого контракта (decimals()), не наизусть.
 * Чистые функции (fetch передаётся снаружи) — тесты в watch.test.ts, сам запуск — index.ts.
 */

export type Net = 'tron' | 'bsc' | 'base'
export type Token = 'USDT' | 'USDC'

/** контракты монет (Base USDC сверен с CoinGecko в coins.platforms; все — проверкой check в index.ts 01.12.2026: символ и decimals совпали).
 * Arbitrum убран: публичный узел PublicNode не отдаёт eth_getLogs (403) */
export const CONTRACTS: Record<Net, Partial<Record<Token, string>>> = {
  tron: { USDT: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t' },
  bsc: { USDT: '0x55d398326f99059fF775485246999027B3197955', USDC: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d' },
  base: { USDC: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' },
}
export const RPC: Record<Exclude<Net, 'tron'>, string> = {
  bsc: 'https://bsc-rpc.publicnode.com',
  base: 'https://base-rpc.publicnode.com',
}
export const TRONGRID = 'https://api.trongrid.io'
/** сколько блоков ждём сверху, чтобы перевод точно не откатился */
const CONFIRM: Record<Exclude<Net, 'tron'>, number> = { bsc: 15, base: 12 }
/** примерно блоков за час: с какого места смотреть, если смотрим впервые (2 часа назад) */
const PER_HOUR: Record<Exclude<Net, 'tron'>, number> = { bsc: 4800, base: 1800 }
/** блоков в одном eth_getLogs и не больше стольких запросов за запуск (догоняем постепенно) */
export const CHUNK = 2000
export const MAX_CHUNKS = 20
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'

export type Transfer = { network: Net; token: Token; tx: string; log: number; from: string; to: string; amount: string; at: string | null }
export type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>

/** целое число из сети + знаки после запятой → строка с 6 знаками (лишние отбрасываем: 18 знаков у BNB Chain) */
export function toAmount(raw: string | bigint, decimals: number): string {
  let v = typeof raw === 'bigint' ? raw : raw.startsWith('0x') ? BigInt(raw) : BigInt(raw || '0')
  if (decimals > 6) v = v / 10n ** BigInt(decimals - 6)
  else if (decimals < 6) v = v * 10n ** BigInt(6 - decimals)
  const s = v.toString().padStart(7, '0')
  return `${s.slice(0, -6)}.${s.slice(-6)}`
}

/** адрес 0x… → тема события Transfer (32 байта) */
export const topicOf = (addr: string) => '0x' + addr.toLowerCase().replace(/^0x/, '').padStart(64, '0')
const addrOfTopic = (t: string) => '0x' + t.slice(-40)

async function rpc<T>(f: Fetch, url: string, method: string, params: unknown[]): Promise<T> {
  const r = await f(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  if (!r.ok) throw new Error(`RPC_HTTP_${r.status}`)
  const j = (await r.json()) as { result?: T; error?: { message?: string } }
  if (j.error) throw new Error(`RPC_${j.error.message ?? 'ERROR'}`)
  return j.result as T
}

type Log = { address: string; topics: string[]; data: string; transactionHash: string; logIndex: string; blockNumber: string }

/**
 * Переводы монет tokens на address в EVM-сети с блока после cursor (номер блока строкой) до последнего подтверждённого.
 * Первый раз — с двух часов назад; отстали больше чем на MAX_CHUNKS × CHUNK блоков — догоняем с конца (старьё не нужно: счёт живёт час).
 */
export async function scanEvm(f: Fetch, network: Exclude<Net, 'tron'>, address: string, tokens: Token[], cursor: string | null): Promise<{ transfers: Transfer[]; cursor: string }> {
  const url = RPC[network]
  const latest = Number(BigInt(await rpc<string>(f, url, 'eth_blockNumber', [])))
  const safe = latest - CONFIRM[network]
  let from = cursor ? Number(cursor) + 1 : safe - PER_HOUR[network] * 2
  if (safe - from > CHUNK * MAX_CHUNKS) from = safe - CHUNK * MAX_CHUNKS
  if (from > safe) return { transfers: [], cursor: cursor ?? String(safe) }
  const byAddr = new Map<string, Token>()
  const decimals = new Map<Token, number>()
  for (const t of tokens) {
    const c = CONTRACTS[network][t]
    if (!c) continue
    byAddr.set(c.toLowerCase(), t)
    decimals.set(t, Number(BigInt(await rpc<string>(f, url, 'eth_call', [{ to: c, data: '0x313ce567' }, 'latest'])))) // decimals()
  }
  const out: Transfer[] = []
  for (let a = from; a <= safe; a += CHUNK) {
    const b = Math.min(safe, a + CHUNK - 1)
    const logs = await rpc<Log[]>(f, url, 'eth_getLogs', [
      { fromBlock: '0x' + a.toString(16), toBlock: '0x' + b.toString(16), address: [...byAddr.keys()], topics: [TRANSFER, null, topicOf(address)] },
    ])
    for (const l of logs ?? []) {
      const token = byAddr.get(l.address.toLowerCase())
      if (!token || l.topics[0] !== TRANSFER || l.topics.length < 3) continue
      out.push({
        network,
        token,
        tx: l.transactionHash,
        log: Number(BigInt(l.logIndex)),
        from: addrOfTopic(l.topics[1]),
        to: addrOfTopic(l.topics[2]),
        amount: toAmount(l.data, decimals.get(token) ?? 18),
        at: null,
      })
    }
  }
  return { transfers: out, cursor: String(safe) }
}

type TronTx = { transaction_id: string; token_info?: { address?: string; decimals?: number }; block_timestamp: number; from: string; to: string; type?: string; value: string }

/** Переводы USDT TRC-20 на address после cursor (время в мс строкой); первый раз — с двух часов назад. До 5 страниц по 200 */
export async function scanTron(f: Fetch, address: string, cursor: string | null, now = Date.now()): Promise<{ transfers: Transfer[]; cursor: string }> {
  const min = cursor ? Number(cursor) + 1 : now - 2 * 3600_000
  let last = cursor ? Number(cursor) : min - 1
  const out: Transfer[] = []
  let fingerprint = ''
  for (let page = 0; page < 5; page++) {
    const q = new URLSearchParams({
      only_to: 'true',
      only_confirmed: 'true',
      limit: '200',
      contract_address: CONTRACTS.tron.USDT!,
      min_timestamp: String(min),
      order_by: 'block_timestamp,asc',
    })
    if (fingerprint) q.set('fingerprint', fingerprint)
    const r = await f(`${TRONGRID}/v1/accounts/${address}/transactions/trc20?${q}`, { headers: { Accept: 'application/json' } })
    if (!r.ok) throw new Error(`TRONGRID_HTTP_${r.status}`)
    const j = (await r.json()) as { data?: TronTx[]; meta?: { fingerprint?: string } }
    for (const t of j.data ?? []) {
      if (t.type && t.type !== 'Transfer') continue
      if (t.to !== address || t.token_info?.address !== CONTRACTS.tron.USDT) continue
      out.push({ network: 'tron', token: 'USDT', tx: t.transaction_id, log: 0, from: t.from, to: t.to, amount: toAmount(t.value, t.token_info?.decimals ?? 6), at: new Date(t.block_timestamp).toISOString() })
      last = Math.max(last, t.block_timestamp)
    }
    fingerprint = j.meta?.fingerprint ?? ''
    if (!fingerprint) break
  }
  return { transfers: out, cursor: String(last) }
}
