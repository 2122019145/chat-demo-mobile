import clsx from 'clsx'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { fetchUserBalance, type BalanceInfo } from '../../services/api/balance.js'
import { loadDeepSeekUsage, type UsageTotals } from '../../services/deepseekUsage.js'
import { useSettings } from '../../services/settings.js'
import { IconButton } from '../base/IconButton.js'
import { IconRefreshOutline16 } from '../base/icons.js'
import styles from './Settings.module.css'

type LoadedUsage = { balance: BalanceInfo; usage: UsageTotals }

const formatCurrency = (value: number, currency: string, locale: string) => {
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value)
  } catch {
    return `${currency} ${value.toFixed(2)}`
  }
}

/** 使用 DeepSeek 官方 API Key 时展示已用费用与账户余额 */
export const DeepSeekUsage = ({ apiKey }: { apiKey: string }) => {
  const t = useTranslate()
  const locale = useSettings((state) => state.locale)
  const [state, setState] = useState<{
    loading: boolean
    data: LoadedUsage | null
    error: boolean
  }>({ loading: true, data: null, error: false })
  const requestRef = useRef(0)

  const load = useCallback(() => {
    const token = ++requestRef.current
    setState((current) => ({ ...current, loading: true, error: false }))
    void Promise.all([fetchUserBalance(apiKey), loadDeepSeekUsage()])
      .then(([balanceResult, usage]) => {
        if (token !== requestRef.current) {
          return
        }
        const balance = balanceResult.infos[0]
        if (!balance) {
          setState({ loading: false, data: null, error: true })
          return
        }
        setState({ loading: false, data: { balance, usage }, error: false })
      })
      .catch(() => {
        if (token !== requestRef.current) {
          return
        }
        setState({ loading: false, data: null, error: true })
      })
  }, [apiKey])

  useEffect(() => {
    load()
    return () => {
      requestRef.current += 1
    }
  }, [load])

  const data = state.data
  const currency = data?.balance.currency ?? ''
  const used = data ? (currency === 'USD' ? data.usage.costUsd : data.usage.costCny) : 0

  return (
    <div className={styles.usage}>
      {state.loading ? (
        <span className={styles.usageStatus}>{t('apiKeyUsageLoading')}</span>
      ) : state.error || !data ? (
        <span className={clsx(styles.usageStatus, styles.usageError)}>
          {t('apiKeyUsageUnavailable')}
        </span>
      ) : (
        <>
          <div className={styles.usageItem} title={t('apiKeyUsageUsedTip')}>
            <span className={styles.usageLabel}>{t('apiKeyUsageUsed')}</span>
            <span className={styles.usageValue}>{formatCurrency(used, currency, locale)}</span>
          </div>
          <span className={styles.usageDivider} />
          <div className={styles.usageItem}>
            <span className={styles.usageLabel}>{t('apiKeyUsageBalance')}</span>
            <span className={styles.usageValue}>
              {formatCurrency(data.balance.total, currency, locale)}
            </span>
          </div>
        </>
      )}
      <IconButton
        size="xs"
        icon={<IconRefreshOutline16 />}
        tooltip={t('apiKeyUsageRefresh')}
        disabled={state.loading}
        onClick={load}
      />
    </div>
  )
}
