/** «Настройки → Оформление»: цвета (тема, оттенок, плюс / минус), что на экране (язык, скрыть суммы, подсказка), теги во всю ширину. Тема, язык и «На экране» — в этом браузере, палитра и теги — в аккаунте */
import { setLang, useLang, useT, type Lang } from '@/i18n'
import { Segmented } from '@/components/ui/Segmented'
import { Switch } from '@/components/ui/Switch'
import { LANGS } from '@/lib/locale'
import { setTheme, useTheme, type Theme } from '@/lib/theme'
import { setAmountsHidden, useAmountsHidden } from '@/lib/privacy'
import { PaletteStrip } from '@/features/palette/PaletteStrip'
import { setPlanNudgeOff, usePlanNudgeOff } from '@/features/plans/PlanNudge'
import { ThemeVariants } from './ThemeVariants'
import { TagsBlock } from './TagsBlock'
import { Block, GRID, Line, ROWS } from './parts'

export function LookTab() {
  const t = useT()
  const a = t.settings.appearance
  const theme = useTheme()
  const lang = useLang()
  const hidden = useAmountsHidden()
  const nudgeOff = usePlanNudgeOff()
  return (
    <div className={GRID}>
      <Block name="theme" title={a.theme}>
        <Segmented<Theme>
          size="lg"
          ariaLabel={a.theme}
          value={theme}
          onChange={setTheme}
          options={[
            { value: 'light', label: a.light },
            { value: 'dark', label: a.dark },
          ]}
        />
        <ThemeVariants />
        <PaletteStrip />
      </Block>
      <Block name="screen" title={a.screenTitle}>
        <div className={ROWS}>
          <Line
            title={t.lang.label}
            action={<Segmented<Lang> ariaLabel={t.lang.label} value={lang} onChange={setLang} options={LANGS.map((l) => ({ value: l, label: t.lang.names[l] }))} />}
          />
          <Line
            data-hide-amounts
            title={a.hideTitle}
            sub={a.hideHint}
            action={<Switch checked={hidden} onChange={setAmountsHidden} label={<span className="sr-only">{a.hideTitle}</span>} />}
          />
          <Line
            data-nudge-setting
            title={a.nudgeTitle}
            sub={a.nudgeHint}
            action={<Switch checked={!nudgeOff} onChange={(v) => setPlanNudgeOff(!v)} label={<span className="sr-only">{a.nudgeTitle}</span>} />}
          />
        </div>
      </Block>
      <TagsBlock className="xl:col-span-2" />
    </div>
  )
}
