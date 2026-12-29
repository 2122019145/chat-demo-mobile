import { create } from 'zustand'
import { isChatConfigured } from '../../services/settings.js'

/** 设置弹窗的分组：通用设置 / 定制你的agent / 模型选择与api接入 / 数据管理 */
export type SettingsSection = 'general' | 'agent' | 'model' | 'data'

/** 设置弹窗：侧边栏底部、没有 API Key 时的操作与 401 提示都可以打开；section 为打开时选中的分组 */
export const useSettingsDialog = create(() => ({
  open: false,
  section: 'general' as SettingsSection,
}))

export const openSettings = (section: SettingsSection) =>
  useSettingsDialog.setState({ open: true, section })

export const closeSettings = () => useSettingsDialog.setState({ open: false })

/** 没有可用的 API Key 或第三方文本 LLM 端点时打开设置并选中「模型选择与api接入」 */
export const ensureApiKey = () => {
  if (isChatConfigured()) {
    return true
  }
  openSettings('model')
  return false
}
