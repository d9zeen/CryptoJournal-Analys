import { useCallback, useMemo } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/features/auth/AuthProvider'
import type { TradeInput, TradeScreenshot, TradeWithTags } from '@/types/db'
import { deleteScreenshots, uploadScreenshot } from './screenshot'
import { useProfile } from '@/features/settings/api'
import { useCapitalProfile } from '@/features/settings/cashflowApi'
import { riskPerTradeUsd, riskRules, withAssumedR, withEven, type RiskRules } from '@/lib/calc/tradingSettings'

const BASE_SELECT = '*, trade_mistakes(tag_id), trade_screenshots(id, trade_id, path, sort_order, created_at)'

/**
 * Теги своих групп (0041) приходят вместе со сделкой. Пока миграция не применена, связи trade_group_tags в базе нет
 * и запрос с ней падает (PGRST200) — тогда один раз переходим на запрос без неё, и сайт работает как раньше.
 */
let groupTags = true
const select = () => (groupTags ? `${BASE_SELECT}, trade_group_tags(tag_id)` : BASE_SELECT)
const missingGroups = (e: { message?: string; code?: string } | null) => Boolean(e && groupTags && `${e.code} ${e.message}`.includes('trade_group_tags'))

/** Запрос к сделкам; без таблицы своих групп — повтор без неё */
async function withGroups<R extends { error: { message?: string; code?: string } | null }>(run: (sel: string) => PromiseLike<R>): Promise<R> {
  const res = await run(select())
  if (!missingGroups(res.error)) return res
  groupTags = false
  return run(select())
}

/** Можно ли сохранять теги своих групп (таблица есть) */
export const groupTagsReady = () => groupTags

export type DateRange = { from: string | null; to: string | null }

/** Сколько строк забираем одним запросом. Supabase по умолчанию отдаёт не больше 1000 за раз. */
const PAGE = 1000

/**
 * Все сделки за период (по дате входа), пачками по 1000 — сколько бы их ни было.
 * Общее число узнаём у базы (count), поэтому не зависим от её лимита строк на запрос.
 */
export async function fetchTradesPaged(range: DateRange, ascending = false): Promise<TradeWithTags[]> {
  const all: TradeWithTags[] = []
  let total: number | null = null
  for (let from = 0; ; from += PAGE) {
    const { data, error, count } = await withGroups((sel) => {
      let q = supabase
        .from('trades')
        // общее число считаем один раз — на первой пачке
        .select(sel, from === 0 ? { count: 'exact' } : undefined)
        .order('entry_at', { ascending })
        .order('id')
        .range(from, from + PAGE - 1)
      if (range.from) q = q.gte('entry_at', range.from)
      if (range.to) q = q.lt('entry_at', range.to)
      return q
    })
    if (error) throw error
    if (from === 0) total = count
    all.push(...(data as unknown as TradeWithTags[]))
    // конец: база сказала, сколько всего, и мы всё забрали — или пришла неполная пачка
    if (data.length === 0 || (total !== null && all.length >= total) || (total === null && data.length < PAGE)) return all
  }
}

/** Риск на сделку из «Настройки → Торговля» (0028) в $: у сделок без стопа R = PnL / риск (r_assumed) */
export function useRiskPerTrade(): number | null {
  const profile = useCapitalProfile()
  return profile ? riskPerTradeUsd(profile) : null
}

/** Правила риска из «Настройки → Торговля» (0039): что считать нарушением */
export function useRiskRules(): RiskRules {
  const profile = useCapitalProfile()
  return useMemo(() => riskRules(profile), [profile])
}

/** Порог безубытка из «Настройки → Торговля» (0039), $: такие сделки — ни плюс, ни минус (even) */
function useBreakeven(): number | null {
  return useProfile().data?.breakeven_usd ?? null
}

/** Сделки за период (по дате входа). Остальные фильтры — на клиенте. */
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
      const { data, error } = await withGroups((sel) => supabase.from('trades').select(sel).eq('id', id!).maybeSingle())
      if (error) throw error
      return data as TradeWithTags | null
    },
  })
}

export type SaveTradeArgs = {
  trade: TradeInput
  tagIds: string[]
  /** теги своих групп (0041); не передали — не трогаем */
  groupTagIds?: string[]
  isNew: boolean
  /** скриншоты: добавить новые (сжатые картинки) и убрать сохранённые */
  screenshots?: { add: Blob[]; remove: TradeScreenshot[]; nextOrder: number }
}

export function useSaveTrade() {
  const qc = useQueryClient()
  const { user } = useAuth()
  return useMutation({
    mutationFn: async ({ trade, tagIds, groupTagIds, isNew, screenshots }: SaveTradeArgs) => {
      // 1. сама сделка
      const { error } = isNew
        ? await supabase.from('trades').insert(trade)
        : await supabase.from('trades').update(trade).eq('id', trade.id)
      if (error) throw error

      // 2. теги ошибок: убираем снятые, добавляем новые
      if (!isNew) {
        let del = supabase.from('trade_mistakes').delete().eq('trade_id', trade.id)
        if (tagIds.length) del = del.not('tag_id', 'in', `(${tagIds.join(',')})`)
        const { error: delErr } = await del
        if (delErr) throw delErr
      }
      if (tagIds.length) {
        const rows = tagIds.map((tag_id) => ({ trade_id: trade.id, tag_id }))
        const { error: tagErr } = await supabase.from('trade_mistakes').upsert(rows, { ignoreDuplicates: true })
        if (tagErr) throw tagErr
      }

      // 2б. теги своих групп (0041) — так же; таблицы ещё нет — пропускаем
      if (groupTagIds && groupTags) {
        if (!isNew) {
          let del = supabase.from('trade_group_tags').delete().eq('trade_id', trade.id)
          if (groupTagIds.length) del = del.not('tag_id', 'in', `(${groupTagIds.join(',')})`)
          const { error: delErr } = await del
          if (delErr) throw delErr
        }
        if (groupTagIds.length) {
          const rows = groupTagIds.map((tag_id) => ({ trade_id: trade.id, tag_id }))
          const { error: gErr } = await supabase.from('trade_group_tags').upsert(rows, { ignoreDuplicates: true })
          if (gErr) throw gErr
        }
      }

      // 3. скриншоты: сначала убрать отмеченные, потом загрузить новые
      if (screenshots?.remove.length) {
        const { error: rmErr } = await supabase.from('trade_screenshots').delete().in('id', screenshots.remove.map((s) => s.id))
        if (rmErr) throw rmErr
        await deleteScreenshots(screenshots.remove.map((s) => s.path))
      }
      if (screenshots?.add.length) {
        const uploaded: string[] = []
        try {
          for (const blob of screenshots.add) uploaded.push(await uploadScreenshot(user!.id, trade.id, blob))
          const rows = uploaded.map((path, i) => ({ trade_id: trade.id, path, sort_order: screenshots.nextOrder + i }))
          const { error: insErr } = await supabase.from('trade_screenshots').insert(rows)
          if (insErr) throw insErr
        } catch (e) {
          await deleteScreenshots(uploaded) // не оставляем «осиротевшие» файлы
          throw e
        }
      }
      return trade.id
    },
    onSuccess: (id) => {
      qc.invalidateQueries({ queryKey: ['trades'] })
      qc.invalidateQueries({ queryKey: ['trade', id] })
      qc.invalidateQueries({ queryKey: ['usage'] })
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
    onSuccess: () => qc.invalidateQueries({ queryKey: ['trades'] }),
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
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['trades'] })
      qc.invalidateQueries({ queryKey: ['usage'] })
    },
  })
}
