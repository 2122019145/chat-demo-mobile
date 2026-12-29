import clsx from 'clsx'
import type { ReactNode } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  setCustomEndpointsEnabled,
  updateCustomEndpoint,
  useSettings,
} from '../../services/settings.js'
import styles from './Settings.module.css'

const EndpointField = ({
  label,
  value,
  placeholder,
  type = 'text',
  onChange,
}: {
  label: string
  value: string
  placeholder: string
  type?: 'text' | 'url' | 'password'
  onChange: (value: string) => void
}) => (
  <label className={styles.endpointField}>
    <span>{label}</span>
    <input
      type={type}
      value={value}
      placeholder={placeholder}
      spellCheck={false}
      autoComplete="off"
      onChange={(event) => onChange(event.target.value)}
    />
  </label>
)

const EndpointPanel = ({
  title,
  description,
  children,
}: {
  title: string
  description: string
  children: ReactNode
}) => (
  <div className={styles.endpointPanel}>
    <div className={styles.endpointPanelTitle}>{title}</div>
    <div className={styles.endpointPanelDescription}>{description}</div>
    <div className={styles.endpointFields}>{children}</div>
  </div>
)

/** 其它 OpenAI 兼容端点：文本 LLM、TTS、网页搜索分别配置 */
export const CustomEndpointSettings = () => {
  const t = useTranslate()
  const custom = useSettings((state) => state.customEndpoints)

  return (
    <div className={clsx(styles.cell, styles.endpointCell)}>
      <div className={styles.endpointHeader}>
        <div className={styles.text}>
          <div className={styles.label}>{t('openaiEndpointLabel')}</div>
          <div className={styles.description}>{t('openaiEndpointDescription')}</div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={custom.enabled}
          aria-label={t('openaiEndpointLabel')}
          className={clsx(styles.switch, custom.enabled && styles.switchOn)}
          onClick={() => setCustomEndpointsEnabled(!custom.enabled)}
        >
          <span className={styles.switchThumb} />
        </button>
      </div>
      {custom.enabled ? (
        <div className={styles.endpointPanels}>
          <EndpointPanel title={t('openaiLlmTitle')} description={t('openaiLlmDescription')}>
            <EndpointField
              label={t('endpointBaseUrl')}
              type="url"
              value={custom.llm.baseUrl}
              placeholder="https://api.openai.com/v1"
              onChange={(value) => updateCustomEndpoint('llm', { baseUrl: value })}
            />
            <EndpointField
              label={t('endpointApiKey')}
              type="password"
              value={custom.llm.apiKey}
              placeholder={t('endpointApiKeyPlaceholder')}
              onChange={(value) => updateCustomEndpoint('llm', { apiKey: value })}
            />
            <EndpointField
              label={t('endpointModel')}
              value={custom.llm.model}
              placeholder="gpt-4o-mini"
              onChange={(value) => updateCustomEndpoint('llm', { model: value })}
            />
          </EndpointPanel>
          <EndpointPanel title={t('openaiTtsTitle')} description={t('openaiTtsDescription')}>
            <EndpointField
              label={t('endpointBaseUrl')}
              type="url"
              value={custom.tts.baseUrl}
              placeholder="https://api.openai.com/v1"
              onChange={(value) => updateCustomEndpoint('tts', { baseUrl: value })}
            />
            <EndpointField
              label={t('endpointApiKey')}
              type="password"
              value={custom.tts.apiKey}
              placeholder={t('endpointApiKeyPlaceholder')}
              onChange={(value) => updateCustomEndpoint('tts', { apiKey: value })}
            />
            <EndpointField
              label={t('endpointModel')}
              value={custom.tts.model}
              placeholder="tts-1"
              onChange={(value) => updateCustomEndpoint('tts', { model: value })}
            />
            <EndpointField
              label={t('endpointVoice')}
              value={custom.tts.voice}
              placeholder="alloy"
              onChange={(value) => updateCustomEndpoint('tts', { voice: value })}
            />
          </EndpointPanel>
          <EndpointPanel title={t('openaiSearchTitle')} description={t('openaiSearchDescription')}>
            <EndpointField
              label={t('endpointBaseUrl')}
              type="url"
              value={custom.search.baseUrl}
              placeholder={t('endpointSearchPlaceholder')}
              onChange={(value) => updateCustomEndpoint('search', { baseUrl: value })}
            />
            <EndpointField
              label={t('endpointApiKeyOptional')}
              type="password"
              value={custom.search.apiKey}
              placeholder={t('endpointApiKeyPlaceholder')}
              onChange={(value) => updateCustomEndpoint('search', { apiKey: value })}
            />
          </EndpointPanel>
        </div>
      ) : null}
    </div>
  )
}
