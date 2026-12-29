import clsx from 'clsx'
import { useState } from 'react'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import {
  applyOrganizeProposal,
  archiveMemory,
  cancelOrganizeProposal,
  clearMemories,
  exportMemoryLibrary,
  generateOrganizeProposal,
  restoreMemory,
  rollbackLatestOrganization,
  updateMemoryContent,
  updateMemoryRecallBudget,
  updateMemoryThreshold,
  useMemory,
} from '../../services/memory.js'
import type {
  MemoryRecord,
  MemoryStatus,
  OrganizeChange,
  RecallSource,
} from '../../services/memory/types.js'
import { setMemoryEnabled, useSettings } from '../../services/settings.js'
import { Button } from '../base/Button.js'
import { Select } from '../base/Select.js'
import { showToast } from '../base/toastState.js'
import { EmbeddingSettings } from './EmbeddingSettings.js'
import styles from './Settings.module.css'

const STATUS_ORDER: Record<MemoryStatus, number> = { active: 0, archived: 1, superseded: 2 }

const DEGRADE_KEYS: Record<string, TranslationKey> = {
  embedding_disabled: 'settingsMemoryDegrade_embedding_disabled',
  embedding_not_configured: 'settingsMemoryDegrade_embedding_not_configured',
  send_memory_content_off: 'settingsMemoryDegrade_send_memory_content_off',
  no_vectors: 'settingsMemoryDegrade_no_vectors',
  vectors_stale: 'settingsMemoryDegrade_vectors_stale',
  vectors_failed: 'settingsMemoryDegrade_vectors_failed',
  embedding_timeout: 'settingsMemoryDegrade_embedding_timeout',
  embedding_request_failed: 'settingsMemoryDegrade_embedding_request_failed',
  dimension_mismatch: 'settingsMemoryDegrade_dimension_mismatch',
  empty_query: 'settingsMemoryDegrade_empty_query',
}

const formatTime = (timestamp: number) => new Date(timestamp).toLocaleString()

const errorToast = () => showToast({ key: 'settingsMemoryActionFailed', type: 'error' })

const MemoryRow = ({ memory }: { memory: MemoryRecord }) => {
  const t = useTranslate()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(memory.content)
  const statusKey =
    memory.status === 'active'
      ? 'settingsMemoryActive'
      : memory.status === 'archived'
        ? 'settingsMemoryArchived'
        : 'settingsMemorySuperseded'
  const vectorStatusKey = `settingsMemoryVector_${memory.embedding_status}` as const
  const save = async () => {
    if (!draft.trim()) {
      return
    }
    try {
      await updateMemoryContent(memory.id, draft)
      setEditing(false)
    } catch {
      errorToast()
    }
  }
  return (
    <div className={styles.memoryItem}>
      <div className={styles.memoryMeta}>
        <span className={styles.memoryBadge}>
          {t(`settingsMemoryType_${memory.type}` as const)}
        </span>
        <span className={styles.memoryBadge}>score {memory.score}</span>
        <span className={styles.memoryBadge}>{t(statusKey)}</span>
        <span
          className={clsx(
            styles.memoryBadge,
            styles.memoryVectorBadge,
            memory.embedding_status === 'stale' && styles.memoryVectorStale,
            memory.embedding_status === 'failed' && styles.memoryVectorFailed
          )}
          title={t('settingsMemoryVectorLabel')}
        >
          {t('settingsMemoryVectorLabel')}: {t(vectorStatusKey)}
          {memory.embedding_model ? ` · ${memory.embedding_model}` : ''}
          {memory.embedding_dim ? ` · ${memory.embedding_dim}d` : ''}
          {memory.embedding_updated_at ? ` · ${formatTime(memory.embedding_updated_at)}` : ''}
        </span>
        <span className={styles.memorySource} title={memory.source_turn_id}>
          {t('settingsMemorySource')}: {memory.source_turn_id}
        </span>
      </div>
      {editing ? (
        <div className={styles.memoryEdit}>
          <textarea
            className={styles.memoryTextarea}
            rows={2}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          <div className={styles.memoryActions}>
            <Button variant="primary" size="s" onClick={() => void save()}>
              {t('settingsMemorySave')}
            </Button>
            <Button
              variant="outlined"
              size="s"
              onClick={() => {
                setDraft(memory.content)
                setEditing(false)
              }}
            >
              {t('cancel')}
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className={styles.memoryContent}>{memory.content}</div>
          <div className={styles.memoryActions}>
            {memory.status !== 'superseded' ? (
              <Button
                variant="outlined"
                size="s"
                onClick={() => {
                  setDraft(memory.content)
                  setEditing(true)
                }}
              >
                {t('settingsMemoryEdit')}
              </Button>
            ) : null}
            {memory.status === 'active' ? (
              <Button
                variant="dangerOutlined"
                size="s"
                onClick={() => void archiveMemory(memory.id).catch(errorToast)}
              >
                {t('settingsMemoryArchive')}
              </Button>
            ) : null}
            {memory.status === 'archived' ? (
              <Button
                variant="outlined"
                size="s"
                onClick={() => void restoreMemory(memory.id).catch(errorToast)}
              >
                {t('settingsMemoryRestore')}
              </Button>
            ) : null}
          </div>
        </>
      )}
    </div>
  )
}

