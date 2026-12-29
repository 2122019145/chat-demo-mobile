import clsx from 'clsx'
import { useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  fillMissingEmbeddings,
  rebuildMemoryEmbeddings,
  testEmbedding,
  updateEmbeddingConfig,
  useMemory,
} from '../../services/memory.js'
import { isEmbeddingActive } from '../../services/memory/embedding.js'
import type { EmbeddingProvider } from '../../services/memory/types.js'
import { useSettings } from '../../services/settings.js'
import { Button } from '../base/Button.js'
import { Select } from '../base/Select.js'
import { showToast } from '../base/toastState.js'
import styles from './Settings.module.css'

const providerOptions: {
  value: EmbeddingProvider
  labelKey:
    | 'settingsEmbeddingProviderOpenAI'
    | 'settingsEmbeddingProviderOllama'
    | 'settingsEmbeddingProviderCustom'
}[] = [
  { value: 'openai-compatible', labelKey: 'settingsEmbeddingProviderOpenAI' },
  { value: 'ollama', labelKey: 'settingsEmbeddingProviderOllama' },
  { value: 'custom', labelKey: 'settingsEmbeddingProviderCustom' },
]

const embeddingErrorToast = () => showToast({ key: 'settingsMemoryActionFailed', type: 'error' })

const EmbeddingSettings = () => {
  const t = useTranslate()
  const config = useSettings((state) => state.embeddingConfig)
  const memories = useMemory((state) => state.memories)
  const progress = useMemory((state) => state.embeddingProgress)
  const [confirmSend, setConfirmSend] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testStatus, setTestStatus] = useState<string | null>(null)
  const [dimensionsDraft, setDimensionsDraft] = useState(String(config.dimensions))
  const [batchDraft, setBatchDraft] = useState(String(config.batch_size))
  const [timeoutDraft, setTimeoutDraft] = useState(String(config.timeout_ms))

  const active = isEmbeddingActive(config)
  const staleCount = memories.filter((memory) => memory.embedding_status === 'stale').length
  const providerLabels = Object.fromEntries(
    providerOptions.map((option) => [option.value, t(option.labelKey)])
  ) as Record<EmbeddingProvider, string>

  const update = (patch: Parameters<typeof updateEmbeddingConfig>[0]) => {
    void updateEmbeddingConfig(patch).catch(embeddingErrorToast)
  }

  const commitNumber = (
    input: string,
    key: 'dimensions' | 'batch_size' | 'timeout_ms',
    fallback: number,
    setDraft: (value: string) => void
  ) => {
    const value = Number(input)
    if (!Number.isFinite(value)) {
      setDraft(String(fallback))
      return
    }
    update({ [key]: value })
    setDraft(String(useSettings.getState().embeddingConfig[key]))
  }

  const queue = (mode: 'fill' | 'rebuild') => {
    if (!active) {
      showToast({ key: 'settingsEmbeddingNotReady', type: 'error' })
      return
    }
    const task = mode === 'fill' ? fillMissingEmbeddings() : rebuildMemoryEmbeddings()
    void task
      .then((count) => {
        if (count > 0) {
          showToast({ key: 'settingsEmbeddingQueued', params: { count } })
        } else {
          showToast({ key: 'settingsEmbeddingUpToDate' })
        }
      })
      .catch(embeddingErrorToast)
  }

  return (
    <div className={styles.embeddingPanel}>
      <div className={styles.embeddingHeader}>
        <div className={styles.embeddingTitleBlock}>
          <div className={styles.memoryPanelTitle}>{t('settingsEmbeddingTitle')}</div>
          <div className={styles.memoryCount}>{t('settingsEmbeddingDescription')}</div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={config.enabled}
          aria-label={t('settingsEmbeddingEnabled')}
          className={clsx(styles.switch, config.enabled && styles.switchOn)}
          onClick={() => update({ enabled: !config.enabled })}
        >
          <span className={styles.switchThumb} />
        </button>
      </div>

      <div className={styles.embeddingGrid}>
        <label className={styles.embeddingField}>
          <span>{t('settingsEmbeddingProvider')}</span>
          <Select
            value={config.provider}
            options={providerOptions.map((option) => ({
              value: option.value,
              label: providerLabels[option.value],
            }))}
            ariaLabel={t('settingsEmbeddingProvider')}
            onChange={(value) => update({ provider: value as EmbeddingProvider })}
          />
        </label>
        <label className={styles.embeddingField}>
          <span>{t('settingsEmbeddingBaseUrl')}</span>
          <input
            className={styles.embeddingInput}
            type="url"
            spellCheck={false}
            value={config.base_url}
            placeholder={t('settingsEmbeddingBaseUrlPlaceholder')}
            onChange={(event) => update({ base_url: event.target.value })}
          />
        </label>
        <label className={styles.embeddingField}>
          <span>{t('settingsEmbeddingApiKey')}</span>
          <input
            className={styles.embeddingInput}
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={config.api_key}
            placeholder={t('settingsEmbeddingApiKeyPlaceholder')}
            onChange={(event) => update({ api_key: event.target.value })}
          />
        </label>
        <label className={styles.embeddingField}>
          <span>{t('settingsEmbeddingModel')}</span>
          <input
            className={styles.embeddingInput}
            type="text"
            spellCheck={false}
            value={config.model}
            placeholder={t('settingsEmbeddingModelPlaceholder')}
            onChange={(event) => update({ model: event.target.value })}
          />
        </label>
        <label className={styles.embeddingField}>
          <span>{t('settingsEmbeddingDimensions')}</span>
          <input
            className={styles.embeddingInput}
            type="number"
            min={0}
            max={8192}
            value={dimensionsDraft}
            onChange={(event) => setDimensionsDraft(event.target.value)}
            onBlur={(event) =>
              commitNumber(event.currentTarget.value, 'dimensions', 0, setDimensionsDraft)
            }
          />
        </label>
        <label className={styles.embeddingField}>
          <span>{t('settingsEmbeddingBatchSize')}</span>
          <input
            className={styles.embeddingInput}
            type="number"
            min={1}
            max={64}
            value={batchDraft}
            onChange={(event) => setBatchDraft(event.target.value)}
            onBlur={(event) =>
              commitNumber(event.currentTarget.value, 'batch_size', 8, setBatchDraft)
            }
          />
        </label>
        <label className={styles.embeddingField}>
          <span>{t('settingsEmbeddingTimeout')}</span>
          <input
            className={styles.embeddingInput}
            type="number"
            min={1000}
            max={120000}
            step={1000}
            value={timeoutDraft}
            onChange={(event) => setTimeoutDraft(event.target.value)}
            onBlur={(event) =>
              commitNumber(event.currentTarget.value, 'timeout_ms', 15000, setTimeoutDraft)
            }
          />
        </label>
      </div>

      <div className={styles.embeddingSwitchRow}>
        <div className={styles.text}>
          <div className={styles.label}>{t('settingsEmbeddingSendContent')}</div>
          <div className={styles.memoryCount}>{t('settingsEmbeddingPrivacyNote')}</div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={config.send_memory_content}
          aria-label={t('settingsEmbeddingSendContent')}
          className={clsx(styles.switch, config.send_memory_content && styles.switchOn)}
          onClick={() => {
            if (config.send_memory_content) {
              update({ send_memory_content: false })
              setConfirmSend(false)
            } else {
              setConfirmSend(true)
            }
          }}
        >
          <span className={styles.switchThumb} />
        </button>
      </div>

      {confirmSend ? (
        <div className={styles.embeddingWarning} role="alertdialog">
          <div>
            {t('settingsEmbeddingSendWarning', {
              url: config.base_url.trim() || t('settingsEmbeddingBaseUrl'),
            })}
          </div>
          <div className={styles.memoryActions}>
            <Button
              variant="primary"
              size="s"
              onClick={() => {
                update({ send_memory_content: true })
                setConfirmSend(false)
              }}
            >
              {t('settingsEmbeddingConfirmEnable')}
            </Button>
            <Button variant="outlined" size="s" onClick={() => setConfirmSend(false)}>
              {t('cancel')}
            </Button>
          </div>
        </div>
      ) : null}

      {staleCount > 0 ? (
        <div className={styles.embeddingWarning} role="status">
          {t('settingsEmbeddingStaleWarning', { count: staleCount })}
        </div>
      ) : null}

      <div className={styles.embeddingActions}>
        <Button
          variant="outlined"
          size="s"
          disabled={testing}
          onClick={() => {
            setTesting(true)
            setTestStatus(null)
            void testEmbedding()
              .then((result) => {
                setTestStatus(t('settingsEmbeddingTestSuccess', { dim: result.dim, ms: result.ms }))
              })
              .catch((error: unknown) => {
                setTestStatus(
                  t('settingsEmbeddingTestFailed', {
                    message: error instanceof Error ? error.message : t('unknownError'),
                  })
                )
              })
              .finally(() => setTesting(false))
          }}
        >
          {t(testing ? 'settingsEmbeddingTesting' : 'settingsEmbeddingTest')}
        </Button>
        <Button
          variant="outlined"
          size="s"
          disabled={!active || progress.running}
          onClick={() => queue('fill')}
        >
          {t('settingsEmbeddingFill')}
        </Button>
        <Button
          variant="outlined"
          size="s"
          disabled={!active || progress.running}
          onClick={() => queue('rebuild')}
        >
          {t('settingsEmbeddingRebuild')}
        </Button>
      </div>
      {testStatus ? (
        <div className={styles.embeddingStatus} role="status">
          {testStatus}
        </div>
      ) : null}
      {progress.total > 0 ? (
        <div className={styles.embeddingProgress} role="status">
          <span>
            {t('settingsEmbeddingProgress', {
              done: progress.done,
              total: progress.total,
              failed: progress.failed,
            })}
          </span>
          <div className={styles.embeddingProgressTrack}>
            <span
              style={{
                width: `${progress.total > 0 ? Math.min(100, (progress.done / progress.total) * 100) : 0}%`,
              }}
            />
          </div>
        </div>
      ) : null}
    </div>
  )
}

export { EmbeddingSettings }
