/**
 * Свои группы тегов (0041): «Таймфрейм», «Сессия», «Стратегия»… — группы и теги в них.
 * Таблиц ещё нет (миграция не применена) — пустые списки и ready = false: блок в настройках не показывается.
 */
import { useMemo } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/features/auth/AuthProvider'
import type { GroupTag, TagGroup } from '@/types/db'

/** Сколько групп можно завести (то же — потолок в базе) */
export const GROUP_LIMIT = 10

const missing = (e: { code?: string }) => e.code === '42P01' || e.code === 'PGRST205'

export function useTagGroups() {
  const { user } = useAuth()
  const q = useQuery({
    queryKey: ['tagGroups', user?.id],
    enabled: Boolean(user),
    queryFn: async () => {
      const [g, tg] = await Promise.all([
        supabase.from('tag_groups').select('*').order('sort_order').order('created_at'),
        supabase.from('group_tags').select('*').order('sort_order').order('created_at'),
      ])
      if (g.error && missing(g.error)) return { ready: false, groups: [] as TagGroup[], tags: [] as GroupTag[] }
      if (g.error) throw g.error
      if (tg.error) throw tg.error
      return { ready: true, groups: g.data as TagGroup[], tags: tg.data as GroupTag[] }
    },
  })
  const data = q.data
  return useMemo(
    () => ({
      isLoading: q.isLoading,
      ready: data?.ready ?? false,
      groups: data?.groups ?? [],
      tags: data?.tags ?? [],
      /** теги группы по порядку */
      tagsOf: (groupId: string) => (data?.tags ?? []).filter((x) => x.group_id === groupId),
    }),
    [data, q.isLoading],
  )
}

export function useTagGroupMutations() {
  const qc = useQueryClient()
  const invalidate = () => qc.invalidateQueries({ queryKey: ['tagGroups'] })
  // удалили группу или тег — снялись отметки на сделках
  const invalidateAll = () => {
    void invalidate()
    void qc.invalidateQueries({ queryKey: ['trades'] })
    void qc.invalidateQueries({ queryKey: ['trade'] })
  }
  const run = async (p: PromiseLike<{ error: unknown }>) => {
    const { error } = await p
    if (error) throw error
  }

  const addGroup = useMutation({
    mutationFn: async (name: string) => {
      const { data, error } = await supabase.from('tag_groups').insert({ name: name.trim(), sort_order: 1000 }).select().single()
      if (error) throw error
      return data as TagGroup
    },
    onSuccess: invalidate,
  })
  const updateGroup = useMutation({
    mutationFn: ({ id, ...patch }: { id: string; name?: string; archived?: boolean }) => run(supabase.from('tag_groups').update(patch).eq('id', id)),
    onSuccess: invalidate,
  })
  const removeGroup = useMutation({ mutationFn: (id: string) => run(supabase.from('tag_groups').delete().eq('id', id)), onSuccess: invalidateAll })
  const addTag = useMutation({
    mutationFn: ({ groupId, name }: { groupId: string; name: string }) => run(supabase.from('group_tags').insert({ group_id: groupId, name: name.trim(), sort_order: 1000 })),
    onSuccess: invalidate,
  })
  const updateTag = useMutation({
    mutationFn: ({ id, ...patch }: { id: string; name?: string; archived?: boolean }) => run(supabase.from('group_tags').update(patch).eq('id', id)),
    onSuccess: invalidate,
  })
  const removeTag = useMutation({ mutationFn: (id: string) => run(supabase.from('group_tags').delete().eq('id', id)), onSuccess: invalidateAll })

  return { addGroup, updateGroup, removeGroup, addTag, updateTag, removeTag }
}
