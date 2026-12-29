import clsx from 'clsx'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import type { ChatModel } from '../../services/api/types.js'
import {
  setDeepseekModel,
  setVisionWithFlash,
  useSettings,
} from '../../services/settings.js'
import styles from './Settings.module.css'

const PRICING_URL = 'https://api-docs.deepseek.com/zh-cn/quick_start/pricing/'

const options: { value: ChatModel; label: TranslationKey }[] = [
  { value: 'deepseek-flash', label: 'settingsModelFlashDescription' },
  { value: 'deepseek-v4-pro', label: 'settingsModelProDescription' },
]

/** DeepSeek 官方 API Key 下的模型选择滑块 */
export const DeepSeekModelSetting = () => {
  const t = useTranslate()
  const model = useSettings((state) => state.deepseekModel)
  const visionWithFlash = useSettings((state) => state.visionWithFlash)
  return (
    <div className={clsx(styles.cell, styles.modelCell)}>
      <div className={styles.modelHeading}>
        <div className={styles.label}>{t('settingsDeepSeekModel')}</div>
        <a className={styles.pricingLink} href={PRICING_URL} target="_blank" rel="noreferrer">
          {t('settingsPricingLink')}
        </a>
      </div>
      <div className={styles.description}>{t('settingsDeepSeekModelDescription')}</div>
      <div
        className={styles.modelSlider}
        role="radiogroup"
        aria-label={t('settingsDeepSeekModel')}
      >
        <span
          className={clsx(
            styles.modelSliderThumb,
            model === 'deepseek-v4-pro' && styles.modelSliderThumbRight
          )}
          aria-hidden="true"
        />
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={model === option.value}
            className={clsx(
              styles.modelSliderOption,
              model === option.value && styles.modelSliderOptionActive
            )}
            onClick={() => setDeepseekModel(option.value)}
          >
            <span className={styles.modelSliderName}>{option.value}</span>
            <span className={styles.modelSliderDesc}>{t(option.label)}</span>
          </button>
        ))}
      </div>
      {model === 'deepseek-v4-pro' ? (
        <div className={styles.visionOption}>
          <div className={styles.visionHeader}>
            <div className={styles.label}>{t('settingsVisionWithFlash')}</div>
            <button
              type="button"
              role="switch"
              aria-checked={visionWithFlash}
              aria-label={t('settingsVisionWithFlash')}
              className={clsx(styles.switch, visionWithFlash && styles.switchOn)}
              onClick={() => setVisionWithFlash(!visionWithFlash)}
            >
              <span className={styles.switchThumb} />
            </button>
          </div>
          <div className={styles.description}>{t('settingsVisionWithFlashDescription')}</div>
        </div>
      ) : null}
    </div>
  )
}
