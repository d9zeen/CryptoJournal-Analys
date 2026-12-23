import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/features/auth/AuthProvider'
import { deleteScreenshots } from '@/features/trades/screenshot'
import { hasPendingDeletes, pendingDeletesSettled } from '@/features/trades/pendingDelete'
import { invalidateTrades } from '@/lib/queryClient'
import type { ImportedTrade, TradeNames } from '@/lib/import/types'
import { OWN } from '@/lib/import/own'
import { findTwins, twinRange, type TwinCandidate, type TwinRow } from '@/lib/import/twins'

export type ImportRecord = {
  id: string
  exchange: string
  filename: string | null
  rows_total: number
  rows_imported: number
  rows_skipped: number
  created_at: string
}

const CHUNK = 500 // столько сделок отправляем одним запросом
const ID_CHUNK = 150 // столько id проверяем на дубли одним запросом (длина адреса запроса)
const PARALLEL = 6 // столько проверок дублей идут одновременно

const chunks = <T,>(arr: T[], size: number): T[][] => Array.from({ length: Math.ceil(arr.length / size) }, (_, i) => arr.slice(i * size, (i + 1) * size))

/** Строки таблицы по номерам сделок: пачками, по PARALLEL запросов одновременно — 30 000 сделок за секунды, а не за минуту */
async function rowsByIds<T>(table: 'trades' | 'deleted_trades', columns: string, exchange: string, ids: string[]): Promise<T[]> {
  const out: T[] = []
  const parts = chunks([...new Set(ids)], ID_CHUNK)
  for (let i = 0; i < parts.length; i += PARALLEL) {
    const results = await Promise.all(
      parts.slice(i, i + PARALLEL).map((part) => supabase.from(table).select(columns).eq('exchange', exchange).in('external_id', part)),
    )
    for (const { data, error } of results) {
      if (error) throw error
      out.push(...(data as T[]))
    }
  }
  return out
}

/** Какие из этих id сделок уже есть у пользователя на этой бирже. */
export async function fetchExistingIds(exchange: string, ids: string[]): Promise<Set<string>> {
  return new Set((await rowsByIds<{ external_id: string }>('trades', 'external_id', exchange, ids)).map((r) => r.external_id))
}

/** Какие из них пользователь удалил в дневнике и когда (0042) — синхронизация их не возвращает; загрузка файла — возвращает */
export async function fetchDeletedIds(exchange: string, ids: string[]): Promise<Map<string, string>> {
  const rows = await rowsByIds<{ external_id: string; deleted_at: string }>('deleted_trades', 'external_id, deleted_at', exchange, ids)
  return new Map(rows.map((r) => [r.external_id, r.deleted_at]))
}

/**
 * Какие из этих сделок уже записаны с другим номером (файлом — а теперь по API, или наоборот): lib/import/twins.ts.
 * Берём записанные сделки этой биржи в том же окне времени (пачками по 1000) и сравниваем пару, сторону, время закрытия и PnL.
 */
export async function fetchTwinIds(exchange: string, trades: TwinCandidate[]): Promise<Set<string>> {
  const range = twinRange(trades)
  if (!range) return new Set()
  const rows: TwinRow[] = []
  for (let from = 0; from < 200_000; from += 1000) {
    const { data, error } = await supabase
      .from('trades')
      .select('external_id, symbol, side, entry_at, exit_at, pnl, entry_price, exit_price, size_usd')
      .eq('exchange', exchange)
      .gte('exit_at', range.from)
      .lte('exit_at', range.to)
      .order('exit_at')
      .range(from, from + 999)
    if (error) throw error
    rows.push(...((data ?? []) as TwinRow[]))
    if (!data || data.length < 1000) break
  }
  return findTwins(trades, rows)
}

