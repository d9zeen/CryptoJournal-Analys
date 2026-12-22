// Одна реализация для exchange-proxy и sync-worker. Адрес сервера и счёт не берём из параметров клиента.
const base = 'https://mainnet.zklighter.elliot.ai/api/v1/'
type Params = Record<string, unknown>
type Reserve = () => Promise<number>

export async function callLighter(
  key: string, method: string, params: Params, reserve: Reserve, secret: string | null = null, fetchFn: typeof fetch = fetch,
) {
  const q = new URLSearchParams()
  const lookup = method === 'accountsByL1Address'
  if (lookup) {
    if (!/^0x[\da-f]{40}$/i.test(key) || secret) throw new Error('BAD_WALLET')
    q.set('l1_address', key.toLowerCase())
  } else {
    const match = /^0x[\da-f]{40}:(\d{1,15})$/.exec(key)
    if (!match || !['trades', 'aggregatedTrades', 'positionFunding'].includes(method)) throw new Error('NOT_ALLOWED')
    q.set('account_index', match[1])
    if (method !== 'positionFunding') q.set('market_type', 'perp')
    q.set('limit', method === 'aggregatedTrades' ? '1000' : '100')
    if (method !== 'trades') {
      for (const field of ['start_timestamp', 'end_timestamp']) {
        const value = Number(params[field])
        if (!Number.isSafeInteger(value) || value <= 0) throw new Error('BAD_REQUEST')
        q.set(field, String(value))
      }
    }
    if (method === 'trades') {
      if (!Number.isSafeInteger(params.market_id)) throw new Error('BAD_REQUEST')
      q.set('market_id', String(params.market_id))
      q.set('sort_by', 'timestamp')
      if (!Number.isSafeInteger(params.from)) throw new Error('BAD_REQUEST')
      if (!params.cursor) q.set('from', String(params.from))
    }
    if (secret) {
      const token = /^ro:(\d+):single:(\d{10}):[a-fA-F0-9]+$/.exec(secret)
      if (!token || token[1] !== match[1] || Number(token[2]) * 1000 <= Date.now()) return { code: 401, token: true }
    }
  }
  if (params.cursor) {
    if (typeof params.cursor !== 'string' || params.cursor.length > 1024) throw new Error('BAD_CURSOR')
    q.set('cursor', params.cursor)
  }
  // Резервируем место в общей очереди также для повторных запросов.
  for (let attempt = 0; attempt < 3; attempt++) {
    const wait = await reserve()
    if (!Number.isFinite(wait) || wait < 0) return { code: 429 }
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait))
    const res = await fetchFn(base + method + '?' + q, {
      method: 'GET', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: secret ? { Authorization: secret } : {},
    })
    if (res.status === 429) {
      const retry = Math.max(2 ** attempt, Number(res.headers.get('Retry-After')) || 0)
      if (retry > 15 || attempt === 2) return { code: 429 }
      await new Promise((resolve) => setTimeout(resolve, retry * 1000))
      continue
    }
    // token — отказали при сохранённом токене (сломан он); без токена отказ временный
    if (!res.ok) return secret ? { code: res.status, token: true } : { code: res.status }
    // Не пересылаем клиенту диагностические сообщения или заголовки биржи.
    const data = await res.json()
    if (data?.code !== 200) return { code: Number(data?.code) || 502, ...(secret ? { token: true } : {}) }
    if (secret && JSON.stringify(data).includes(secret)) return { code: 502 }
    const next_cursor = data.next_cursor
    if (lookup) {
      const accounts = (data.sub_accounts ?? []).filter((a: Params) =>
        String(a.l1_address).toLowerCase() === key.toLowerCase() && (a.account_type === 0 || a.account_type === 1) &&
        Number.isSafeInteger(a.index) && a.status !== 0)
      return { code: 200, next_cursor, accounts: accounts.map((a: Params) => ({ index: a.index, main: a.account_type === 0 })) }
    }
    return method === 'positionFunding'
      ? { code: 200, next_cursor, position_fundings: data.position_fundings }
      : { code: 200, next_cursor, trades: data.trades }
  }
  return { code: 429 }
}
