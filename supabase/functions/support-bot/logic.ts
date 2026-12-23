/**
 * Логика бота поддержки @Hexeei_Bot — чистые функции без сети (тесты: logic.test.ts).
 * index.ts получает обновление от Telegram, спрашивает здесь «что сделать» и выполняет шаги по очереди.
 *
 * Как устроено (без базы данных — всё нужное лежит в самих сообщениях):
 *  - пользователь пишет боту → сообщение уходит в чат поддержки с меткой «#u<id пользователя>» в первой строке,
 *    у пользователя на сообщении появляется 👀 (дошло);
 *  - в чате поддержки отвечают через «Ответить» на сообщение с меткой → бот копирует ответ пользователю
 *    (текст, фото, файл, голосовое — что угодно), на ответе появляется 👍 (доставлено);
 *  - /id в любом чате — бот присылает номер этого чата (так узнают TG_SUPPORT_CHAT_ID при настройке);
 *  - язык (владелец 12.12.2026: «приветствие на английском, даже выбрать язык нельзя»): сайт открывает бота ссылкой t.me/…?start=ru|en —
 *    приветствие сразу на языке сайта; просто /start — по языку Telegram; под приветствием кнопки «Русский / English»
 *    (нажал — то же сообщение на другом языке), /language — выбор языка ещё раз. Выбор не хранится (базы нет):
 *    ответы поддержки пишет человек, а свой язык пользователь видит в приветствии.
 *  - «Сообщить о проблеме» на сайте (0048): база сама зовёт index.ts с номером сообщения, сюда — reportStep;
 *    ответить человеку из Телеграма нельзя (он писал на сайте) — почта в админке.
 * Текст без разметки (parse_mode не задаём): имя пользователя не может «сломать» сообщение.
 */

export type TgUser = { id: number; is_bot?: boolean; first_name?: string; last_name?: string; username?: string; language_code?: string }
export type TgMessage = {
  message_id: number
  chat: { id: number; type: string }
  from?: TgUser
  text?: string
  caption?: string
  photo?: unknown
  document?: unknown
  video?: unknown
  audio?: unknown
  voice?: unknown
  animation?: unknown
  reply_to_message?: TgMessage
  /** Служебное: группа стала супергруппой, это сообщение пришло уже из новой (номер чата сменился) */
  migrate_from_chat_id?: number
}
/** Нажатие кнопки под сообщением бота (inline-клавиатура): data — что было в кнопке */
export type TgCallback = { id: string; from: TgUser; data?: string; message?: { message_id: number; chat: { id: number; type: string } } }
export type TgUpdate = { update_id: number; message?: TgMessage; callback_query?: TgCallback }
export type Lang = 'ru' | 'en'

/**
 * Шаг для index.ts: вызвать метод Bot API.
 * replyToHeader — подставить message_id ответа предыдущего шага (заголовок);
 * onFail — что сделать, если шаг не удался;
 * afterOk — выполнять, только если все предыдущие шаги удались (👀 / 👍 — лишь когда сообщение правда дошло).
 */
export type Step = { method: string; body: Record<string, unknown>; replyToHeader?: boolean; onFail?: Step; afterOk?: boolean }

/** Длинный текст целиком в одно сообщение с заголовком не влезет (лимит Telegram 4096) — тогда заголовок + копия */
const INLINE_LIMIT = 3500
/** Подпись к медиа — до 1024 символов */
const CAPTION_LIMIT = 1024
/** Медиа, у которых можно заменить подпись при копировании */
const CAPTIONABLE = ['photo', 'document', 'video', 'audio', 'voice', 'animation'] as const

const TAG = /^#u(\d+)\b/

export function isRu(lang?: string): boolean {
  return !!lang && /^(ru|uk|be|kk)/i.test(lang)
}

/** Язык из ссылки сайта: /start ru · /start en (Telegram присылает параметр ?start= через пробел); иначе null */
export function startLang(text: string): Lang | null {
  const hit = /^\/start(?:@\w+)?\s+(ru|en)\b/i.exec(text)
  return hit ? (hit[1].toLowerCase() as Lang) : null
}

