/**
 * support-bot — бот поддержки @Hexeei_Bot (Telegram). Пользователи пишут боту, вопросы приходят в чат поддержки,
 * ответ через «Ответить» уходит пользователю. Логика — logic.ts (с тестами), здесь только сеть.
 *
 * Кто вызывает: только Telegram (вебхук). Проверка — секрет в заголовке X-Telegram-Bot-Api-Secret-Token,
 * его Telegram ставит сам, если вебхук включён с secret_token. Без верного секрета — 403. verify_jwt = false (JWT у Telegram нет).
 *
 * Второй вызов — сама база (0048): человек нажал «Сообщить о проблеме» на сайте → report_problem → pg_net → сюда { reportId }
 * с секретом cj_sync_secret из Vault в заголовке x-sync-secret (как у sync-worker). Сообщение читаем из базы и шлём в чат поддержки.
 *
 * Секреты (Supabase → Edge Functions → Secrets), в коде и в репозитории их нет:
 *   TG_BOT_TOKEN        — токен от @BotFather
 *   TG_WEBHOOK_SECRET   — любая длинная случайная строка (A–Z, a–z, 0–9, _ и -), та же — в setWebhook
 *   TG_SUPPORT_CHAT_ID  — куда приходят вопросы: личный чат владельца с ботом или группа (число; /id боту подскажет)
 * Выкладка и подключение — docs/SUPPORT-BOT.md.
 */
import { createClient } from 'jsr:@supabase/supabase-js@2'
import { plan, reportStep, type Report, type Step, type TgUpdate } from './logic.ts'

const TOKEN = Deno.env.get('TG_BOT_TOKEN') ?? ''
const SECRET = Deno.env.get('TG_WEBHOOK_SECRET') ?? ''
const SUPPORT_RAW = Deno.env.get('TG_SUPPORT_CHAT_ID')?.trim() ?? ''
const SUPPORT = /^-?\d+$/.test(SUPPORT_RAW) ? Number(SUPPORT_RAW) : null

