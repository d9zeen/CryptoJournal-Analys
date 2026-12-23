import { describe, expect, it } from 'vitest'
import { ADMIN_URL, header, isRu, langKeyboard, plan, reportStep, startLang, taggedUser, texts, type TgMessage, type TgUpdate } from './logic'

const SUPPORT = -1001234
const user = { id: 555, first_name: 'Иван', last_name: 'Петров', username: 'ivan', language_code: 'ru' }
const dm = (m: Partial<TgMessage>): TgUpdate => ({
  update_id: 1,
  message: { message_id: 10, chat: { id: 555, type: 'private' }, from: user, ...m },
})
const inSupport = (m: Partial<TgMessage>): TgUpdate => ({
  update_id: 2,
  message: { message_id: 20, chat: { id: SUPPORT, type: 'supergroup' }, from: { id: 1, first_name: 'Admin' }, ...m },
})

describe('header / taggedUser', () => {
  it('метка, имя, ник и язык', () => {
    expect(header(user)).toBe('#u555 · Иван Петров (@ivan) · ru')
    expect(header({ id: 7 })).toBe('#u7 · —')
  })
  it('id из текста или подписи; без метки — null', () => {
    expect(taggedUser({ message_id: 1, chat: { id: 1, type: 'private' }, text: '#u555 · Иван\n\nвопрос' })).toBe(555)
    expect(taggedUser({ message_id: 1, chat: { id: 1, type: 'private' }, caption: '#u42 · X' })).toBe(42)
    expect(taggedUser({ message_id: 1, chat: { id: 1, type: 'private' }, text: 'просто текст #u555' })).toBeNull()
    expect(taggedUser(undefined)).toBeNull()
  })
  it('язык', () => {
    expect(isRu('ru')).toBe(true)
    expect(isRu('uk')).toBe(true)
    expect(isRu('en')).toBe(false)
    expect(isRu(undefined)).toBe(false)
  })
})

describe('plan: пользователь → поддержка', () => {
  it('/start — приветствие на языке пользователя', () => {
    expect(plan(dm({ text: '/start' }), SUPPORT)).toEqual([
      { method: 'sendMessage', body: { chat_id: 555, text: texts.greeting.ru, reply_markup: langKeyboard('ru') } },
    ])
    const en = plan({ update_id: 1, message: { message_id: 1, chat: { id: 9, type: 'private' }, from: { id: 9, language_code: 'en' }, text: '/start' } }, SUPPORT)
    expect(en[0].body.text).toBe(texts.greeting.en)
  })
  it('текст — одним сообщением с меткой, пользователю 👀', () => {
    const s = plan(dm({ text: 'Не грузится импорт' }), SUPPORT)
    expect(s[0]).toMatchObject({ method: 'sendMessage', body: { chat_id: SUPPORT, text: '#u555 · Иван Петров (@ivan) · ru\n\nНе грузится импорт' } })
    expect(s[1]).toMatchObject({ method: 'setMessageReaction', afterOk: true, body: { chat_id: 555, message_id: 10 } })
    expect(s).toHaveLength(2)
  })
  it('не дошло до поддержки — пользователю «не получилось» на его языке, 👀 только после успеха', () => {
    const s = plan(dm({ text: 'вопрос' }), SUPPORT)
    expect(s[0].onFail).toEqual({ method: 'sendMessage', body: { chat_id: 555, text: texts.notForwarded.ru } })
    expect(s[1].afterOk).toBe(true)
  })
  it('фото — копия с подписью «метка + подпись»', () => {
    const s = plan(dm({ photo: [{}], caption: 'вот ошибка' }), SUPPORT)
    expect(s[0]).toMatchObject({
      method: 'copyMessage',
      body: { chat_id: SUPPORT, from_chat_id: 555, message_id: 10, caption: '#u555 · Иван Петров (@ivan) · ru\n\nвот ошибка' },
    })
    expect(s[0].onFail?.body.text).toBe(texts.notForwarded.ru)
  })
  it('стикер (без подписи) — заголовок, затем копия ответом на него', () => {
    const s = plan(dm({}), SUPPORT)
    expect(s[0].method).toBe('sendMessage')
    expect(String(s[0].body.text).startsWith('#u555')).toBe(true)
    expect(s[1]).toMatchObject({ method: 'copyMessage', replyToHeader: true, afterOk: true, body: { chat_id: SUPPORT, from_chat_id: 555 } })
    expect(s[2]).toMatchObject({ method: 'setMessageReaction', afterOk: true })
  })
  it('очень длинный текст — тоже заголовок + копия (лимит Telegram 4096)', () => {
    const s = plan(dm({ text: 'а'.repeat(4000) }), SUPPORT)
    expect(s[1]).toMatchObject({ method: 'copyMessage', replyToHeader: true })
  })
  it('боты и чужие группы — игнор', () => {
    expect(plan(dm({ from: { id: 1, is_bot: true }, text: 'x' }), SUPPORT)).toEqual([])
    expect(plan({ update_id: 1, message: { message_id: 1, chat: { id: -5, type: 'group' }, from: user, text: 'x' } }, SUPPORT)).toEqual([])
    expect(plan({ update_id: 1 }, SUPPORT)).toEqual([])
  })
})

