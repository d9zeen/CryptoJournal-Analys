import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/features/auth/AuthProvider'
import { lateTrades, type ApiTrade, type Late } from '@/lib/calc/lateTrades'
import { lateSince, setLate } from '@/lib/lateNotice'
import { useConnections } from './api'

const PAGE = 1000

async function fetchLate(userId: string, connections: { exchange: string; created_at: string }[]): Promise<Late | null> {
  const since = lateSince(userId)
  const recent: ApiTrade[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('trades')
      .select('exchange, market_type, exit_at, pnl, created_at')
      .eq('source', 'api')
      .gt('created_at', since)
      .order('created_at')
      .order('id')
      .range(from, from + PAGE - 1)
    if (error) throw error
    recent.push(...(data as ApiTrade[]))
    if (data.length < PAGE) break
  }
  const exchanges = [...new Set(recent.map((t) => t.exchange))]
  const last = await Promise.all(
    exchanges.map(async (exchange) => {
      const { data, error } = await supabase
        .from('trades')
        .select('exit_at')
        .eq('source', 'api')
        .eq('exchange', exchange)
        .lte('created_at', since)
        .not('exit_at', 'is', null)
        .order('exit_at', { ascending: false })
        .limit(1)
      if (error) throw error
      return [exchange, (data as { exit_at: string }[])[0]?.exit_at] as const
    }),
  )
  return lateTrades(recent, Object.fromEntries(last), connections)
}

/**
 * Синхронизация (в браузере или на сервере, пока сайт был закрыт) дописала давно закрытые сделки — сказать об этом в окошке угла.
 * Ключ запроса начинается с 'trades': после каждой синхронизации он обновляется вместе со списками (invalidateTrades).
 */
export function useLateTrades(): void {
  const { user, isGuest } = useAuth()
  const { data: conns } = useConnections()
  const userId = user?.id
  const { data } = useQuery({
    queryKey: ['trades', userId, 'late', conns?.map((c) => c.id).join(',')],
    enabled: Boolean(userId && !isGuest && conns?.length),
    queryFn: () => fetchLate(userId!, conns!),
  })
  useEffect(() => {
    if (userId && data !== undefined) setLate(userId, data)
  }, [userId, data])
}
