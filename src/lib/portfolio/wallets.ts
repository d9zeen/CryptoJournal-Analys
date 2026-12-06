/**
 * Портфель, кошельки (0021): монеты на адресе EVM (одним адресом — шесть сетей) и Solana. Только чтение публичных данных, без ключей.
 *
 * Где спрашиваем: публичные узлы PublicNode (JSON-RPC, без ключа; браузер ходит напрямую — адреса в CSP, сервер — так же).
 * Какие монеты: только из нашего списка (coins.platforms — адреса контрактов CoinGecko у топ-500 и монет, которые держат).
 * Поэтому спам-раздачи («claim reward») в портфель не попадают, а запросов немного: balanceOf у известных контрактов пачками.
 *
 *  - EVM: eth_getBalance (ETH / BNB / POL) + eth_call balanceOf(address) у контрактов сети; у ненулевых — decimals();
 *  - Solana: getBalance (SOL) + getMultipleAccounts по счетам монет (ATA) из coins.platforms.solana — обычные токены и Token-2022.
 *    Адреса счетов вычисляем сами (lib/solana.ts ataOf): getTokenAccountsByOwner у PublicNode без ключа закрыт (06.12.2026, «Request blocked»),
 *    и узел отклонял всю пачку — у кошелька не обновлялся даже SOL. Монета на не-ATA счёте (редкость) не видна.
 *    Пределы PublicNode без ключа (проверено 06.12.2026): в getMultipleAccounts — до 10 счетов, в пачке — один такой вызов;
 *    поэтому счета идут запросами по 10, несколько одновременно (~140 монет × 2 программы — 29 запросов, ~0,3 с).
 * Сеть не ответила — ошибка целиком: старые балансы остаются (replace_holdings не вызывается), в следующий раз попробуем снова.
 */

import { ataOf, pubkey, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from '@/lib/solana'

/** Монета с адресами контрактов (из coins) */
export type CoinPlatforms = { symbol: string; platforms: Record<string, string> | null }
export type WalletBalance = { account: 'wallet'; symbol: string; amount: number }

export const EVM_CHAINS = [
  { id: 'ethereum', rpc: 'https://ethereum-rpc.publicnode.com', native: 'ETH' },
  { id: 'arbitrum-one', rpc: 'https://arbitrum-one-rpc.publicnode.com', native: 'ETH' },
  { id: 'base', rpc: 'https://base-rpc.publicnode.com', native: 'ETH' },
  { id: 'optimistic-ethereum', rpc: 'https://optimism-rpc.publicnode.com', native: 'ETH' },
  { id: 'binance-smart-chain', rpc: 'https://bsc-rpc.publicnode.com', native: 'BNB' },
  { id: 'polygon-pos', rpc: 'https://polygon-bor-rpc.publicnode.com', native: 'POL' },
] as const
export const SOLANA_RPC = 'https://solana-rpc.publicnode.com'
const TOKEN_PROGRAMS = [TOKEN_PROGRAM, TOKEN_2022_PROGRAM]
/** счетов в одном getMultipleAccounts: PublicNode без ключа — не больше 10 (и один такой вызов в пачке) */
const ACCOUNTS_PER_CALL = 10
/** запросов getMultipleAccounts одновременно (вежливо к бесплатному узлу) */
const SOLANA_PARALLEL = 6

/** Запросов в одной пачке JSON-RPC (публичные узлы режут большие пачки) */
const BATCH = 40

export const isEvmAddress = (a: string) => /^0x[0-9a-f]{40}$/.test(a)
export const isSolanaAddress = (a: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a)

type RpcReq = { method: string; params: unknown[] }
type RpcRes = { id?: number; result?: unknown; error?: { message?: string } }

/**
 * Пачка JSON-RPC → ответы по порядку. Ошибка сети / узла — исключение; ошибка одного запроса — тоже,
 * а с soft = true — null на его месте (контракт монеты отказал — не повод терять весь кошелёк).
 */
export async function rpcBatch(url: string, reqs: RpcReq[], fetchFn: typeof fetch = fetch, soft = false): Promise<unknown[]> {
  const out: unknown[] = []
  for (let i = 0; i < reqs.length; i += BATCH) {
    const part = reqs.slice(i, i + BATCH)
    const res = await fetchFn(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(part.map((r, k) => ({ jsonrpc: '2.0', id: k, method: r.method, params: r.params }))),
    })
    if (!res.ok) throw new Error(`RPC_HTTP_${res.status} network`)
    const body = (await res.json()) as RpcRes[] | RpcRes
    const list = Array.isArray(body) ? body : [body]
    const byId = new Map(list.map((x) => [x.id, x]))
    for (let k = 0; k < part.length; k++) {
      const r = byId.get(k)
      if (r && !r.error) out.push(r.result)
      // soft: «пусто» только если контракт сам отказал (revert — у него нет balanceOf / decimals); сбой узла, лимит частоты —
      // ошибка всего обновления, иначе монета на час пропадёт из портфеля и на графике будет ложный провал (аудит 19.11.2026)
      else if (soft && r && /revert/i.test(String(r.error?.message ?? ''))) out.push(null)
      else throw new Error(`RPC_ERROR ${r?.error?.message ?? 'no answer'} network`)
    }
  }
  return out
}

