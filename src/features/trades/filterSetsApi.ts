/**
 * Наборы фильтров списка сделок (0049): название + строка адреса (filters.ts → viewQuery). Таблицы ещё нет (миграция не применена) —
 * ready = false: кнопка «Наборы» не показывается.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/features/auth/AuthProvider'
import type { FilterSet } from '@/types/db'

/** Сколько наборов можно сохранить (то же — потолок в базе) и длина названия */
export const SET_LIMIT = 30
export const SET_NAME_MAX = 40

const missing = (e: { code?: string }) => e.code === '42P01' || e.code === 'PGRST205'

export function useFilterSets() {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['filterSets', user?.id],
    enabled: Boolean(user),
    queryFn: async () => {
      const { data, error } = await supabase.from('filter_sets').select('*').order('created_at')
      if (error && missing(error)) return { ready: false, sets: [] as FilterSet[] }
      if (error) throw error
      return { ready: true, sets: data as FilterSet[] }
    },
  })
}

export function useFilterSetMutations() {
  const qc = useQueryClient()
  const onSettled = () => qc.invalidateQueries({ queryKey: ['filterSets'] })
  /** id есть — набор с таким названием уже был: записываем в него новые фильтры */
  const save = useMutation({
    mutationFn: async ({ id, name, query }: { id?: string; name: string; query: string }) => {
      const table = supabase.from('filter_sets')
      const { error } = await (id ? table.update({ query }).eq('id', id) : table.insert({ name, query }))
      if (error) throw error
    },
    onSettled,
  })
  const rename = useMutation({
    mutationFn: async ({ id, name }: { id: string; name: string }) => {
      const { error } = await supabase.from('filter_sets').update({ name }).eq('id', id)
      if (error) throw error
    },
    onSettled,
  })
  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('filter_sets').delete().eq('id', id)
      if (error) throw error
    },
    onSettled,
  })
  return { save, rename, remove }
}
