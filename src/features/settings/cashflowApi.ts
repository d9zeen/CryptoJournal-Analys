/** Пополнения и выводы (0040): список, добавить, удалить; капитал для процентов и риска «% от депозита» */
import { useMemo } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/features/auth/AuthProvider'
import { useProfile } from '@/features/settings/api'
import { capitalAt, type CashFlow } from '@/lib/calc/cashflow'
import type { CashFlowRow, Profile } from '@/types/db'

/** Наибольшая длина заметки (то же — check в базе) */
export const FLOW_NOTE_MAX = 200

/** Все пополнения и выводы, новые сверху. Таблицы ещё нет (миграция не применена) — пустой список, сайт работает как раньше */
export function useCashFlows() {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['cashflows', user?.id],
    enabled: Boolean(user),
    queryFn: async () => {
      const { data, error } = await supabase.from('cash_flows').select('*').order('at', { ascending: false }).limit(1000)
      if (error) {
        if (error.code === '42P01' || error.code === 'PGRST205') return [] as CashFlowRow[]
        throw error
      }
      return (data as CashFlowRow[]).map((f) => ({ ...f, amount: Number(f.amount) }))
    },
  })
}

/** Для расчётов: только время и сумма, по возрастанию времени */
export function useFlows(): CashFlow[] {
  const { data } = useCashFlows()
  return useMemo(() => (data ?? []).map((f) => ({ at: f.at, amount: f.amount })).sort((a, b) => a.at.localeCompare(b.at)), [data])
}

/**
 * Профиль, в котором «депозит» для процентов уже с пополнениями и выводами: риск «% от депозита», дневной лимит и правила
 * считаются от денег на счёте сейчас (стартовый + пополнения − выводы)
 */
export function useCapitalProfile(): Profile | undefined {
  const { data: profile } = useProfile()
  const flows = useFlows()
  return useMemo(() => (profile && flows.length ? { ...profile, starting_balance: capitalAt(profile.starting_balance, flows) } : profile), [profile, flows])
}

export function useAddCashFlow() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (row: { at: string; amount: number; note: string }) => {
      const { error } = await supabase.from('cash_flows').insert({ at: row.at, amount: row.amount, note: row.note.trim().slice(0, FLOW_NOTE_MAX) })
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['cashflows'] }),
  })
}

export function useDeleteCashFlow() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('cash_flows').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['cashflows'] }),
  })
}
