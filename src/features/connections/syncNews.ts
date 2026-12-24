import { useEffect, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/features/auth/AuthProvider'
import { syncNews, type ApiTrade, type SyncNews } from '@/lib/calc/syncNews'
import { freshSince, lateSince, markFreshSeen, setNews } from '@/lib/syncNotice'
import { useConnections } from './api'

const PAGE = 1000

type Answer = SyncNews & { /** created_at последней записанной сделки */ latest: string | null; /** когда спросили базу */ askedAt: number }

async function fetchNews(userId: string, connections: { exchange: string; created_at: string }[]): Promise<Answer> {
  const askedAt = Date.now()
  const seen = { late: lateSince(userId), fresh: freshSince(userId) }
  const since = seen.fresh && Date.parse(seen.fresh) < Date.parse(seen.late) ? seen.fresh : seen.late
  const recent: ApiTrade[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('trades')
      .select('id, symbol, title, side, exchange, market_type, exit_at, pnl, created_at')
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
  const news = syncNews(recent, Object.fromEntries(last), connections, seen)
  const latest = recent.at(-1)?.created_at ?? null
  // новых нет или человек тут впервые — следующие отсчитываем от последней записанной
  if (!news.fresh) markFreshSeen(userId, latest ?? seen.fresh ?? since)
  return { ...news, latest, askedAt }
}

/**
 * Синхронизация (в браузере или на сервере, пока сайт был закрыт) записала сделки — сказать об этом в окошке угла: «Новая сделка» или
 * «Добавлены старые сделки». Ключ запроса начинается с 'trades': после каждой синхронизации он обновляется вместе со списками (invalidateTrades),
 * а ещё — когда вернулись на вкладку: пока она была скрыта, сделку мог записать сервер.
 */
export function useSyncNews(): void {
  const { user, isGuest } = useAuth()
  const { data: conns } = useConnections()
  const qc = useQueryClient()
  const userId = user?.id
  const { data } = useQuery({
    queryKey: ['trades', userId, 'news', conns?.map((c) => c.id).join(',')],
    enabled: Boolean(userId && !isGuest && conns?.length),
    queryFn: () => fetchNews(userId!, conns!),
    refetchOnWindowFocus: 'always',
  })
  useEffect(() => {
    if (userId && data) setNews(userId, data)
  }, [userId, data])

  // сделку записал сервер — списки и PnL на экране о ней ещё не знают: обновить те, что загружены раньше нашего запроса
  const known = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    if (!data) return
    const before = known.current
    known.current = data.latest
    if (before === undefined || !data.latest || before === data.latest) return
    void qc.invalidateQueries({ queryKey: ['trades'], predicate: (q) => q.state.fetchStatus === 'idle' && q.state.dataUpdatedAt < data.askedAt })
  }, [data, qc])
}