describe('plan: поддержка → пользователь', () => {
  const tagged = { message_id: 15, chat: { id: SUPPORT, type: 'supergroup' }, text: '#u555 · Иван\n\nвопрос' }
  it('ответ на сообщение с меткой — копия пользователю и 👍', () => {
    const s = plan(inSupport({ text: 'Перезапустите импорт', reply_to_message: tagged }), SUPPORT)
    expect(s[0]).toMatchObject({ method: 'copyMessage', body: { chat_id: 555, from_chat_id: SUPPORT, message_id: 20 } })
    expect(s[0].onFail?.body.text).toBe(texts.notDelivered)
    expect(s[1]).toMatchObject({ method: 'setMessageReaction', afterOk: true, body: { chat_id: SUPPORT, message_id: 20 } })
  })
  it('«Ответить» на сообщение бота без метки (копия стикера) — подсказка', () => {
    const copy = { message_id: 16, chat: { id: SUPPORT, type: 'supergroup' }, from: { id: 99, is_bot: true } }
    const s = plan(inSupport({ text: 'держи', reply_to_message: copy }), SUPPORT)
    expect(s).toHaveLength(1)
    expect(s[0].body).toMatchObject({ chat_id: SUPPORT, text: texts.replyHint, reply_parameters: { message_id: 20 } })
  })
  it('сообщение без ответа — молчим; команда — подсказка', () => {
    expect(plan(inSupport({ text: 'обсуждаем между собой' }), SUPPORT)).toEqual([])
    expect(plan(inSupport({ text: '/help' }), SUPPORT)[0].body.text).toBe(texts.replyHint)
  })
  it('ответ на сообщение без метки — молчим', () => {
    expect(plan(inSupport({ text: 'ок', reply_to_message: { ...tagged, text: 'без метки' } }), SUPPORT)).toEqual([])
  })
})

describe('plan: настройка', () => {
  it('/id — номер чата (и в группе с @ботом)', () => {
    expect(plan(dm({ text: '/id' }), SUPPORT)[0].body).toEqual({ chat_id: 555, text: 'Номер этого чата: 555' })
    expect(plan(inSupport({ text: '/id@Hexeei_Bot' }), SUPPORT)[0].body.text).toBe(`Номер этого чата: ${SUPPORT}`)
  })
  it('группа поддержки стала супергруппой — бот пишет новый номер', () => {
    const upd: TgUpdate = {
      update_id: 3,
      message: { message_id: 1, chat: { id: -1009999, type: 'supergroup' }, from: { id: 1, first_name: 'Admin' }, migrate_from_chat_id: SUPPORT },
    }
    expect(plan(upd, SUPPORT)).toEqual([{ method: 'sendMessage', body: { chat_id: -1009999, text: texts.migrated.replace('{id}', '-1009999') } }])
  })
  it('чат поддержки не задан — на всё отвечает номером чата', () => {
    const s = plan(dm({ text: 'привет' }), null)
    expect(s).toHaveLength(1)
    expect(s[0].body.text).toContain('555')
  })
})

