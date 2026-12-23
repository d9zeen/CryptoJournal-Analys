import { supabase } from '@/lib/supabase'

/** Публичный адрес иконки монеты в нашем Storage (bucket coin-icons). Отдельным файлом: нужен и главной, а там весь «Портфель» ни к чему */
export function coinIconUrl(icon: string | null): string | null {
  return icon ? supabase.storage.from('coin-icons').getPublicUrl(icon).data.publicUrl : null
}
