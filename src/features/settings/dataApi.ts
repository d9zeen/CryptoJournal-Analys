/** Резервная копия сделок (CSV) и удаление аккаунта. */
import { supabase } from '@/lib/supabase'
import { queryClient } from '@/lib/queryClient'
import { exportFilename, tradesToCsv } from '@/lib/export/tradesCsv'
import { notesFilename, notesToCsv } from '@/lib/export/notesCsv'
import { fetchAllNotes } from '@/features/calendar/notesApi'
import type { ListItem, TradeWithTags } from '@/types/db'
import { fetchTradesPaged } from '@/features/trades/api'
import { fetchAllSpotFills, fetchCosts, fetchHoldings } from '@/features/portfolio/api'
import { costBasis, heldAmounts, portfolioRows, type Coin } from '@/lib/calc/portfolio'
import { portfolioFilename, portfolioToCsv, type ConnLike } from '@/lib/export/portfolioCsv'
import { isTradeHidden } from '@/features/trades/pendingDelete'

const PAGE = 1000

/** Все сделки пользователя — постранично, без лимита на количество. Только что удалённые (их ещё можно вернуть) — не в счёт */
export async function fetchAllTrades(): Promise<TradeWithTags[]> {
  return (await fetchTradesPaged({ from: null, to: null }, true)).filter((t) => !isTradeHidden(t.id))
}

async function fetchNames(kind: 'setups' | 'emotions' | 'mistake_tags'): Promise<Map<string, string>> {
  const { data, error } = await supabase.from(kind).select('id, name')
  if (error) throw error
  return new Map((data as Pick<ListItem, 'id' | 'name'>[]).map((x) => [x.id, x.name]))
}

/** Теги своих групп (0041) для выгрузки: id → «Группа: тег»; таблиц нет — пусто */
async function fetchGroupTags(): Promise<Map<string, string>> {
  const [g, tg] = await Promise.all([supabase.from('tag_groups').select('id, name'), supabase.from('group_tags').select('id, group_id, name')])
  if (g.error || tg.error) return new Map()
  const groups = new Map((g.data as { id: string; name: string }[]).map((x) => [x.id, x.name]))
  return new Map((tg.data as { id: string; group_id: string; name: string }[]).map((x) => [x.id, `${groups.get(x.group_id) ?? ''}: ${x.name}`]))
}

/** Скачать все сделки одним CSV-файлом. Возвращает число выгруженных сделок. */
export async function downloadTradesCsv(): Promise<number> {
  const [trades, setups, emotions, tags, groupTags] = await Promise.all([fetchAllTrades(), fetchNames('setups'), fetchNames('emotions'), fetchNames('mistake_tags'), fetchGroupTags()])
  const csv = tradesToCsv(trades, { setups, emotions, tags, groupTags })
  saveFile(csv, exportFilename())
  return trades.length
}

/** Скачать заметки дня (календарь) отдельным CSV-файлом. Возвращает число заметок. */
export async function downloadNotesCsv(): Promise<number> {
  const notes = await fetchAllNotes()
  saveFile(notesToCsv(notes), notesFilename())
  return notes.length
}

/**
 * Скачать портфель одним CSV-файлом — те же строки, что в таблице «Портфеля» (и мелочь, которую страница прячет).
 * Монеты из справочника — только нужные символы (вся таблица coins — тысячи строк). Возвращает число монет.
 */
export async function downloadPortfolioCsv(): Promise<number> {
  const [holdings, costs, fills, conns] = await Promise.all([
    fetchHoldings(),
    fetchCosts(),
    fetchAllSpotFills(),
    supabase.from('exchange_connections').select('id, exchange, label').then(({ data, error }) => {
      if (error) throw error
      return (data ?? []) as ConnLike[]
    }),
  ])
  const symbols = [...new Set(holdings.map((h) => h.symbol))]
  const coins: Coin[] = []
  for (let i = 0; i < symbols.length; i += 200) {
    const { data, error } = await supabase
      .from('coins')
      .select('id, symbol, name, rank, price, change_24h, change_7d, spark, icon, color')
      .in('symbol', symbols.slice(i, i + 200))
    if (error) throw error
    coins.push(...((data ?? []) as Coin[]))
  }
  const rows = portfolioRows(holdings, coins, costs, null, costBasis(fills, heldAmounts(holdings)))
  saveFile(portfolioToCsv(rows, conns), portfolioFilename())
  return rows.length
}

function saveFile(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const BUCKET = 'screenshots'

/** Все файлы в папке хранилища, включая вложенные ({user_id}/ и {user_id}/{trade_id}/). */
async function listFilesDeep(folder: string): Promise<string[]> {
  const paths: string[] = []
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await supabase.storage.from(BUCKET).list(folder, { limit: PAGE, offset })
    if (error) throw error
    for (const f of data) {
      // у папок id = null
      if (f.id === null) paths.push(...(await listFilesDeep(`${folder}/${f.name}`)))
      else paths.push(`${folder}/${f.name}`)
    }
    if (data.length < PAGE) return paths
  }
}

/** Удалить все файлы пользователя (скриншоты) из хранилища — через Storage API, SQL их удалить не может */
async function removeAllFiles(userId: string): Promise<void> {
  const paths = await listFilesDeep(userId)
  for (let i = 0; i < paths.length; i += 100) {
    const { error } = await supabase.storage.from(BUCKET).remove(paths.slice(i, i + 100))
    if (error) throw error
  }
}

/**
 * «Начать с нуля»: удалить все сделки и их скриншоты; аккаунт, настройки, теги, заметки дня и подключения бирж остаются.
 * Сначала сделки: если файлы удалить не вышло, повторное нажатие их доберёт.
 */
export async function deleteAllTrades(userId: string): Promise<void> {
  const { error } = await supabase.from('trades').delete().eq('user_id', userId)
  if (error) throw error
  await removeAllFiles(userId)
}

/**
 * Удалить аккаунт навсегда: сначала скриншоты (через Storage API — SQL их удалить не может),
 * затем пользователя (функция delete_my_account, всё остальное удаляется каскадом в базе).
 */
export async function deleteMyAccount(userId: string): Promise<void> {
  await removeAllFiles(userId)
  const { error } = await supabase.rpc('delete_my_account')
  if (error) throw error
  // Пользователя на сервере больше нет — выходим только локально и чистим кэш
  await supabase.auth.signOut({ scope: 'local' })
  queryClient.clear()
}