export const texts = {
  greeting: {
    ru: 'Здравствуйте! Это поддержка CryptoHex.\n\nНапишите вопрос одним сообщением — можно приложить скриншот. Мы ответим здесь же, обычно в течение дня.',
    en: 'Hi! This is CryptoHex support.\n\nSend your question in one message — a screenshot is welcome. We will reply right here, usually within a day.',
  },
  noSupport: 'Чат поддержки ещё не настроен. Номер этого чата: {id} — впишите его в секрет TG_SUPPORT_CHAT_ID (docs/SUPPORT-BOT.md).',
  chatId: 'Номер этого чата: {id}',
  replyHint: 'Чтобы ответить пользователю, нажмите «Ответить» на сообщение с меткой #u… и напишите ответ.',
  notDelivered: 'Не доставлено: пользователь мог заблокировать бота.',
  notForwarded: {
    ru: 'Не получилось передать вопрос в поддержку. Попробуйте, пожалуйста, ещё раз чуть позже.',
    en: 'Could not pass your question to support. Please try again a bit later.',
  },
  migrated:
    'Группа стала супергруппой, её номер сменился: {id}. Обновите секрет TG_SUPPORT_CHAT_ID (docs/SUPPORT-BOT.md), иначе вопросы сюда не дойдут.',
  replyHere: '↩ отвечайте на это сообщение (копия — ниже)',
  /** кнопки выбора языка — каждая на своём языке, одинаковые в обоих приветствиях */
  langButtons: { ru: 'Русский', en: 'English' },
  langChosen: { ru: 'Язык: русский', en: 'Language: English' },
}

/** Кнопки «Русский / English» под приветствием; выбранный язык отмечен точкой */
export function langKeyboard(current: Lang): Record<string, unknown> {
  const btn = (l: Lang) => ({ text: (l === current ? '• ' : '') + texts.langButtons[l], callback_data: `lang:${l}` })
  return { inline_keyboard: [[btn('ru'), btn('en')]] }
}

/** Приветствие на языке с кнопками выбора */
function greet(chat: number, lang: Lang): Step {
  return send(chat, texts.greeting[lang], { reply_markup: langKeyboard(lang) })
}

/** «#u123 · Иван Петров (@ivan) · ru» — первая строка всех сообщений в чат поддержки */
export function header(u: TgUser): string {
  const name = [u.first_name, u.last_name].filter(Boolean).join(' ').trim() || '—'
  const parts = [`#u${u.id}`, name]
  if (u.username) parts[1] += ` (@${u.username})`
  if (u.language_code) parts.push(u.language_code)
  return parts.join(' · ')
}

/** id пользователя из метки в сообщении, на которое ответили в чате поддержки */
export function taggedUser(m: TgMessage | undefined): number | null {
  const src = m?.text ?? m?.caption ?? ''
  const hit = TAG.exec(src)
  return hit ? Number(hit[1]) : null
}

const reaction = (chat_id: number, message_id: number, emoji: string): Step => ({
  method: 'setMessageReaction',
  body: { chat_id, message_id, reaction: [{ type: 'emoji', emoji }] },
  afterOk: true,
})
const send = (chat_id: number, text: string, extra: Record<string, unknown> = {}): Step => ({
  method: 'sendMessage',
  body: { chat_id, text, ...extra },
})