/** Какие сделки файла уже есть в дневнике — по номеру или двойником; в своей выгрузке биржи разные, сверяем каждую отдельно */
export async function fetchKnownIds(trades: ImportedTrade[]): Promise<Set<string>> {
  const known = new Set<string>()
  for (const exchange of new Set(trades.map((t) => t.exchange))) {
    const mine = trades.filter((t) => t.exchange === exchange)
    const found = await fetchExistingIds(exchange, mine.map((t) => t.external_id))
    const twins = await fetchTwinIds(exchange, mine.filter((t) => !found.has(t.external_id)))
    for (const id of [...found, ...twins]) known.add(id)
  }
  // только что удалённая сделка (её ещё можно вернуть) пока в базе и сошла бы за «уже есть»: дождёмся, чем кончится, и сверим ещё раз
  if (known.size && hasPendingDeletes()) {
    await pendingDeletesSettled()
    return fetchKnownIds(trades)
  }
  return known
}

type TagIds = { setups: Map<string, string>; emotions: Map<string, string>; mistakes: Map<string, string>; groupTags: Map<string, string> }

/** Списки пользователя: название → id, чтобы вернуть теги сделкам из своей выгрузки. Тега с таким названием уже нет — сделка без него */
async function fetchTagIds(): Promise<TagIds> {
  const [setups, emotions, mistakes, groups, tags] = await Promise.all([
    supabase.from('setups').select('id, name'),
    supabase.from('emotions').select('id, name'),
    supabase.from('mistake_tags').select('id, name'),
    supabase.from('tag_groups').select('id, name'),
    supabase.from('group_tags').select('id, group_id, name'),
  ])
  for (const r of [setups, emotions, mistakes]) if (r.error) throw r.error
  const byName = (rows: unknown) => new Map(((rows ?? []) as { id: string; name: string }[]).map((x) => [x.name, x.id]))
  const group = new Map(((groups.data ?? []) as { id: string; name: string }[]).map((g) => [g.id, g.name]))
  const groupTags = new Map(((tags.data ?? []) as { id: string; group_id: string; name: string }[]).map((x) => [`${group.get(x.group_id) ?? ''}: ${x.name}`, x.id]))
  return { setups: byName(setups.data), emotions: byName(emotions.data), mistakes: byName(mistakes.data), groupTags }
}

/** Ошибки и теги своих групп — отдельные таблицы: дописываем после самих сделок */
async function linkTags(rows: { id: string; names?: TradeNames }[], tags: TagIds): Promise<unknown> {
  const links = (of: (n: TradeNames) => string[], ids: Map<string, string>) =>
    rows.flatMap((r) => (r.names ? [...new Set(of(r.names))].flatMap((n) => (ids.has(n) ? [{ trade_id: r.id, tag_id: ids.get(n)! }] : [])) : []))
  for (const [table, list] of [
    ['trade_mistakes', links((n) => n.mistakes, tags.mistakes)],
    ['trade_group_tags', links((n) => n.groupTags, tags.groupTags)],
  ] as const) {
    if (!list.length) continue
    const { error } = await supabase.from(table).insert(list)
    if (error) return error
  }
  return null
}

/** История импортов, новые сверху */
export function useImports() {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['imports', user?.id],
    enabled: Boolean(user),
    queryFn: async () => {
      const { data, error } = await supabase.from('imports').select('*').order('created_at', { ascending: false }).limit(50)
      if (error) throw error
      return data as ImportRecord[]
    },
  })
}

export type RunImportArgs = {
  exchange: string
  filename: string
  rowsTotal: number
  trades: ImportedTrade[]
  /** 'api' — сделки пришли синхронизацией с биржей */
  source?: 'import' | 'api'
  /** после каждой отправленной пачки: сколько сделок уже обработано из скольких (для полосы прогресса) */
  onProgress?: (done: number, total: number) => void
}

export type RunImportResult = {
  importId: string
  inserted: number
  /** id, которые оказались дублями прямо во время вставки (например, импорт в двух вкладках) */
  duplicates: number
  /** ошибка, на которой остановились (например, FREE_LIMIT_REACHED); то, что успели, — сохранено */
  error: unknown | null
}

