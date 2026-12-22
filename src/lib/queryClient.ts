import { QueryClient } from '@tanstack/react-query'

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: false },
  },
})

/** Сделки поменялись: обновить и списки, и открытую / запомненную сделку — иначе её форма покажет старое */
export function invalidateTrades(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: ['trades'] })
  void qc.invalidateQueries({ queryKey: ['trade'] })
}