describe('язык бота', () => {
  it('ссылка с сайта: /start ru|en важнее языка Telegram', () => {
    expect(startLang('/start en')).toBe('en')
    expect(startLang('/start RU')).toBe('ru')
    expect(startLang('/start')).toBeNull()
    expect(startLang('/start xx')).toBeNull()
    expect(plan(dm({ text: '/start en' }), SUPPORT)[0].body.text).toBe(texts.greeting.en)
    expect(plan(dm({ text: '/start ru' }), SUPPORT)[0].body.text).toBe(texts.greeting.ru)
  })
  it('кнопки «Русский / English», выбранный отмечен', () => {
    const kb = langKeyboard('en') as { inline_keyboard: { text: string; callback_data: string }[][] }
    expect(kb.inline_keyboard[0].map((b) => b.callback_data)).toEqual(['lang:ru', 'lang:en'])
    expect(kb.inline_keyboard[0][1].text).toBe('• English')
    expect(kb.inline_keyboard[0][0].text).toBe('Русский')
  })
  it('/language — приветствие с выбором', () => {
    const s = plan(dm({ text: '/language' }), SUPPORT)
    expect(s).toHaveLength(1)
    expect(s[0].body.reply_markup).toEqual(langKeyboard('ru'))
  })
  it('нажали кнопку — ответ на нажатие и то же сообщение на другом языке', () => {
    const s = plan(
      { update_id: 3, callback_query: { id: 'q1', from: user, data: 'lang:en', message: { message_id: 77, chat: { id: 555, type: 'private' } } } },
      SUPPORT,
    )
    expect(s[0]).toEqual({ method: 'answerCallbackQuery', body: { callback_query_id: 'q1', text: texts.langChosen.en } })
    expect(s[1]).toEqual({
      method: 'editMessageText',
      body: { chat_id: 555, message_id: 77, text: texts.greeting.en, reply_markup: langKeyboard('en') },
    })
  })
  it('чужая кнопка или не личка — только ответ на нажатие', () => {
    expect(plan({ update_id: 4, callback_query: { id: 'q2', from: user, data: 'x' } }, SUPPORT)).toEqual([
      { method: 'answerCallbackQuery', body: { callback_query_id: 'q2' } },
    ])
  })
})

describe('«Сообщить о проблеме» с сайта', () => {
  it('в чат поддержки: текст, страница, браузер, ссылка на админку', () => {
    const s = reportStep({ text: 'Не открывается календарь', page: '/calendar', agent: 'Chrome 142 · Windows · 1920×969' }, SUPPORT)
    expect(s.method).toBe('sendMessage')
    expect(s.body.chat_id).toBe(SUPPORT)
    expect(s.body.text).toBe(
      `Проблема на сайте\n\nНе открывается календарь\n\nСтраница: /calendar\nБраузер: Chrome 142 · Windows · 1920×969\nОтветить и отметить «Решено»: ${ADMIN_URL}`,
    )
  })
  it('без страницы и браузера — без пустых строк про них', () => {
    expect(String(reportStep({ text: 'x', page: null, agent: null }, SUPPORT).body.text)).not.toMatch(/Страница|Браузер/)
  })
  it('самое длинное сообщение влезает в предел Telegram (4096)', () => {
    const s = reportStep({ text: 'я'.repeat(5000), page: '/'.repeat(300), agent: 'a'.repeat(400) }, SUPPORT)
    expect(String(s.body.text).length).toBeLessThan(4096)
  })
  it('метка #u123 в тексте — не адресат: ответ в чате никуда не уйдёт', () => {
    const text = String(reportStep({ text: '#u555 · привет', page: null, agent: null }, SUPPORT).body.text)
    expect(taggedUser({ message_id: 1, chat: { id: SUPPORT, type: 'private' }, text })).toBeNull()
  })
})
