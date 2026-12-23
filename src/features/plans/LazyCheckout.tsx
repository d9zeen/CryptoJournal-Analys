/**
 * Окно «Купить» (CheckoutDialog с оплатой и QR-кодом) — отдельным файлом и только когда его открыли:
 * на «Настройки → Тариф» и «Подписке» оно больше не грузится сразу (аудит 04.12.2026).
 */
import { Suspense, type ComponentProps } from 'react'
import { useT } from '@/i18n'
import { lazyPart } from '@/components/lazyPart'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'

const CheckoutDialog = lazyPart(() => import('./CheckoutDialog').then((m) => ({ default: m.CheckoutDialog })), CheckoutFailed)

export function LazyCheckout(props: ComponentProps<typeof CheckoutDialog>) {
  if (!props.order) return null
  return (
    <Suspense fallback={null}>
      <CheckoutDialog {...props} />
    </Suspense>
  )
}

/** Файл окна не загрузился (сайт обновили или нет связи) — говорим окном, а не молчим после нажатия «Купить» */
function CheckoutFailed({ onClose }: { onClose: () => void }) {
  const t = useT()
  return (
    <ConfirmDialog open title={t.errors.page.title} confirm={t.common.reload} cancel={t.common.cancel} tone="primary" onConfirm={() => window.location.reload()} onClose={onClose}>
      {t.errors.partFailed}
    </ConfirmDialog>
  )
}
