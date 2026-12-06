/**
 * Чтение входящих переводов USDT / USDC на кошелёк владельца (0029) — без ключей и без касс, только публичные данные сетей.
 *  * TRON (USDT TRC-20) — TronGrid: /v1/accounts/{адрес}/transactions/trc20, только подтверждённые, по времени.
 *  * BNB Chain / Base — публичные узлы PublicNode (JSON-RPC eth_getLogs по событию Transfer на наш адрес),
 *    только блоки с запасом подтверждений; знаки после запятой — у самого контракта (decimals()), не наизусть.
 *  * TON (USDT, 0034) — toncenter v3 /jetton/transfers (без ключа: 1 запрос в секунду), адреса там raw «0:…» — сравниваем после перевода в raw.
 *  * Solana (USDT / USDC, 0034) — PublicNode JSON-RPC: getTokenAccountsByOwner там закрыт без ключа, поэтому счёт монеты владельца
 *    (associated token account) вычисляем сами (ataOf) → getSignaturesForAddress (finalized) → getTransaction → разница балансов владельца.
 * Чистые функции (fetch передаётся снаружи) — тесты в watch.test.ts, сам запуск — index.ts.
 */

export type Net = 'tron' | 'bsc' | 'base' | 'ton' | 'solana'
export type EvmNet = 'bsc' | 'base'
export type Token = 'USDT' | 'USDC'

/** контракты монет (Base USDC сверен с CoinGecko в coins.platforms; все — проверкой check в index.ts 01.12.2026: символ и decimals совпали).
 * Arbitrum убран: публичный узел PublicNode не отдаёт eth_getLogs (403) */
