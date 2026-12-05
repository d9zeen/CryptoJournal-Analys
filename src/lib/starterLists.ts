/**
 * Стартовые списки нового пользователя (сетапы, ошибки, эмоции) на двух языках.
 * Их кладёт в базу handle_new_user (миграция 0032): язык — raw_user_meta_data ->> 'lang' (регистрация и демо передают getLang()),
 * 'en' — английские названия, иначе русские. Порядок и тексты обязаны совпадать с SQL — проверяет starterLists.test.ts.
 */
export const STARTER = {
  ru: {
    setups: ['Пробой уровня', 'Отбой от уровня', 'Ретест', 'По тренду', 'Контртренд', 'Новости'],
    mistakes: ['FOMO', 'Ранний вход', 'Поздний вход', 'Двинул стоп', 'Без стопа', 'Превысил риск', 'Ранний выход', 'Отыгрыш', 'Овертрейдинг', 'Не по плану'],
    emotions: ['Спокоен', 'Уверен', 'Сомнение', 'Страх', 'Жадность', 'Азарт', 'Скука', 'Тильт'],
  },
  en: {
    setups: ['Breakout', 'Level bounce', 'Retest', 'With the trend', 'Countertrend', 'News'],
    mistakes: ['FOMO', 'Early entry', 'Late entry', 'Moved the stop', 'No stop', 'Too much risk', 'Early exit', 'Revenge trade', 'Overtrading', 'Off plan'],
    emotions: ['Calm', 'Confident', 'Doubt', 'Fear', 'Greed', 'Excitement', 'Boredom', 'Tilt'],
  },
} as const

export type StarterLang = keyof typeof STARTER

/** Язык стартовых списков: как в базе — 'en' английские, всё остальное — русские */
export const starterLang = (lang: string | null | undefined): StarterLang => (lang === 'en' ? 'en' : 'ru')
