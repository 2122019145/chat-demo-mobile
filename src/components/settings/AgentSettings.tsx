import clsx from 'clsx'
import { useTranslate } from '../../i18n/index.js'
import { clearMemories, useMemory } from '../../services/memory.js'
import { setMemoryEnabled, setSystemPrompt, useSettings } from '../../services/settings.js'
import { Button } from '../base/Button.js'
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

const MemorySetting = () => {
  const t = useTranslate()
  const enabled = useSettings((state) => state.memoryEnabled)
  const memories = useMemory((state) => state.memories)
  return (
    <div className={clsx(styles.cell, styles.memoryCell)}>
      <div className={styles.memoryHeader}>
        <div className={styles.text}>
          <div className={styles.label}>{t('settingsMemory')}</div>
          <div className={styles.description}>{t('settingsMemoryDescription')}</div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label={t('settingsMemory')}
          className={clsx(styles.switch, enabled && styles.switchOn)}
          onClick={() => setMemoryEnabled(!enabled)}
        >
          <span className={styles.switchThumb} />
        </button>
      </div>
      {enabled ? (
        <div className={styles.memoryFooter}>
          <span className={styles.memoryCount}>
            {memories.length > 0
              ? t('settingsMemoryCount', { count: memories.length })
              : t('settingsMemoryEmpty')}
          </span>
          <Button
            variant="outlined"
            size="s"
            disabled={memories.length === 0}
            onClick={clearMemories}
          >
            {t('settingsMemoryClear')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}

export const AgentSettings = () => (
  <>
    <SystemPromptSetting />
    <MemorySetting />
  </>
)