const hexToBig = (v: unknown): bigint => (typeof v === 'string' && /^0x[0-9a-f]*$/i.test(v) && v.length > 2 ? BigInt(v.slice(0, 66)) : 0n)
/** Целое число в мельчайших единицах → обычное (10^decimals) */
export function units(raw: bigint, decimals: number): number {
  if (raw <= 0n) return 0
  const d = BigInt(10) ** BigInt(Math.min(Math.max(decimals, 0), 36))
  return Number(raw / d) + Number(raw % d) / Number(d)
}
const pad = (addr: string) => addr.slice(2).padStart(64, '0')

/** Монеты одной сети: адрес контракта → символ (у одного контракта — монета с большей капитализацией, она в списке раньше) */
function tokensOn(chain: string, coins: CoinPlatforms[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const c of coins) {
    const addr = c.platforms?.[chain]
    if (addr && !out.has(addr)) out.set(addr, c.symbol)
  }
  return out
}

/** Одна сеть EVM: родная монета + токены из нашего списка */
export async function evmChainBalances(chain: (typeof EVM_CHAINS)[number], address: string, coins: CoinPlatforms[], fetchFn: typeof fetch = fetch): Promise<WalletBalance[]> {
  const tokens = [...tokensOn(chain.id, coins)]
  const first = await rpcBatch(
    chain.rpc,
    [
      { method: 'eth_getBalance', params: [address, 'latest'] },
      ...tokens.map(([contract]) => ({ method: 'eth_call', params: [{ to: contract, data: `0x70a08231${pad(address)}` }, 'latest'] })),
    ],
    fetchFn,
    true,
  )
  if (first[0] === null) throw new Error(`RPC_ERROR ${chain.id} balance network`)
  const out: WalletBalance[] = []
  const native = units(hexToBig(first[0]), 18)
  if (native > 0) out.push({ account: 'wallet', symbol: chain.native, amount: native })
  const held = tokens.map(([contract, symbol], i) => ({ contract, symbol, raw: hexToBig(first[i + 1]) })).filter((x) => x.raw > 0n)
  if (!held.length) return out
  const decs = await rpcBatch(chain.rpc, held.map((x) => ({ method: 'eth_call', params: [{ to: x.contract, data: '0x313ce567' }, 'latest'] })), fetchFn, true)
  held.forEach((x, i) => {
    // decimals не ответил — монету пропускаем (иначе можно ошибиться в миллиард раз)
    if (decs[i] === null) return
    const d = Number(hexToBig(decs[i]))
    const amount = units(x.raw, d <= 36 ? d : 18)
    if (amount > 0) out.push({ account: 'wallet', symbol: x.symbol, amount })
  })
  return out
}

