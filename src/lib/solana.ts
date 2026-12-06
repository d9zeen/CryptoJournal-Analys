/**
 * Адреса Solana без библиотек: base58 и счёт монеты владельца (associated token account, ATA).
 *
 * Зачем: публичный узел PublicNode (06.12.2026) без ключа отвечает «Request blocked» на getTokenAccountsByOwner —
 * список счетов кошелька не получить. Но кошельки и биржи кладут монету на ATA, а его адрес вычисляется из
 * (владелец, программа токенов, mint) — дальше хватает обычного getMultipleAccounts.
 * Тот же код — в supabase/functions/pay-watcher/watch.ts (функции сервера собираются отдельно и src не видят).
 */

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
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'

/** 32 байта адреса или ошибка (кривой адрес / mint) */
export function pubkey(s: string): Uint8Array {
  const b = b58decode(s)
  if (b.length !== 32) throw new Error('BASE58')
  return b
}

/** счёт монеты mint у владельца owner (associated token account) — тот же адрес, что выбирают кошельки и биржи при переводе */
export async function ataOf(owner: string, mint: string, tokenProgram = TOKEN_PROGRAM): Promise<string> {
  const seeds = [...pubkey(owner), ...pubkey(tokenProgram), ...pubkey(mint)]
  const tail = [...pubkey(ATA_PROGRAM), ...new TextEncoder().encode('ProgramDerivedAddress')]
  for (let bump = 255; bump >= 0; bump--) {
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', Uint8Array.from([...seeds, bump, ...tail])))
    if (!onCurve(h)) return b58encode(h)
  }
  throw new Error('NO_PDA')
}