const ChangeRow = ({ change }: { change: OrganizeChange }) => {
  const t = useTranslate()
  const actionKey =
    change.action === 'merge'
      ? 'settingsMemoryChangeMerge'
      : change.action === 'demote'
        ? 'settingsMemoryChangeDemote'
        : 'settingsMemoryChangeArchive'
  return (
    <div className={styles.memoryItem}>
      <div className={styles.memoryMeta}>
        <span className={clsx(styles.memoryBadge, styles.memoryChangeBadge)}>{t(actionKey)}</span>
        <span className={styles.memorySource}>{change.reason}</span>
      </div>
      <div className={styles.memoryDiff}>
        <span>- {change.before}</span>
        <span>+ {change.after}</span>
      </div>
      {change.merged_ids?.length ? (
        <div className={styles.memorySource}>{change.merged_ids.join(', ')}</div>
      ) : null}
    </div>
  )
}

const hitLabelKey = (source?: RecallSource): TranslationKey =>
  source === 'vector'
    ? 'settingsMemoryHitVector'
    : source === 'both'
      ? 'settingsMemoryHitBoth'
      : 'settingsMemoryHitKeyword'

const RecallLogs = () => {
  const t = useTranslate()
  const recallLogs = useMemory((state) => state.recallLogs)
  return (
    <details className={styles.memoryDetails}>
      <summary>{t('settingsMemoryRecallLogs')}</summary>
      {recallLogs.length === 0 ? (
        <div className={styles.memoryCount}>{t('settingsMemoryRecallEmpty')}</div>
      ) : (
        <div className={styles.recallList}>
          {recallLogs.slice(0, 5).map((log) => {
            const degradeKey = log.degradation_reason
              ? DEGRADE_KEYS[log.degradation_reason]
              : undefined
            return (
              <div key={log.id} className={styles.recallRow}>
                <div>
                  {formatTime(log.created_at)} ·{' '}
                  {t('settingsMemoryRecallLine', {
                    tokens: log.tokens,
                    budget: log.budget,
                    count: log.entries.length,
                  })}
                </div>
                <div className={styles.memorySource}>
                  {log.entries
                    .map(
                      (entry) =>
                        `[${entry.type} | ${entry.source_turn_id} | ${t(hitLabelKey(entry.source))}]`
                    )
                    .join(' ')}
                </div>
                {log.degradation_reason ? (
                  <div className={styles.memorySource}>
                    {t('settingsMemoryRecallDegraded', {
                      reason: degradeKey ? t(degradeKey) : log.degradation_reason,
                    })}
                  </div>
                ) : null}
              </div>
            )
          })}
        </div>
      )}
    </details>
  )
}

