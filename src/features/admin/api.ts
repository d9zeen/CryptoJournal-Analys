/** Админка: все запросы идут через функции базы, которые сами проверяют, что ты админ (миграция 0005). */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/features/auth/AuthProvider'
import type { AdminUser, Plan } from '@/types/db'

// При открытии /admin проверяем доступ заново, даже если в меню уже есть щит.
export function useIsAdmin({ recheck = false } = {}) {
  const { user, isGuest } = useAuth()
  const enabled = Boolean(user) && !isGuest
  const access = useQuery({
    queryKey: ['isAdmin', user?.id],
    enabled,
    staleTime: 5 * 60_000,
    refetchOnMount: recheck ? 'always' : true,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: 'always',
    queryFn: async () => {
      const { data, error } = await supabase.rpc('is_admin')
      return !error && data === true
    },
  })
  // Старый ответ из кэша не открывает маршрут. При ошибке доступ закрыт.
  const checking = enabled && !access.isPaused && (access.isPending || (recheck && !access.isFetchedAfterMount))
  return { data: enabled && !access.isPaused && !checking && access.isSuccess && access.data === true, checking }
}

export function useAdminUsers() {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['adminUsers', user?.id],
    gcTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_list_users')
      if (error) throw error
      return (data ?? []) as AdminUser[]
    },
  })
}

function useAdminMutation<A>(run: (a: A) => Promise<void>) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['adminUsers'] })
      // если админ поменял тариф или лимит себе — обновить и свои данные
      qc.invalidateQueries({ queryKey: ['usage'] })
      qc.invalidateQueries({ queryKey: ['profile'] })
    },
  })
}

export function useAdminSetPlan() {
  return useAdminMutation(async ({ userId, plan, until }: { userId: string; plan: Plan; until: string | null }) => {
    const { error } = await supabase.rpc('admin_set_plan', { p_user: userId, p_plan: plan, p_until: until })
    if (error) throw error
  })
}

export function useAdminResetUsage() {
  return useAdminMutation(async (userId: string) => {
    const { error } = await supabase.rpc('admin_reset_usage', { p_user: userId })
    if (error) throw error
  })
}

/** Выдать / снять админку (себя снять нельзя — проверяет база) */
export function useAdminSetAdmin() {
  return useAdminMutation(async ({ userId, admin }: { userId: string; admin: boolean }) => {
    const { error } = await supabase.rpc('admin_set_admin', { p_user: userId, p_admin: admin })
    if (error) throw error
  })
}
