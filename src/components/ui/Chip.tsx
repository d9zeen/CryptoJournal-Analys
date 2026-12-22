import type { ButtonHTMLAttributes } from 'react'

/** tone: loss — ошибки (красным), primary — нейтральные отметки (свои группы тегов) */
type Props = ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean; tone?: 'loss' | 'primary' }

const ON = { loss: 'border-loss/50 bg-loss/15 text-loss', primary: 'border-primary/50 bg-primary/15 text-primary-ink' }

export function Chip({ active, tone = 'loss', className = '', ...rest }: Props) {
  return (
    <button
      type="button"
      aria-pressed={active}
      {...rest}
      className={`rounded-full border px-3 py-1 text-sm transition-colors ${active ? ON[tone] : 'border-border text-muted hover:border-muted hover:text-text'} ${className}`}
    />
  )
}