const MemoryLibrary = () => {
  const t = useTranslate()
  const ready = useMemory((state) => state.ready)
  const memories = useMemory((state) => state.memories)
  const backups = useMemory((state) => state.backups)
  const proposal = useMemory((state) => state.proposal)
  const busy = useMemory((state) => state.busy)
  const threshold = useSettings((state) => state.memoryThreshold)
  const recallBudget = useSettings((state) => state.memoryRecallBudget)
  const [budgetDraft, setBudgetDraft] = useState(String(recallBudget))

  const ordered = [...memories].sort(
    (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || b.updated_at - a.updated_at
  )
  const thresholdOptions = ['50', '80', '90', '95'].map((value) => ({
    value,
    label: value,
  }))

  const commitBudget = (input: string) => {
    const value = Number(input)
    if (!Number.isFinite(value)) {
      setBudgetDraft(String(recallBudget))
      return
    }
    updateMemoryRecallBudget(value)
    setBudgetDraft(String(useSettings.getState().memoryRecallBudget))
  }

  return (
    <div className={styles.memoryLibrary}>
      <div className={styles.memoryConfigRow}>
        <label className={styles.memoryConfig}>
          <span>{t('settingsMemoryThreshold')}</span>
          <Select
            value={String(threshold)}
            options={thresholdOptions}
            placeholder={String(threshold)}
            ariaLabel={t('settingsMemoryThreshold')}
            onChange={(value) => {
              void updateMemoryThreshold(Number(value)).catch(errorToast)
            }}
          />
        </label>
        <label className={styles.memoryConfig}>
          <span>{t('settingsMemoryRecallBudget')}</span>
          <input
            className={styles.memoryNumber}
            type="number"
            min={100}
            max={8000}
            step={100}
            value={budgetDraft}
            onChange={(event) => setBudgetDraft(event.target.value)}
            onBlur={(event) => commitBudget(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                commitBudget(event.currentTarget.value)
              }
            }}
          />
        </label>
      </div>

      <EmbeddingSettings />

      {proposal ? (
        <div className={styles.memoryPanel}>
          <div className={styles.memoryPanelTitle}>{t('settingsMemoryProposalTitle')}</div>
          {proposal.changes.length === 0 ? (
            <div className={styles.memoryCount}>{t('settingsMemoryOrganizeEmpty')}</div>
          ) : (
            proposal.changes.map((change) => <ChangeRow key={change.id} change={change} />)
          )}
          <div className={styles.memoryActions}>
            <Button
              variant="primary"
              size="s"
              disabled={busy || proposal.changes.length === 0}
              onClick={() => {
                void applyOrganizeProposal()
                  .then((backup) => {
                    if (backup) {
                      showToast({ key: 'settingsMemoryOrganized' })
                    }
                  })
                  .catch(errorToast)
              }}
            >
              {t('settingsMemoryConfirmOrganize')}
            </Button>
            <Button variant="outlined" size="s" disabled={busy} onClick={cancelOrganizeProposal}>
              {t('settingsMemoryCancelOrganize')}
            </Button>
          </div>
        </div>
      ) : null}

      {backups.length > 0 ? (
        <div className={styles.memoryBackupRow}>
          <span className={styles.memoryCount}>
            {t('settingsMemoryLastBackup', { id: backups[0].backup_id })}
          </span>
          <Button
            variant="outlined"
            size="s"
            disabled={busy}
            onClick={() => {
              void rollbackLatestOrganization()
                .then((backup) => {
                  if (backup) {
                    showToast({ key: 'settingsMemoryRolledBack' })
                  }
                })
                .catch(errorToast)
            }}
          >
            {t('settingsMemoryRollback')}
          </Button>
        </div>
      ) : null}

      <div className={styles.memoryPanel}>
        <div className={styles.memoryPanelTitle}>{t('settingsMemoryLibrary')}</div>
        {!ready ? (
          <div className={styles.memoryCount}>{t('settingsMemoryLoading')}</div>
        ) : ordered.length === 0 ? (
          <div className={styles.memoryCount}>{t('settingsMemoryNoMemories')}</div>
        ) : (
          ordered.map((memory) => <MemoryRow key={memory.id} memory={memory} />)
        )}
      </div>
      <RecallLogs />
    </div>
  )
}

export const MemorySetting = () => {
  const t = useTranslate()
  const enabled = useSettings((state) => state.memoryEnabled)
  const memories = useMemory((state) => state.memories)
  const busy = useMemory((state) => state.busy)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const activeCount = memories.filter((memory) => memory.status === 'active').length
  const archivedCount = memories.filter((memory) => memory.status === 'archived').length

  const organize = () => {
    setLibraryOpen(true)
    void generateOrganizeProposal()
      .then((proposal) => {
        if (!proposal || proposal.changes.length === 0) {
          showToast({ key: 'settingsMemoryOrganizeEmpty' })
        }
      })
      .catch(errorToast)
  }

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
        <>
          <div className={styles.memoryFooter}>
            <span className={styles.memoryCount}>
              {memories.length > 0
                ? t('settingsMemoryStoredCount', { active: activeCount, archived: archivedCount })
                : t('settingsMemoryEmpty')}
            </span>
            <div className={styles.memoryToolbar}>
              <Button variant="outlined" size="s" onClick={() => setLibraryOpen((open) => !open)}>
                {t(libraryOpen ? 'settingsMemoryHideLibrary' : 'settingsMemoryLibrary')}
              </Button>
              <Button variant="outlined" size="s" disabled={busy} onClick={organize}>
                {t('settingsMemoryOrganize')}
              </Button>
              <Button
                variant="outlined"
                size="s"
                onClick={() => {
                  void exportMemoryLibrary()
                    .then(() => showToast({ key: 'settingsMemoryExported' }))
                    .catch(errorToast)
                }}
              >
                {t('settingsMemoryExport')}
              </Button>
              <Button
                variant="dangerOutlined"
                size="s"
                disabled={busy || activeCount === 0}
                onClick={() => {
                  void clearMemories()
                    .then(() => showToast({ key: 'settingsMemoryCleared' }))
                    .catch(errorToast)
                }}
              >
                {t('settingsMemoryClear')}
              </Button>
            </div>
          </div>
          {libraryOpen ? <MemoryLibrary /> : null}
        </>
      ) : null}
    </div>
  )
}
