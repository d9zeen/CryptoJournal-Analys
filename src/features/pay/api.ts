/**
 * Оплата тарифов криптой на кошелёк владельца (0029): настройки (адреса), счёт (create_invoice), статус счёта, история.
 * Тариф включает сервер (pay-watcher) — браузер только спрашивает статус счёта раз в несколько секунд.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/features/auth/AuthProvider'
import type { Plan } from '@/types/db'
import type { Months } from '@/lib/plans'

export type PayNetwork = 'tron' | 'bsc' | 'base'
export type PayToken = 'USDT' | 'USDC'
/** сеть + монета, которые принимаем (так же проверяет create_invoice в базе) */
export const PAY_METHODS: { network: PayNetwork; token: PayToken; evm: boolean }[] = [
  { network: 'tron', token: 'USDT', evm: false },
  { network: 'bsc', token: 'USDT', evm: true },
  { network: 'bsc', token: 'USDC', evm: true },
  { network: 'base', token: 'USDC', evm: true },
]

export type PaySettings = { tron_address: string | null; evm_address: string | null; enabled: boolean }
export type Invoice = {
  id: string
  plan: Exclude<Plan, 'free'>
  /** срок: 1 / 3 / 6 / 12 мес (как «Подписка», lib/plans PERIODS) */
  months: Months
  network: PayNetwork
  token: PayToken
  amount: number | string
  address: string
  status: 'pending' | 'paid'
  created_at: string
  expires_at: string
  paid_at: string | null
  tx_hash: string | null
  paid_until: string | null
}

/** какие способы сейчас доступны: оплата включена и есть адрес нужной сети */
export const availableMethods = (s: PaySettings | null | undefined) =>
  !s?.enabled ? [] : PAY_METHODS.filter((m) => (m.evm ? Boolean(s.evm_address) : Boolean(s.tron_address)))

export function usePaySettings() {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['paySettings'],
    enabled: Boolean(user),
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from('payment_settings').select('tron_address, evm_address, enabled').maybeSingle()
      if (error) return null // миграция ещё не применена — оплаты нет
      return data as PaySettings | null
    },
  })
}

export function useCreateInvoice() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (a: { plan: Exclude<Plan, 'free'>; months: Months; network: PayNetwork; token: PayToken }) => {
      const { data, error } = await supabase.rpc('create_invoice', { p_plan: a.plan, p_months: a.months, p_network: a.network, p_token: a.token })
      if (error) throw error
      return data as Invoice
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['invoices'] }),
  })
}

/** счёт: пока не оплачен — спрашиваем каждые 8 с; оплачен — обновляем тариф на всём сайте */
export function useInvoice(id: string | null) {
  const qc = useQueryClient()
  return useQuery({
    queryKey: ['invoice', id],
    enabled: Boolean(id),
    refetchInterval: (q) => ((q.state.data as Invoice | undefined)?.status === 'paid' ? false : 8000),
    queryFn: async () => {
      const { data, error } = await supabase.from('payment_invoices').select('*').eq('id', id!).maybeSingle()
      if (error) throw error
      const inv = data as Invoice | null
      if (inv?.status === 'paid') {
        qc.invalidateQueries({ queryKey: ['profile'] })
        qc.invalidateQueries({ queryKey: ['usage'] })
        qc.invalidateQueries({ queryKey: ['invoices'] })
      }
      return inv
    },
  })
}

/** мои оплаты (только оплаченные), последние 20 */
export function usePayments() {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['invoices', user?.id],
    enabled: Boolean(user),
    queryFn: async () => {
      const { data, error } = await supabase.from('payment_invoices').select('*').eq('status', 'paid').order('paid_at', { ascending: false }).limit(20)
      if (error) return [] as Invoice[]
      return (data ?? []) as Invoice[]
    },
  })
}