/** Что сделать с обновлением. supportChatId = null — чат поддержки ещё не задан (режим настройки) */
export function plan(update: TgUpdate, supportChatId: number | null): Step[] {
  // нажали «Русский / English» под приветствием — то же сообщение на выбранном языке
  const cb = update.callback_query
  if (cb) {
    const lang = /^lang:(ru|en)$/.exec(cb.data ?? '')?.[1] as Lang | undefined
    const answer: Step = { method: 'answerCallbackQuery', body: { callback_query_id: cb.id, ...(lang ? { text: texts.langChosen[lang] } : {}) } }
    if (!lang || !cb.message || cb.message.chat.type !== 'private') return [answer]
    return [
      answer,
      {
        method: 'editMessageText',
        body: { chat_id: cb.message.chat.id, message_id: cb.message.message_id, text: texts.greeting[lang], reply_markup: langKeyboard(lang) },
      },
    ]
  }

  const m = update.message
  if (!m || !m.from || m.from.is_bot) return []
  const chat = m.chat.id
  const text = m.text?.trim() ?? ''

  // группа поддержки стала супергруппой — номер чата сменился; говорим новый, иначе вопросы молча перестанут доходить
  if (supportChatId !== null && m.migrate_from_chat_id === supportChatId) {
    return [send(chat, texts.migrated.replace('{id}', String(chat)))]
  }

  // /id — номер чата (в группе команда может прийти как /id@Hexeei_Bot)
  if (/^\/id(@\w+)?$/i.test(text)) return [send(chat, texts.chatId.replace('{id}', String(chat)))]

  // режим настройки: поддержка не задана — подсказываем номер чата и больше ничего не делаем
  if (supportChatId === null) return [send(chat, texts.noSupport.replace('{id}', String(chat)))]

  // чат поддержки: ответ на сообщение с меткой → пользователю
  if (chat === supportChatId) {
    const to = taggedUser(m.reply_to_message)
    if (to === null) {
      // «Ответить» на сообщение бота без метки (копия стикера / длинного текста) — подсказка, иначе ответ пропадёт молча
      if (m.reply_to_message?.from?.is_bot) return [send(chat, texts.replyHint, { reply_parameters: { message_id: m.message_id } })]
      return text.startsWith('/') ? [send(chat, texts.replyHint)] : []
    }
    return [
      {
        method: 'copyMessage',
        body: { chat_id: to, from_chat_id: chat, message_id: m.message_id },
        onFail: send(chat, texts.notDelivered, { reply_parameters: { message_id: m.message_id } }),
      },
      reaction(chat, m.message_id, '👍'),
    ]
  }

  // любые другие группы, куда бота добавили, — молчим
  if (m.chat.type !== 'private') return []

  const lang: Lang = isRu(m.from.language_code) ? 'ru' : 'en'
  // /start ru|en — пришёл с сайта (язык сайта); просто /start и /language — по языку Telegram, ниже кнопки выбора
  if (/^\/start\b/.test(text)) return [greet(chat, startLang(text) ?? lang)]
  if (/^\/language(@\w+)?$/i.test(text)) return [greet(chat, lang)]

  const head = header(m.from)
  const steps: Step[] = []
  const kind = CAPTIONABLE.find((k) => m[k] !== undefined)
  // не дошло до чата поддержки — честно говорим пользователю (и 👀 не ставим)
  const failed = send(chat, texts.notForwarded[lang])

  if (m.text !== undefined && head.length + 2 + m.text.length <= INLINE_LIMIT) {
    // обычный текст — одним сообщением: метка + текст
    steps.push({ ...send(supportChatId, `${head}\n\n${m.text}`), onFail: failed })
  } else if (kind && head.length + 2 + (m.caption?.length ?? 0) <= CAPTION_LIMIT) {
    // фото / файл / видео / голосовое — копия с подписью «метка + исходная подпись»
    steps.push({
      method: 'copyMessage',
      body: { chat_id: supportChatId, from_chat_id: chat, message_id: m.message_id, caption: m.caption ? `${head}\n\n${m.caption}` : head },
      onFail: failed,
    })
  } else {
    // стикер, кружок, очень длинный текст… — отдельный заголовок, под ним копия ответом на него
    steps.push({ ...send(supportChatId, `${head}\n${texts.replyHere}`), onFail: failed })
    steps.push({
      method: 'copyMessage',
      body: { chat_id: supportChatId, from_chat_id: chat, message_id: m.message_id },
      replyToHeader: true,
      afterOk: true,
      onFail: failed,
    })
  }
  steps.push(reaction(chat, m.message_id, '👀'))
  return steps
}

// ---------- «Сообщить о проблеме» с сайта (0048) ----------

/** Строка problem_reports; почты здесь нет нарочно — в Телеграм она не уходит, её видно только в админке */
export type Report = { text: string; page: string | null; agent: string | null }

/** Где читать почту человека и нажать «Решено» */
export const ADMIN_URL = 'https://d9zeen.github.io/CryptoJournal-Analys/admin'

/** Длинный текст обрезаем: у сообщения Telegram предел 4096 символов, целиком он есть в админке */
const REPORT_LIMIT = 3000

/** Сообщение с сайта → в чат поддержки. Первая строка — наша: метки #u… здесь быть не может, даже если её написал человек */
export function reportStep(r: Report, supportChatId: number): Step {
  const body = r.text.length > REPORT_LIMIT ? `${r.text.slice(0, REPORT_LIMIT)}…` : r.text
  const lines = ['Проблема на сайте', '', body, '']
  if (r.page) lines.push(`Страница: ${r.page}`)
  if (r.agent) lines.push(`Браузер: ${r.agent}`)
  lines.push(`Ответить и отметить «Решено»: ${ADMIN_URL}`)
  return send(supportChatId, lines.join('\n'), { link_preview_options: { is_disabled: true } })
}
