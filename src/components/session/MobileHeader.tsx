import {
  IconMenuOutline20,
  IconMuteOutline20,
  IconNewChatOutline20,
  IconPhoneOutline20,
} from '../base/icons.js'
import { useTranslate } from '../../i18n/index.js'
import { newChat } from '../../services/chat/store.js'
import { useSettings } from '../../services/settings.js'
import { stopReadAloud } from '../../services/speech/readAloud.js'
import { IconButton } from '../base/IconButton.js'
import { showToast } from '../base/toastState.js'
import { openSettings } from '../settings/settingsDialogState.js'
import { openMobileSider } from '../sider/mobileSiderState.js'
import { openVoiceCall } from '../voiceCall/voiceCallState.js'
import styles from './MobileHeader.module.css'

/** 移动端顶栏：左侧菜单打开侧边栏，右侧语音通话、朗读与开启新对话 */
export const MobileHeader = ({ title }: { title?: string }) => {
  const t = useTranslate()
  return (
    <div className={styles.header}>
      <IconButton
        size="xl"
        tone="primary"
        icon={<IconMenuOutline20 />}
        aria-label={t('expandSiderbarButton')}
        onClick={openMobileSider}
      />
      {title === undefined ? null : <div className={styles.title}>{title}</div>}
      <div className={styles.actions}>
        <IconButton
          size="xl"
          tone="primary"
          icon={<IconPhoneOutline20 />}
          aria-label={t('voiceCall')}
          onClick={() => {
            if (!useSettings.getState().apiKey) {
              openSettings('model')
              showToast(t('voiceCallNeedsApiKey'))
              return
            }
            openVoiceCall()
          }}
        />
        <IconButton
          size="xl"
          tone="primary"
          icon={<IconMuteOutline20 />}
          aria-label={t('ttsStop')}
          onClick={stopReadAloud}
        />
        <IconButton
          size="xl"
          tone="primary"
          icon={<IconNewChatOutline20 />}
          aria-label={t('newChat')}
          onClick={newChat}
        />
      </div>
    </div>
  )
}