/** Все сети EVM одним адресом (сети спрашиваем одновременно) */
export async function evmBalances(address: string, coins: CoinPlatforms[], fetchFn: typeof fetch = fetch): Promise<WalletBalance[]> {
  const addr = address.toLowerCase()
  if (!isEvmAddress(addr)) throw new Error('BAD_WALLET')
  const parts = await Promise.all(EVM_CHAINS.map((c) => evmChainBalances(c, addr, coins, fetchFn)))
  return parts.flat()
}

type TokenInfo = { mint?: unknown; owner?: unknown; tokenAmount?: { amount?: unknown; decimals?: unknown } }
type ParsedAccount = { data?: { parsed?: { info?: TokenInfo } } } | null

/** Solana: SOL + токены из нашего списка (счёт монеты владельца по каждому mint, обе программы токенов) */
export async function solanaBalances(address: string, coins: CoinPlatforms[], fetchFn: typeof fetch = fetch): Promise<WalletBalance[]> {
  if (!isSolanaAddress(address)) throw new Error('BAD_WALLET')
  try {
    pubkey(address)
  } catch {
    throw new Error('BAD_WALLET')
  }
  const slots: { ata: string; mint: string; symbol: string }[] = []
  for (const [mint, symbol] of tokensOn('solana', coins)) {
    for (const program of TOKEN_PROGRAMS) {
      try {
        slots.push({ ata: await ataOf(address, mint, program), mint, symbol })
      } catch {
        // кривой mint в списке монет — пропускаем
      }
    }
  }
  const pages: (typeof slots)[] = []
  for (let i = 0; i < slots.length; i += ACCOUNTS_PER_CALL) pages.push(slots.slice(i, i + ACCOUNTS_PER_CALL))
  const accounts = (pg: typeof slots) => ({ method: 'getMultipleAccounts', params: [pg.map((x) => x.ata), { encoding: 'jsonParsed' }] })
  // первый запрос — SOL и первые 10 счетов одной пачкой, остальные — по одному getMultipleAccounts, не больше SOLANA_PARALLEL сразу
  const [bal, first] = await rpcBatch(SOLANA_RPC, [{ method: 'getBalance', params: [address] }, ...(pages.length ? [accounts(pages[0])] : [])], fetchFn)
  const answers: unknown[] = [first]
  let next = 1
  const worker = async () => {
    while (next < pages.length) {
      const i = next++
      answers[i] = (await rpcBatch(SOLANA_RPC, [accounts(pages[i])], fetchFn))[0]
    }
  }
  await Promise.all(Array.from({ length: Math.min(SOLANA_PARALLEL, pages.length) }, worker))
  const out: WalletBalance[] = []
  const lamports = Number((bal as { value?: unknown })?.value ?? 0)
  if (Number.isFinite(lamports) && lamports > 0) out.push({ account: 'wallet', symbol: 'SOL', amount: lamports / 1e9 })
  pages.forEach((pg, i) => {
    const list = ((answers[i] as { value?: ParsedAccount[] })?.value ?? []) as ParsedAccount[]
    pg.forEach((slot, k) => {
      const info = list[k]?.data?.parsed?.info
      // счёт есть, это та монета и этот владелец — иначе пусто (счёта ещё нет — null)
      if (!info || info.mint !== slot.mint || info.owner !== address) return
      const raw = typeof info.tokenAmount?.amount === 'string' && /^\d{1,40}$/.test(info.tokenAmount.amount) ? BigInt(info.tokenAmount.amount) : 0n
      const amount = units(raw, Number(info.tokenAmount?.decimals ?? 0))
      if (amount > 0) out.push({ account: 'wallet', symbol: slot.symbol, amount })
    })
  })
  return out
}