/**
 * Импорт: запись в журнал → сделки пачками по 100 → итоговые счётчики в журнал.
 * Если пачка упёрлась в дубль (кто-то успел раньше) — досылаем её по одной, пропуская дубли.
 * Лимит Free дополнительно проверяет триггер в базе: на нём останавливаемся.
 */
export async function runImport({ exchange, filename, rowsTotal, trades, source = 'import', onProgress }: RunImportArgs): Promise<RunImportResult> {
  // своя выгрузка: сетап и эмоция — сразу в сделке, ошибки и свои теги — отдельными строками после неё
  const tags = exchange === OWN ? await fetchTagIds() : null
  const { data: rec, error: recErr } = await supabase
    .from('imports')
    .insert({ exchange, filename: filename.slice(0, 200), rows_total: rowsTotal })
    .select('id')
    .single()
  if (recErr) throw recErr
  const importId = (rec as { id: string }).id

  const toRow = ({ names, ...t }: ImportedTrade) => ({
    ...t,
    ...(tags && { setup_id: tags.setups.get(names?.setup ?? '') ?? null, emotion_id: tags.emotions.get(names?.emotion ?? '') ?? null }),
    id: crypto.randomUUID(),
    source,
    import_id: importId,
  })
  let inserted = 0
  let duplicates = 0
  let stopError: unknown = null
  onProgress?.(0, trades.length)

  outer: for (const part of chunks(trades, CHUNK)) {
    const rows = part.map(toRow)
    const { error } = await supabase.from('trades').insert(rows)
    if (!error) {
      inserted += part.length
      stopError = tags && (await linkTags(rows.map((r, i) => ({ id: r.id, names: part[i].names })), tags))
      if (stopError) break
      onProgress?.(inserted + duplicates, trades.length)
      continue
    }
    if (error.code !== '23505') {
      stopError = error
      break
    }
    for (const t of part) {
      const row = toRow(t)
      const { error: oneErr } = await supabase.from('trades').insert(row)
      if (!oneErr) {
        inserted++
        stopError = tags && (await linkTags([{ id: row.id, names: t.names }], tags))
        if (stopError) break outer
      }
      else if (oneErr.code === '23505') duplicates++
      else {
        stopError = oneErr
        break outer
      }
    }
    onProgress?.(inserted + duplicates, trades.length)
  }

  await supabase
    .from('imports')
    .update({ rows_imported: inserted, rows_skipped: rowsTotal - inserted })
    .eq('id', importId)

  return { importId, inserted, duplicates, error: stopError }
}

export function useRunImport() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: runImport,
    onSettled: () => {
      invalidateTrades(qc)
      qc.invalidateQueries({ queryKey: ['usage'] })
      qc.invalidateQueries({ queryKey: ['imports'] })
    },
  })
}

/** Отменить импорт: удалить его сделки (и скриншоты, если успел добавить) и запись в журнале. Лимит не возвращается. */
export function useDeleteImport() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (importId: string) => {
      const { data: shots, error: shotErr } = await supabase
        .from('trades')
        .select('screenshot_path, trade_screenshots(path)')
        .eq('import_id', importId)
      if (shotErr) throw shotErr
      const paths = (shots as { screenshot_path: string | null; trade_screenshots: { path: string }[] }[]).flatMap((s) => [
        ...s.trade_screenshots.map((x) => x.path),
        ...(s.screenshot_path ? [s.screenshot_path] : []),
      ])
      const { error } = await supabase.from('trades').delete().eq('import_id', importId)
      if (error) throw error
      await deleteScreenshots([...new Set(paths)])
      const { error: recErr } = await supabase.from('imports').delete().eq('id', importId)
      if (recErr) throw recErr
    },
    onSuccess: () => {
      invalidateTrades(qc)
      qc.invalidateQueries({ queryKey: ['imports'] })
    },
  })
}
