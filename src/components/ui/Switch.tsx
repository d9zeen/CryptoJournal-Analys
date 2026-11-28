import type { ReactNode } from 'react'

/** Переключатель вкл / выкл (тот же вид, что «Скрыть мелочь» в «Портфеле»): настоящий checkbox с role="switch" */
export function Switch({ checked, onChange, label, className = '' }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; className?: string }) {
  return (
    <label className={`flex cursor-pointer items-center gap-2 text-sm ${className}`}>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
      <span
        aria-hidden
        className="relative h-5 w-9 shrink-0 rounded-full border border-muted/40 bg-muted/25 transition-colors peer-checked:border-primary peer-checked:bg-primary peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary after:absolute after:top-[1px] after:left-[1px] after:size-4 after:rounded-full after:bg-surface after:shadow-sm after:transition-transform peer-checked:after:translate-x-4"
      />
      {label}
    </label>
  )
}
