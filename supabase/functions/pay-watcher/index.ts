/**
 * pay-watcher — проверка оплат тарифов криптой на кошелёк владельца (0029). Работает само, без открытого сайта и без владельца.
 *
 * Кто вызывает: только база (pg_cron cj-pay каждую минуту → public.dispatch_pay_watch → pg_net, и только пока есть открытые счета)
 * с секретом cj_sync_secret из Vault в заголовке x-sync-secret. Из браузера — 403 (verify_jwt = false).
 *
 * За запуск: какие сети и адреса смотреть (pay_watch_targets) → входящие переводы с прошлого раза (watch.ts: TronGrid, PublicNode EVM / Solana, toncenter)
 * → каждый в pay_record_transfer: сумма совпала со счётом — тариф включается / продлевается сам; нет — перевод ждёт админа.
 * Ошибка сети — курсор не двигается, следующий запуск попробует снова (переводы не теряются).
 * { check: true } — проверка контрактов (symbol / decimals) и доступа к сетям, для выкладки.
 * Выкладка: Supabase → Edge Functions → pay-watcher (index.ts + watch.ts), verify_jwt = false.
 */
import { createClient } from 'jsr:@supabase/supabase-js@2'
import { CONTRACTS, RPC, SOLANA_RPC, TONCENTER, scanEvm, scanSolana, scanTon, scanTron, tonRaw, type Fetch, type Net, type Token, type Transfer } from './watch.ts'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const f: Fetch = (url, init) => fetch(url, init)

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'METHOD' }, 405)
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const { data: ok } = await admin.rpc('sync_secret_ok', { p_secret: req.headers.get('x-sync-secret') ?? '' })
  if (ok !== true) return json({ error: 'FORBIDDEN' }, 403)
  const body = await req.json().catch(() => ({}))

  // проверка при выкладке: контракты отвечают и это действительно USDT / USDC
  if (body?.check) {
    const out: Record<string, unknown> = {}
    for (const net of ['bsc', 'base'] as const) {
      for (const [tok, addr] of Object.entries(CONTRACTS[net])) {
        try {
          const call = async (data: string) => {
            const r = await fetch(RPC[net], { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: addr, data }, 'latest'] }) })
            return ((await r.json()) as { result?: string }).result ?? ''
          }
          const dec = Number(BigInt(await call('0x313ce567')))
          const symHex = (await call('0x95d89b41')).slice(130)
          const sym = new TextDecoder().decode(Uint8Array.from((symHex.match(/../g) ?? []).map((h) => parseInt(h, 16)))).replace(/\0/g, '')
          out[`${net}:${tok}`] = { symbol: sym, decimals: dec }
        } catch (e) {
          out[`${net}:${tok}`] = { error: String(e) }
        }
      }
    }
    // пробный поиск переводов за 2 часа на пустой адрес: узлы отвечают, диапазоны блоков не слишком большие
    const dead = '0x000000000000000000000000000000000000dEaD'
    for (const net of ['bsc', 'base'] as const) {
      try {
        const r = await scanEvm(f, net, dead, Object.keys(CONTRACTS[net]) as Token[], null)
        out[`scan:${net}`] = { transfers: r.transfers.length, cursor: r.cursor }
      } catch (e) {
        out[`scan:${net}`] = { error: String(e) }
      }
    }
    try {
      const r = await scanTron(f, typeof body.tron === 'string' ? body.tron : 'TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7', null)
      out['scan:tron'] = { transfers: r.transfers.length, cursor: r.cursor }
    } catch (e) {
      out['scan:tron'] = { error: String(e) }
    }

    // 0034: USDT в TON — метаданные jetton master у toncenter (symbol USD₮, decimals 6), raw-адрес совпадает с ожидаемым
    const pause = () => new Promise((r) => setTimeout(r, 1100)) // toncenter без ключа: 1 запрос в секунду
    try {
      const r = await fetch(`${TONCENTER}/jetton/masters?address=${CONTRACTS.ton.USDT}&limit=1`, { headers: { Accept: 'application/json' } })
      const j = (await r.json()) as {
        jetton_masters?: { address: string; jetton_content?: { decimals?: string } }[]
        metadata?: Record<string, { token_info?: { symbol?: string }[] }>
      }
      const m = j.jetton_masters?.[0]
      out['ton:USDT'] = {
        symbol: m ? j.metadata?.[m.address]?.token_info?.[0]?.symbol : null,
        decimals: m?.jetton_content?.decimals != null ? Number(m.jetton_content.decimals) : null,
        raw: m?.address ?? null,
        rawMatches: m ? tonRaw(m.address) === '0:B113A994B5024A16719F69139328EB759596C38A25F59028B146FECDC3621DFE' : false,
      }
    } catch (e) {
      out['ton:USDT'] = { error: String(e) }
    }
    await pause()
    try {
      const r = await scanTon(f, typeof body.ton === 'string' ? body.ton : 'UQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJKZ', null)
      out['scan:ton'] = { transfers: r.transfers.length, cursor: r.cursor }
    } catch (e) {
      out['scan:ton'] = { error: String(e) }
    }

    // 0034: mint-адреса Solana — счёт программы токенов, decimals 6 (getTokenSupply у PublicNode без ключа закрыт — берём getAccountInfo)
    for (const [tok, mint] of Object.entries(CONTRACTS.solana)) {
      try {
        const r = await fetch(SOLANA_RPC, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [mint, { encoding: 'jsonParsed' }] }) })
        const v = ((await r.json()) as { result?: { value?: { owner?: string; data?: { parsed?: { type?: string; info?: { decimals?: number; supply?: string } } } } } }).result?.value
        out[`solana:${tok}`] = { type: v?.data?.parsed?.type ?? null, decimals: v?.data?.parsed?.info?.decimals ?? null, program: v?.owner ?? null, supply: v?.data?.parsed?.info?.supply ?? null }
      } catch (e) {
        out[`solana:${tok}`] = { error: String(e) }
      }
    }
    try {
      const r = await scanSolana(f, typeof body.sol === 'string' ? body.sol : '6KRpM1HbVNCjGJ1j8mq5ZXyBiwYwKPXGtBRR6dvr7XwV', ['USDT', 'USDC'], null)
      out['scan:solana'] = { transfers: r.transfers.length, cursor: r.cursor }
    } catch (e) {
      out['scan:solana'] = { error: String(e) }
    }
    return json(out)
  }

  const { data: targets, error } = await admin.rpc('pay_watch_targets')
  if (error) return json({ error: error.message }, 500)
  // по адресам: одна сеть + адрес — один проход (все монеты сразу)
  const groups = new Map<string, { network: Net; address: string; tokens: Set<Token> }>()
  for (const t of (targets ?? []) as { network: Net; token: Token; address: string }[]) {
    const key = `${t.network}:${t.address}`
    const g = groups.get(key) ?? { network: t.network, address: t.address, tokens: new Set<Token>() }
    g.tokens.add(t.token)
    groups.set(key, g)
  }
  const report: Record<string, unknown> = {}
  for (const [key, g] of groups) {
    try {
      const { data: cur } = await admin.from('payment_cursor').select('cursor, updated_at').eq('network', key).maybeSingle()
      // курсор старше 3 часов — смотрим заново с двух часов назад (счёт живёт час, старьё не нужно)
      const stale = !cur || Date.now() - Date.parse(cur.updated_at as string) > 3 * 3600_000
      const prev = stale ? null : (cur!.cursor as string)
      const r =
        g.network === 'tron'
          ? await scanTron(f, g.address, prev)
          : g.network === 'ton'
            ? await scanTon(f, g.address, prev)
            : g.network === 'solana'
              ? await scanSolana(f, g.address, [...g.tokens], prev)
              : await scanEvm(f, g.network, g.address, [...g.tokens], prev)
      let paid = 0
      for (const t of r.transfers as Transfer[]) {
        const { data: inv, error: e } = await admin.rpc('pay_record_transfer', {
          p_network: t.network, p_token: t.token, p_tx: t.tx, p_log: t.log, p_from: t.from, p_to: t.to, p_amount: t.amount, p_at: t.at,
        })
        if (e) throw new Error(e.message)
        if (inv) paid++
      }
      await admin.from('payment_cursor').upsert({ network: key, cursor: r.cursor, updated_at: new Date().toISOString() })
      report[key] = { transfers: r.transfers.length, paid }
    } catch (e) {
      report[key] = { error: String(e) }
    }
  }
  return json(report)
})
