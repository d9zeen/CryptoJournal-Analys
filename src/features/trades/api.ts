import { useCallback, useMemo } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { invalidateTrades } from '@/lib/queryClient'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/features/auth/AuthProvider'
import type { TradeInput, TradeScreenshot, TradeWithTags } from '@/types/db'
import { deleteScreenshots, uploadScreenshot } from './screenshot'
import { useProfile } from '@/features/settings/api'
import { rangeFilter } from '@/lib/tradeDate'
import { riskPerTradeUsd, riskRules, withAssumedR, withEven, type RiskRules } from '@/lib/calc/tradingSettings'

const SELECT = '*, trade_mistakes(tag_id), trade_screenshots(id, trade_id, path, sort_order, created_at)'

export type DateRange = { from: string | null; to: string | null }

/** Сколько строк забираем одним запросом. Supabase по умолчанию отдаёт не больше 1000 за раз. */
const PAGE = 1000

/**
 * Все сделки за период (по дате закрытия, открытые — по входу: lib/tradeDate.ts), пачками по 1000 — сколько бы их ни было.
 * Общее число узнаём у базы (count), поэтому не зависим от её лимита строк на запрос.
 */
export async function fetchTradesPaged(range: DateRange, ascending = false): Promise<TradeWithTags[]> {
  const all: TradeWithTags[] = []
  let total: number | null = null
  const period = rangeFilter(range)
  for (let from = 0; ; from += PAGE) {
    let q = supabase
      .from('trades')
      // общее число считаем один раз — на первой пачке
      .select(SELECT, from === 0 ? { count: 'exact' } : undefined)
      .order('entry_at', { ascending })
      .order('id')
      .range(from, from + PAGE - 1)
    if (period) q = q.or(period)
    const { data, error, count } = await q
    if (error) throw error
    if (from === 0) total = count
    all.push(...(data as TradeWithTags[]))
    // конец: база сказала, сколько всего, и мы всё забрали — или пришла неполная пачка
    if (data.length === 0 || (total !== null && all.length >= total) || (total === null && data.length < PAGE)) return all
  }
}

/** Риск на сделку из «Настройки → Торговля» (0028) в $: у сделок без стопа R = PnL / риск (r_assumed) */
export function useRiskPerTrade(): number | null {
  const { data: profile } = useProfile()
  return profile ? riskPerTradeUsd(profile) : null
}

/** Правила риска из «Настройки → Торговля» (0039): что считать нарушением */
export function useRiskRules(): RiskRules {
  const { data: profile } = useProfile()
  return useMemo(() => riskRules(profile), [profile])
}

/** Порог безубытка из «Настройки → Торговля» (0039), $: такие сделки — ни плюс, ни минус (even) */
function useBreakeven(): number | null {
  return useProfile().data?.breakeven_usd ?? null
}

/** Сделки за период (по дате закрытия, открытые — по входу). Остальные фильтры — на клиенте. */
export function useTrades(range: DateRange, enabled = true) {
  const { user } = useAuth()
  const risk = useRiskPerTrade()
  const be = useBreakeven()
  const select = useCallback((rows: TradeWithTags[]) => withEven(withAssumedR(rows, risk), be), [risk, be])
  return useQuery({
    queryKey: ['trades', user?.id, range.from, range.to],
    enabled: Boolean(user) && enabled,
    queryFn: () => fetchTradesPaged(range),
    select,
    // при смене периода показываем прежние сделки, пока грузятся новые: страница не мигает заготовками,
    // а числа прокручиваются к новым значениям (№13)
    placeholderData: keepPreviousData,
  })
}

export function useTrade(id: string | undefined) {
  const { user } = useAuth()
  const risk = useRiskPerTrade()
  const be = useBreakeven()
  const select = useCallback((row: TradeWithTags | null) => (row ? withEven(withAssumedR([row], risk), be)[0] : row), [risk, be])
  return useQuery({
    select,
    queryKey: ['trade', id],
    enabled: Boolean(user && id),
    queryFn: async () => {
      const { data, error } = await supabase.from('trades').select(SELECT).eq('id', id!).maybeSingle()
      if (error) throw error
      return data as TradeWithTags | null
    },
  })
}

/** Сама сделка записана, а теги или скриншоты — нет: повтор дописывает их, а не создаёт сделку ещё раз */
export class PartialSaveError extends Error {
  constructor(
    public part: 'tags' | 'screenshots',
    public reason: unknown,
  ) {
    super(part)
  }
}

export type SaveTradeArgs = {
  id: string
  tagIds: string[]
  /** теги, какими форма их видела: снимаем только снятые в ней (нет — снимаем все, кроме tagIds) */
  prevTagIds?: string[]
  /** скриншоты: добавить новые (сжатые картинки) и убрать сохранённые */
  screenshots?: { add: Blob[]; remove: TradeScreenshot[]; nextOrder: number }
} & (
  | { isNew: true; trade: TradeInput }
  /** правка — только изменённые поля */
  | { isNew: false; trade: Partial<TradeInput> }
)

/** Эта же сделка уже записана (прошлая попытка дошла до базы, а ответ потерялся): номер придумывает форма, чужим он не бывает */
const sameTradeExists = (e: { code?: string; message?: string }) => e.code === '23505' && /trades_pkey|trades_id_user_id_key/.test(e.message ?? '')

