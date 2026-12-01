/** Названия сетапов, эмоций и ошибок живого примера — на языке сайта (landing.inside.demo), id — из diary/data.ts */
import { useMemo } from 'react'
import { useT } from '@/i18n'
import { DIARY_EMOTIONS, DIARY_MISTAKES, DIARY_SETUPS } from './data'

type Item = { id: string; name: string }
export type DiaryNames = {
  setups: Item[]
  emotions: Item[]
  mistakes: Item[]
  setupName: (id: string | null) => string | null
  emotionName: (id: string | null) => string | null
  mistakeName: (id: string | null) => string | null
}

export function useDiaryNames(): DiaryNames {
  const d = useT().landing.inside.demo
  return useMemo(() => {
    const setups = DIARY_SETUPS.map((s, i) => ({ id: s.id, name: d.setups[i] ?? s.name }))
    const emotions = DIARY_EMOTIONS.map((s, i) => ({ id: s.id, name: d.emotions[i] ?? s.name }))
    const mistakes = DIARY_MISTAKES.map((s) => ({ id: s.id, name: d.mistakes[s.key] }))
    const by = (list: Item[]) => {
      const m = new Map(list.map((x) => [x.id, x.name]))
      return (id: string | null) => (id ? (m.get(id) ?? null) : null)
    }
    return { setups, emotions, mistakes, setupName: by(setups), emotionName: by(emotions), mistakeName: by(mistakes) }
  }, [d])
}
