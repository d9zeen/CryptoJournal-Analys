/**
 * Поле поиска с задержкой: текст живёт в самом поле, наружу (в адрес ?q=, в фильтры) уходит через delay мс после последней буквы.
 * Аудит 04.12.2026: поле было привязано к адресу, и при быстром наборе каждая буква строила адрес из устаревшего значения — буквы терялись
 * («superlongmeme» → «superlngmeme»). Внешняя смена значения (сброс фильтров, «назад» в браузере) подхватывается.
 */
import { useEffect, useRef, useState, type InputHTMLAttributes } from 'react'

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> & {
  value: string
  onChange: (value: string) => void
  delay?: number
}

export function SearchField({ value, onChange, delay = 250, ...rest }: Props) {
  const [text, setText] = useState(value)
  // последнее значение, которое мы сами отдали наружу: его возврат через props — не «внешняя смена»
  const sent = useRef(value)
  const timer = useRef<number | undefined>(undefined)
  const latest = useRef(onChange)
  latest.current = onChange

  useEffect(() => {
    if (value !== sent.current) {
      sent.current = value
      window.clearTimeout(timer.current)
      setText(value)
    }
  }, [value])
  useEffect(() => () => window.clearTimeout(timer.current), [])

  return (
    <input
      {...rest}
      type="search"
      value={text}
      onChange={(e) => {
        const v = e.target.value
        setText(v)
        window.clearTimeout(timer.current)
        timer.current = window.setTimeout(() => {
          sent.current = v
          latest.current(v)
        }, delay)
      }}
    />
  )
}
