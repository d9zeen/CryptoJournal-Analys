/**
 * Внешние ссылки сайта — в одном месте. Поменял адрес здесь — поменялся везде.
 * Поддержка — Telegram-бот @Hexeei_Bot: вопросы приходят в чат поддержки (supabase/functions/support-bot, docs/SUPPORT-BOT.md).
 * Где видна: шапка и подвал главной, значок в верхней полосе приложения, «Настройки → Аккаунт» (телефон).
 */
export const SUPPORT_URL = 'https://t.me/Hexeei_Bot'

/** Ссылка на бота с языком сайта (владелец 12.12.2026): ?start=ru|en — бот сразу здоровается на этом языке (support-bot/logic.ts startLang) */
export function supportUrl(lang: string): string {
  return `${SUPPORT_URL}?start=${lang === 'ru' ? 'ru' : 'en'}`
}

/**
 * Почта поддержки — запасной путь для тех, у кого нет Telegram. Пустая строка — почта нигде не показывается.
 * Сейчас — Gmail (владелец 09.12.2026); когда будет свой домен — заменить на support@домен (у Porkbun бесплатная пересылка на этот Gmail).
 * Где видна: подвал главной и «Настройки → Аккаунт» (телефон).
 */
export const SUPPORT_EMAIL = 'cryptohex.support@gmail.com'
