import { setLang } from '@/lib/locale'
import { registerDict } from '@/i18n'
import { ru } from '@/i18n/ru'
import { en } from '@/i18n/en'

// словари в сайте грузятся по требованию (loadLang); в тестах — оба сразу
registerDict('ru', ru)
registerDict('en', en)

// Язык по умолчанию на сайте — английский, а тесты логики сверяют русские тексты и форматы
setLang('ru')
