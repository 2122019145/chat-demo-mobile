import clsx from 'clsx'
import { useTranslate } from '../../i18n/index.js'
import { setSystemPrompt, useSettings } from '../../services/settings.js'
import { MemorySetting } from './MemoryLibrary.js'
import styles from './Settings.module.css'

const SystemPromptSetting = () => {
  const t = useTranslate()
  const systemPrompt = useSettings((state) => state.systemPrompt)
  return (
    <div className={clsx(styles.cell, styles.promptCell)}>
      <div className={styles.label}>{t('settingsSystemPrompt')}</div>
      <div className={styles.description}>{t('settingsSystemPromptDescription')}</div>
      <textarea
        className={styles.promptInput}
        rows={4}
        value={systemPrompt}
        placeholder={t('settingsSystemPromptPlaceholder')}
        spellCheck={false}
        onChange={(event) => setSystemPrompt(event.target.value)}
      />
    </div>
  )
}

export const AgentSettings = () => (
  <>
    <SystemPromptSetting />
    <MemorySetting />
  </>
)
