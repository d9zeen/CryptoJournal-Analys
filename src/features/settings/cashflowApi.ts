/** Пополнения и выводы (0040): список, добавить, удалить; капитал для процентов и риска «% от депозита» */
import { useCallback, useMemo } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/features/auth/AuthProvider'
import { useProfile } from '@/features/settings/api'
import { capitalAt, flowTotals, type CashFlow } from '@/lib/calc/cashflow'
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
 * Заработано по дневнику до момента before (null — до сих пор), $: закрытые сделки, считает база (pnl_before, 0043) — не грузим все сделки ради одной суммы.
 * Функции ещё нет (миграция не применена) — 0, как раньше. Ключ начинается с 'trades': поменялись сделки — пересчитается.
 */
export function useEarned(before: string | null, enabled = true) {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['trades', user?.id, 'earned', before],
    enabled: Boolean(user) && enabled,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('pnl_before', { p_at: before })
      if (error) {
        if (error.code === 'PGRST202' || error.code === '42883') return 0
        throw error
      }
      return Number(data ?? 0)
    },
    placeholderData: keepPreviousData,
  })
}

/** Заработано к этому моменту — нужно, только если были выводы (вывод прибыли депозит не уменьшает); пока грузится — считаем, что выводили прибыль */
function useEarnedNow(flows: readonly CashFlow[]): number {
  const { data } = useEarned(null, flows.some((f) => f.amount < 0))
  return data ?? Infinity
}

/** Депозит сейчас от стартового: + пополнения − выводы (кроме выводов прибыли). Стартовый — аргументом: в настройках он ещё не сохранён */
export function useCapitalNow(): (start: number | null) => number | null {
  const flows = useFlows()
  const earned = useEarnedNow(flows)
  return useCallback((start) => (flows.length ? capitalAt(start, flows, null, earned) : start), [flows, earned])
}

/** Итоги пополнений и выводов для «Настройки → Торговля → Счёт» */
export function useFlowTotals(start: number | null) {
  const flows = useFlows()
  const earned = useEarnedNow(flows)
  return useMemo(() => flowTotals(start, flows, earned), [start, flows, earned])
}

/**
 * Профиль, в котором «депозит» для процентов уже с пополнениями и выводами: риск «% от депозита», дневной лимит и правила
 * считаются от депозита сейчас
 */
export function useCapitalProfile(): Profile | undefined {
  const { data: profile } = useProfile()
  const capital = useCapitalNow()
  return useMemo(() => profile && { ...profile, starting_balance: capital(profile.starting_balance) }, [profile, capital])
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