/** Теги ошибок: убираем снятые, добавляем новые. prev — какими были; не знаем — убираем все, кроме tagIds */
async function saveTags(tradeId: string, tagIds: string[], prev: string[] | undefined) {
  const gone = prev?.filter((x) => !tagIds.includes(x))
  if (!gone || gone.length) {
    let del = supabase.from('trade_mistakes').delete().eq('trade_id', tradeId)
    if (gone) del = del.in('tag_id', gone)
    else if (tagIds.length) del = del.not('tag_id', 'in', `(${tagIds.join(',')})`)
    const { error } = await del
    if (error) throw error
  }
  const added = tagIds.filter((x) => !prev?.includes(x))
  if (added.length) {
    const { error } = await supabase.from('trade_mistakes').upsert(added.map((tag_id) => ({ trade_id: tradeId, tag_id })), { ignoreDuplicates: true })
    if (error) throw error
  }
}

/** Скриншоты: сначала убрать отмеченные, потом загрузить новые */
async function saveScreenshots(userId: string, tradeId: string, { add, remove, nextOrder }: NonNullable<SaveTradeArgs['screenshots']>) {
  if (remove.length) {
    const { error } = await supabase.from('trade_screenshots').delete().in('id', remove.map((s) => s.id))
    if (error) throw error
    await deleteScreenshots(remove.map((s) => s.path))
  }
  if (!add.length) return
  const uploaded: string[] = []
  try {
    for (const blob of add) uploaded.push(await uploadScreenshot(userId, tradeId, blob))
    const { error } = await supabase.from('trade_screenshots').insert(uploaded.map((path, i) => ({ trade_id: tradeId, path, sort_order: nextOrder + i })))
    if (error) throw error
  } catch (e) {
    await deleteScreenshots(uploaded) // не оставляем «осиротевшие» файлы
    throw e
  }
}

export function useSaveTrade() {
  const qc = useQueryClient()
  const { user } = useAuth()
  return useMutation({
    mutationFn: async ({ id, tagIds, prevTagIds, screenshots, ...save }: SaveTradeArgs) => {
      // 1. сама сделка
      const update = (trade: Partial<TradeInput>) => supabase.from('trades').update(trade).eq('id', id)
      if (save.isNew) {
        let { error } = await supabase.from('trades').insert(save.trade)
        if (error && sameTradeExists(error)) ({ error } = await update(save.trade))
        if (error) throw error
      } else if (Object.keys(save.trade).length) {
        const { error } = await update(save.trade)
        if (error) throw error
      }

      // дальше сделка уже в базе: сбой здесь — «записана, но не вся» (PartialSaveError)
      let part: PartialSaveError['part'] = 'tags'
      try {
        await saveTags(id, tagIds, save.isNew ? [] : prevTagIds)
        part = 'screenshots'
        if (screenshots) await saveScreenshots(user!.id, id, screenshots)
      } catch (e) {
        throw new PartialSaveError(part, e)
      }
      return id
    },
    // и после сбоя тоже: сама сделка могла уже записаться
    onSettled: () => {
      invalidateTrades(qc)
      void qc.invalidateQueries({ queryKey: ['usage'] })
    },
  })
}

export function useDeleteTrade() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (trade: Pick<TradeWithTags, 'id' | 'screenshot_path' | 'trade_screenshots'>) => {
      const paths = (trade.trade_screenshots ?? []).map((s) => s.path)
      if (trade.screenshot_path && !paths.includes(trade.screenshot_path)) paths.push(trade.screenshot_path)
      const { error } = await supabase.from('trades').delete().eq('id', trade.id)
      if (error) throw error
      await deleteScreenshots(paths)
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['trades'] }),
  })
}

/** Массовые действия со списком сделок: запросы пачками по 100 id (длинный адрес запроса иначе не пройдёт) */
const BATCH = 100
const chunks = <T,>(xs: T[]) => Array.from({ length: Math.ceil(xs.length / BATCH) }, (_, i) => xs.slice(i * BATCH, i * BATCH + BATCH))

/** Назначить сетап выбранным сделкам (null — убрать сетап) */
export function useBulkSetSetup() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ ids, setupId }: { ids: string[]; setupId: string | null }) => {
      for (const part of chunks(ids)) {
        const { error } = await supabase.from('trades').update({ setup_id: setupId }).in('id', part)
        if (error) throw error
      }
    },
    // и после сбоя: часть пачек могла уже записаться
    onSettled: () => invalidateTrades(qc),
  })
}

/** Удалить выбранные сделки вместе с их скриншотами */
export function useBulkDelete() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (trades: Pick<TradeWithTags, 'id' | 'screenshot_path' | 'trade_screenshots'>[]) => {
      for (const part of chunks(trades)) {
        const { error } = await supabase.from('trades').delete().in('id', part.map((t) => t.id))
        if (error) throw error
        const paths = part.flatMap((t) => [...(t.trade_screenshots ?? []).map((s) => s.path), ...(t.screenshot_path ? [t.screenshot_path] : [])])
        if (paths.length) await deleteScreenshots([...new Set(paths)])
      }
    },
    onSettled: () => {
      invalidateTrades(qc)
      void qc.invalidateQueries({ queryKey: ['usage'] })
    },
  })
}