export const CONTRACTS: Record<Net, Partial<Record<Token, string>>> = {
  tron: { USDT: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t' },
  bsc: { USDT: '0x55d398326f99059fF775485246999027B3197955', USDC: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d' },
  base: { USDC: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' },
  // 0034: USDT в TON — jetton master (raw 0:b113a994…); mint-адреса Solana сверены с coins.platforms.solana (tether / usd-coin)
  ton: { USDT: 'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs' },
  solana: { USDT: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' },
}
export const RPC: Record<EvmNet, string> = {
  bsc: 'https://bsc-rpc.publicnode.com',
  base: 'https://base-rpc.publicnode.com',
}
export const TRONGRID = 'https://api.trongrid.io'
export const TONCENTER = 'https://toncenter.com/api/v3'
export const SOLANA_RPC = 'https://solana-rpc.publicnode.com'
/** сколько блоков ждём сверху, чтобы перевод точно не откатился */
const CONFIRM: Record<EvmNet, number> = { bsc: 15, base: 12 }
/** примерно блоков за час: с какого места смотреть, если смотрим впервые (2 часа назад) */
const PER_HOUR: Record<EvmNet, number> = { bsc: 4800, base: 1800 }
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
export async function scanEvm(f: Fetch, network: EvmNet, address: string, tokens: Token[], cursor: string | null): Promise<{ transfers: Transfer[]; cursor: string }> {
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

// ---------------------------------------------------------------- TON (0034)

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** CRC-16/XMODEM — контрольная сумма дружелюбного адреса TON */
function crc16(bytes: Uint8Array): number {
  let crc = 0
  for (const b of bytes) {
    crc ^= b << 8
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff
  }
  return crc
}

/**
 * Адрес TON → raw «0:B113…» (заглавные). Дружелюбный (EQ… / UQ…, base64url 36 байт: флаги, workchain, 32 байта, crc16) —
 * владелец вводит его, toncenter отвечает raw; EQ и UQ одного кошелька дают один raw. Кривой адрес — исключение.
 */
export function tonRaw(addr: string): string {
  const m = /^(-?\d+):([0-9a-fA-F]{64})$/.exec(addr)
  if (m) return `${Number(m[1])}:${m[2].toUpperCase()}`
  let bin: string
  try {
    bin = atob(addr.replace(/-/g, '+').replace(/_/g, '/'))
  } catch {
    throw new Error('TON_ADDRESS')
  }
  if (bin.length !== 36) throw new Error('TON_ADDRESS')
  const b = Uint8Array.from(bin, (c) => c.charCodeAt(0))
  if (crc16(b.subarray(0, 34)) !== ((b[34] << 8) | b[35])) throw new Error('TON_ADDRESS')
  const wc = b[1] === 0xff ? -1 : b[1]
  return `${wc}:${[...b.subarray(2, 34)].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase()}`
}
const sameTon = (a: string | null | undefined, rawB: string) => {
  try {
    return Boolean(a) && tonRaw(a!) === rawB
  } catch {
    return false
  }
}

type TonTransfer = {
  source: string | null
  destination: string
  amount: string
  jetton_master: string
  transaction_hash: string
  transaction_lt: string
  transaction_now: number
  transaction_aborted: boolean
}
/** переводов в одной странице toncenter и не больше стольких страниц за запуск */
export const TON_PAGE = 100

/**
 * Входящие USDT (jetton) на address в TON после cursor (logical time последнего перевода строкой); первый раз — с двух часов назад.
 * Только транзакции без aborted. to — адрес как в счёте (дружелюбный), чтобы pay_record_transfer нашёл счёт.
 */
export async function scanTon(f: Fetch, address: string, cursor: string | null, now = Date.now(), wait = sleep): Promise<{ transfers: Transfer[]; cursor: string }> {
  const me = tonRaw(address)
  const master = tonRaw(CONTRACTS.ton.USDT!)
  let last: bigint | null = cursor ? BigInt(cursor) : null
  const out: Transfer[] = []
  for (let page = 0; page < 5; page++) {
    if (page) await wait(1100) // без ключа toncenter пускает 1 запрос в секунду
    const q = new URLSearchParams({
      owner_address: address,
      direction: 'in',
      jetton_master: CONTRACTS.ton.USDT!,
      sort: 'asc',
      limit: String(TON_PAGE),
      offset: String(page * TON_PAGE),
    })
    if (cursor) q.set('start_lt', String(BigInt(cursor) + 1n))
    else q.set('start_utime', String(Math.floor(now / 1000) - 2 * 3600))
    const r = await f(`${TONCENTER}/jetton/transfers?${q}`, { headers: { Accept: 'application/json' } })
    if (!r.ok) throw new Error(`TONCENTER_HTTP_${r.status}`)
    const list = ((await r.json()) as { jetton_transfers?: TonTransfer[] }).jetton_transfers ?? []
    for (const t of list) {
      const lt = BigInt(t.transaction_lt)
      if (last === null || lt > last) last = lt
      if (t.transaction_aborted) continue
      if (!sameTon(t.destination, me) || !sameTon(t.jetton_master, master)) continue
      out.push({
        network: 'ton',
        token: 'USDT',
        tx: t.transaction_hash,
        log: 0,
        from: t.source ?? '',
        to: address,
        amount: toAmount(t.amount, 6),
        at: new Date(t.transaction_now * 1000).toISOString(),
      })
    }
    if (list.length < TON_PAGE) break
  }
  return { transfers: out, cursor: last === null ? (cursor ?? '') : String(last) }
}

// ---------------------------------------------------------------- Solana (0034)

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
export function b58decode(s: string): Uint8Array {
  let n = 0n
  for (const c of s) {
    const i = B58.indexOf(c)
    if (i < 0) throw new Error('BASE58')
    n = n * 58n + BigInt(i)
  }
  const bytes: number[] = []
  while (n > 0n) {
    bytes.unshift(Number(n & 0xffn))
    n >>= 8n
  }
  for (const c of s) {
    if (c !== '1') break
    bytes.unshift(0)
  }
  return Uint8Array.from(bytes)
}
export function b58encode(b: Uint8Array): string {
  let n = 0n
  for (const x of b) n = (n << 8n) | BigInt(x)
  let s = ''
  while (n > 0n) {
    s = B58[Number(n % 58n)] + s
    n /= 58n
  }
  for (const x of b) {
    if (x !== 0) break
    s = '1' + s
  }
  return s
}

// ed25519: точка на кривой или нет (адрес программы — PDA — обязан быть НЕ на кривой)
const P = 2n ** 255n - 19n
const mod = (a: bigint) => ((a % P) + P) % P
function pow(b: bigint, e: bigint): bigint {
  let r = 1n
  b = mod(b)
  while (e > 0n) {
    if (e & 1n) r = mod(r * b)
    b = mod(b * b)
    e >>= 1n
  }
  return r
}
const D = mod(-121665n * pow(121666n, P - 2n))
const SQRT_M1 = pow(2n, (P - 1n) / 4n)
export function onCurve(bytes: Uint8Array): boolean {
  const le = [...bytes].reverse()
  const top = le[0]
  le[0] = top & 0x7f
  const y = le.reduce((acc, x) => (acc << 8n) | BigInt(x), 0n)
  if (y >= P) return false
  const y2 = mod(y * y)
  const u = mod(y2 - 1n)
  const v = mod(D * y2 + 1n)
  const v3 = mod(v * v * v)
  let x = mod(u * v3 * pow(u * v3 * v3 * v, (P - 5n) / 8n))
  const vx2 = mod(v * x * x)
  if (vx2 === u) {
    /* корень найден */
  } else if (vx2 === mod(-u)) x = mod(x * SQRT_M1)
  else return false
  if (x === 0n && top & 0x80) return false
  return true
}

export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'

/** счёт монеты mint у владельца owner (associated token account) — тот же адрес, что выбирают кошельки и биржи при переводе */
export async function ataOf(owner: string, mint: string, tokenProgram = TOKEN_PROGRAM): Promise<string> {
  const seeds = [b58decode(owner), b58decode(tokenProgram), b58decode(mint)]
  const tail = [...b58decode(ATA_PROGRAM), ...new TextEncoder().encode('ProgramDerivedAddress')]
  for (let bump = 255; bump >= 0; bump--) {
    const buf = Uint8Array.from([...seeds.flatMap((s) => [...s]), bump, ...tail])
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', buf))
    if (!onCurve(h)) return b58encode(h)
  }
  throw new Error('NO_PDA')
}

/** номер монеты в списке — log_index перевода (одна подпись может нести и USDT, и USDC: уникальность network + tx + log_index) */
export const SOL_MINTS: Token[] = ['USDT', 'USDC']

type Sig = { signature: string; blockTime?: number | null; err: unknown }
type TokenBal = { accountIndex: number; mint: string; owner?: string; uiTokenAmount: { amount: string; decimals: number } }
type SolTx = {
  blockTime?: number | null
  meta: { err: unknown; preTokenBalances?: TokenBal[]; postTokenBalances?: TokenBal[] } | null
  transaction: { message: { accountKeys: ({ pubkey: string } | string)[] } }
}

/** подписи счёта новее until (новые сначала у узла → отдаём по порядку времени); без until — за 2 часа. До 5 страниц по 100 */
async function signaturesOf(f: Fetch, account: string, until: string | undefined, now: number): Promise<{ list: Sig[]; newest?: string }> {
  const got: Sig[] = []
  let before: string | undefined
  for (let page = 0; page < 5; page++) {
    const opts: Record<string, unknown> = { limit: 100, commitment: 'finalized' }
    if (until) opts.until = until
    if (before) opts.before = before
    const r = (await rpc<Sig[]>(f, SOLANA_RPC, 'getSignaturesForAddress', [account, opts])) ?? []
    let stop = r.length < 100
    for (const s of r) {
      if (!until && s.blockTime && s.blockTime * 1000 < now - 2 * 3600_000) {
        stop = true
        break
      }
      got.push(s)
    }
    if (stop || !r.length) break
    before = r[r.length - 1].signature
  }
  return { list: [...got].reverse(), newest: got[0]?.signature }
}

/**
 * Входящие USDT / USDC на address в Solana. cursor — JSON { счёт монеты: последняя подпись }; первый раз — за 2 часа.
 * Сумма — postTokenBalances − preTokenBalances владельца по этому mint (только > 0); неудачные транзакции пропускаем.
 * Ошибка узла — исключение: курсор не сдвинется, следующий запуск повторит.
 */
export async function scanSolana(f: Fetch, address: string, tokens: Token[], cursor: string | null, now = Date.now()): Promise<{ transfers: Transfer[]; cursor: string }> {
  let prev: Record<string, string> = {}
  try {
    prev = cursor ? (JSON.parse(cursor) as Record<string, string>) : {}
  } catch {
    prev = {}
  }
  const next = { ...prev }
  const out: Transfer[] = []
  for (const token of SOL_MINTS) {
    const mint = CONTRACTS.solana[token]
    if (!tokens.includes(token) || !mint) continue
    const ata = await ataOf(address, mint)
    const { list, newest } = await signaturesOf(f, ata, prev[ata], now)
    for (const s of list) {
      if (s.err) continue
      const tx = await rpc<SolTx | null>(f, SOLANA_RPC, 'getTransaction', [s.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'finalized' }])
      if (!tx) throw new Error('SOLANA_TX_MISSING')
      if (!tx.meta || tx.meta.err) continue
      const mine = (b: TokenBal) => b.mint === mint && b.owner === address
      const sum = (bs: TokenBal[] | undefined) => (bs ?? []).filter(mine).reduce((a, b) => a + BigInt(b.uiTokenAmount.amount), 0n)
      const delta = sum(tx.meta.postTokenBalances) - sum(tx.meta.preTokenBalances)
      if (delta <= 0n) continue
      const decimals = [...(tx.meta.postTokenBalances ?? [])].find(mine)?.uiTokenAmount.decimals ?? 6
      // отправитель — тот, у кого этой монеты стало меньше; не нашли — плательщик комиссии
      const post = new Map((tx.meta.postTokenBalances ?? []).map((b) => [b.accountIndex, BigInt(b.uiTokenAmount.amount)]))
      const payer = (tx.meta.preTokenBalances ?? []).find((b) => b.mint === mint && b.owner && b.owner !== address && BigInt(b.uiTokenAmount.amount) > (post.get(b.accountIndex) ?? 0n))
      const k0 = tx.transaction.message.accountKeys[0]
      out.push({
        network: 'solana',
        token,
        tx: s.signature,
        log: SOL_MINTS.indexOf(token),
        from: payer?.owner ?? (typeof k0 === 'string' ? k0 : k0?.pubkey ?? ''),
        to: address,
        amount: toAmount(delta, decimals),
        at: tx.blockTime ? new Date(tx.blockTime * 1000).toISOString() : null,
      })
    }
    if (newest) next[ata] = newest
  }
  return { transfers: out, cursor: JSON.stringify(next) }
}