/** Сравнение секрета за одинаковое время (не по первому несовпавшему символу) */
function sameSecret(a: string, b: string): boolean {
  if (!a || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

async function call(step: Step, headerId: number | null): Promise<{ ok: boolean; messageId: number | null }> {
  const body = step.replyToHeader && headerId ? { ...step.body, reply_parameters: { message_id: headerId } } : step.body
  try {
    const res = await fetch(`https://api.telegram.org/bot${TOKEN}/${step.method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const data = (await res.json().catch(() => null)) as
      | { ok?: boolean; result?: { message_id?: number }; parameters?: { migrate_to_chat_id?: number } }
      | null
    if (!data?.ok) console.error('telegram', step.method, res.status, JSON.stringify(data)?.slice(0, 300))
    const moved = data?.parameters?.migrate_to_chat_id
    if (moved) console.error(`Чат поддержки стал супергруппой: впишите TG_SUPPORT_CHAT_ID = ${moved}`)
    return { ok: !!data?.ok, messageId: data?.result?.message_id ?? null }
  } catch (e) {
    console.error('telegram', step.method, String(e))
    return { ok: false, messageId: null }
  }
}

/**
 * Как бот выглядит в Telegram (владелец 09.12.2026: «поменяй название бота»; 10.12.2026 — имя «CryptoHex Support» и по-русски): имя над чатом, описание на пустом экране до «Начать»,
 * короткое описание — в профиле и при пересылке. lang '' — для всех остальных языков. Ставится вместе с вебхуком (?setup=1).
 */
const PROFILE = [
  {
    lang: '',
    name: 'CryptoHex Support',
    commands: [
      { command: 'start', description: 'Start over' },
      { command: 'language', description: 'Choose language' },
    ],
    about: 'Support for CryptoHex — the trading journal for crypto traders. Ask a question in one message, a screenshot is welcome. We reply right here, usually within a day.',
    short: 'CryptoHex trading journal support. We reply right here, usually within a day.',
  },
  {
    lang: 'ru',
    name: 'CryptoHex Support',
    commands: [
      { command: 'start', description: 'Начать сначала' },
      { command: 'language', description: 'Выбрать язык' },
    ],
    about: 'Поддержка CryptoHex — дневника сделок для криптотрейдеров. Напишите вопрос одним сообщением, можно со скриншотом. Ответим здесь же, обычно в течение дня.',
    short: 'Поддержка дневника сделок CryptoHex. Отвечаем здесь же, обычно в течение дня.',
  },
]

/** Короткий запрос к Telegram без тела ответа наружу: только нужные поля, токен никуда не попадает */
async function tg(method: string, body?: unknown): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    })
    return (await res.json().catch(() => null)) as Record<string, unknown> | null
  } catch {
    return null
  }
}

/**
 * GET ?setup=1 — бот подключает себя сам (владелец 09.12.2026: через PowerShell токен трижды попал на экран).
 * Вебхук ставится на ЭТУ функцию с секретом из TG_WEBHOOK_SECRET; токен и секрет берутся из секретов Supabase и наружу не выходят.
 * Безопасно для любого, кто откроет: адрес и секрет фиксированы, повторный вызов ничего не меняет, очередь сообщений не сбрасывается.
 * В ответе — только «что настроено» (да / нет), имя бота и состояние вебхука (без токена и без секрета).
 */
async function setup(): Promise<Response> {
  const out: Record<string, unknown> = { token: !!TOKEN, secret: !!SECRET, supportChat: SUPPORT !== null }
  if (TOKEN && SECRET) {
    const url = `${(Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, '')}/functions/v1/support-bot`
    const me = await tg('getMe')
    out.bot = me?.ok ? `@${(me.result as { username?: string })?.username}` : `не принят: ${me?.description ?? 'нет ответа'}`
    if (me?.ok) {
      const set = await tg('setWebhook', { url, secret_token: SECRET, allowed_updates: ['message', 'callback_query'], drop_pending_updates: false })
      out.webhook = set?.ok ? 'подключён' : `ошибка: ${set?.description ?? 'нет ответа'}`
      const info = (await tg('getWebhookInfo'))?.result as Record<string, unknown> | undefined
      out.url = info?.url ?? null
      out.pending = info?.pending_update_count ?? null
      out.lastError = info?.last_error_message ?? null
      // имя и описание бота (видны в Telegram) — по-русски и по-английски; адрес @… так не меняется, только в @BotFather
      // меняем только то, что отличается: у Telegram жёсткий лимит на setMyName (несколько раз в сутки), а ссылку могут открыть много раз
      const ensure = async (get: string, set: string, field: string, value: string, lang: string): Promise<Record<string, unknown> | null> => {
        const now = (await tg(get, { language_code: lang }))?.result as Record<string, unknown> | undefined
        return now?.[field] === value ? { ok: true } : tg(set, { [field]: value, language_code: lang })
      }
      const named = await Promise.all(
        PROFILE.flatMap(({ lang, name, about, short, commands }) => [
          ensure('getMyName', 'setMyName', 'name', name, lang),
          ensure('getMyDescription', 'setMyDescription', 'description', about, lang),
          ensure('getMyShortDescription', 'setMyShortDescription', 'short_description', short, lang),
          // меню команд у поля ввода («/»): начать сначала, выбрать язык (владелец 12.12.2026)
          tg('setMyCommands', { commands, language_code: lang }),
        ]),
      )
      out.profile = named.every((r) => r?.ok) ? 'имя, описание и меню команд обновлены' : `не всё: ${named.find((r) => !r?.ok)?.description ?? 'нет ответа'}`
    }
  }
  return new Response(JSON.stringify(out, null, 2), { headers: { 'Content-Type': 'application/json; charset=utf-8' } })
}

/** «Сообщить о проблеме» с сайта: вызов только из базы, с секретом из Vault. Из браузера — 403 */
async function siteReport(req: Request, secret: string): Promise<Response> {
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const { data: ok } = await admin.rpc('sync_secret_ok', { p_secret: secret })
  if (ok !== true) return new Response('forbidden', { status: 403 })
  if (!TOKEN || SUPPORT === null) return new Response('support chat is not set', { status: 503 })
  const { reportId } = ((await req.json().catch(() => null)) ?? {}) as { reportId?: string }
  const { data, error } = await admin.from('problem_reports').select('text, page, agent').eq('id', reportId ?? '').maybeSingle()
  if (error || !data) {
    console.error('report', reportId, error?.message ?? 'нет такого сообщения')
    return new Response('not found', { status: 404 })
  }
  const sent = await call(reportStep(data as Report, SUPPORT), null)
  return new Response(sent.ok ? 'ok' : 'telegram failed', { status: sent.ok ? 200 : 502 })
}

Deno.serve(async (req) => {
  if (req.method === 'GET' && new URL(req.url).searchParams.get('setup') === '1') return setup()
  if (req.method !== 'POST') return new Response('ok')
  const fromBase = req.headers.get('x-sync-secret')
  if (fromBase) return siteReport(req, fromBase)
  if (!TOKEN || !SECRET || !sameSecret(req.headers.get('x-telegram-bot-api-secret-token') ?? '', SECRET)) {
    return new Response('forbidden', { status: 403 })
  }
  const update = (await req.json().catch(() => null)) as TgUpdate | null
  if (!update) return new Response('ok')

  let headerId: number | null = null
  let failed = false
  for (const step of plan(update, SUPPORT)) {
    // 👀 / 👍 и копия под заголовком — только если всё до них прошло; иначе пользователь решит, что вопрос дошёл
    if (step.afterOk && failed) continue
    const r = await call(step, headerId)
    if (step.method === 'sendMessage' && headerId === null) headerId = r.messageId
    if (!r.ok) {
      failed = true
      if (step.onFail) await call(step.onFail, null)
    }
  }
  // Telegram ждёт 200, иначе будет присылать то же обновление снова
  return new Response('ok')
})
