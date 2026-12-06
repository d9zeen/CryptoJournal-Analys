/**
 * Оплата тарифов криптой на кошелёк владельца (0029): настройки (адреса), счёт (create_invoice), статус счёта, история.
 * Тариф включает сервер (pay-watcher) — браузер только спрашивает статус счёта раз в несколько секунд.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/features/auth/AuthProvider'
import type { Plan } from '@/types/db'
import type { Months } from '@/lib/plans'

export type PayNetwork = 'tron' | 'bsc' | 'base' | 'ton' | 'solana'
export type PayToken = 'USDT' | 'USDC'
/** какой адрес владельца нужен способу (колонка payment_settings) */
export type PayAddressKey = 'tron_address' | 'evm_address' | 'ton_address' | 'sol_address'
/** сеть + монета, которые принимаем (так же проверяет create_invoice в базе, 0034), в порядке показа */
export const PAY_METHODS: { network: PayNetwork; token: PayToken; address: PayAddressKey }[] = [
  { network: 'tron', token: 'USDT', address: 'tron_address' },
  { network: 'ton', token: 'USDT', address: 'ton_address' },
  { network: 'solana', token: 'USDT', address: 'sol_address' },
  { network: 'solana', token: 'USDC', address: 'sol_address' },
  { network: 'bsc', token: 'USDT', address: 'evm_address' },
  { network: 'bsc', token: 'USDC', address: 'evm_address' },
  { network: 'base', token: 'USDC', address: 'evm_address' },
]

export type PaySettings = Record<PayAddressKey, string | null> & { enabled: boolean }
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
  !s?.enabled ? [] : PAY_METHODS.filter((m) => Boolean(s[m.address]))

export function usePaySettings() {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['paySettings'],
    enabled: Boolean(user),
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from('payment_settings').select('tron_address, evm_address, ton_address, sol_address, enabled').maybeSingle()
      if (!error) return data as PaySettings | null
      // 0034 ещё не применена (нет колонок TON / Solana) — прежние сети работают как раньше
      const old = await supabase.from('payment_settings').select('tron_address, evm_address, enabled').maybeSingle()
      if (old.error || !old.data) return null // 0029 не применена — оплаты нет
      return { ...(old.data as Pick<PaySettings, 'tron_address' | 'evm_address' | 'enabled'>), ton_address: null, sol_address: null }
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

/** 19.004700 → «19.0047»: сумма счёта без хвостовых нулей (отдельно от PayFlow — его с QR грузим только в окне оплаты) */
export const payAmount = (a: number | string) => String(a).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')

/** счёт истёк (час прошёл, не оплачен) */
export const invoiceExpired = (inv: Pick<Invoice, 'status' | 'expires_at'>, now = Date.now()) => inv.status !== 'paid' && Date.parse(inv.expires_at) <= now

/**
 * счёт: пока не оплачен и не истёк — спрашиваем каждые 8 с; оплачен — обновляем тариф на всём сайте;
 * истёк — больше не спрашиваем (аудит 04.12.2026: опрос шёл каждые 8 с, пока окно открыто)
 */
/**
 * Открытый (не оплачен, час не прошёл) счёт на этот тариф — окно «Купить» показывает его снова, а не создаёт новый с другим хвостом
 * (аудит 04.12.2026: закрыл окно — счёт терялся, повторное открытие давало вторую сумму; человек мог перевести по первой).
 */
export async function fetchOpenInvoice(plan: Invoice['plan']): Promise<Invoice | null> {
  const { data, error } = await supabase
    .from('payment_invoices')
    .select('*')
    .eq('status', 'pending')
    .eq('plan', plan)
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) return null
  return (data as Invoice | null) ?? null
}

export function useInvoice(id: string | null) {
  const qc = useQueryClient()
  return useQuery({
    queryKey: ['invoice', id],
    enabled: Boolean(id),
    refetchInterval: (q) => {
      const inv = q.state.data as Invoice | null | undefined
      return inv && (inv.status === 'paid' || invoiceExpired(inv)) ? false : 8000
    },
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
