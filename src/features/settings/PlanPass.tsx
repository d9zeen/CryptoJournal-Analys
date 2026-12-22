import { useRef } from 'react'
import { LOGO_HEX, LOGO_STAR } from '@/components/Logo'
import { useT } from '@/i18n'
import { useGlare } from '@/lib/motion'

/**
 * Карта тарифа (владелец 22.12.2026, вариант C): название, срок и линии звезды из логотипа, уходящие за край.
 * В светлой теме — белая, в тёмной — тёмная (токены --color-pass*); Basic — простая, без фиолетового.
 * Под мышкой наклоняется, по ней проходит блик (useGlare).
 */
export function PlanPass({ name, sub, paid }: { name: string; sub: string | null; paid: boolean }) {
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  useGlare(ref)
  const line = paid ? 'stroke-pass-line' : 'stroke-border'
  return (
    <div ref={ref} className="w-full max-w-80">
      <div
        data-glare
        data-plan-pass={paid ? 'paid' : 'basic'}
        className={`plan-pass relative flex aspect-[1.6] flex-col justify-between overflow-hidden rounded-2xl border p-5 ${paid ? 'border-pass-border bg-pass' : 'border-border bg-surface-2'}`}
      >
        <span aria-hidden className="glare-shine" />
        <svg viewBox="0 0 64 64" aria-hidden fill="none" strokeWidth={0.45} className="absolute -top-33 -right-32 size-80">
          <path d={LOGO_HEX} className={line} strokeOpacity={paid ? 0.55 : 1} />
          <path d={LOGO_STAR} className={line} />
        </svg>
        <span className="relative text-sm font-semibold">{t.app.name}</span>
        <span className="relative">
          <span data-plan-name className="block font-display text-4xl font-semibold">
            {name}
          </span>
          {sub && <span className="mt-1 block text-sm text-muted">{sub}</span>}
        </span>
      </div>
    </div>
  )
}
