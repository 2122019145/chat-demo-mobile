import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import { IconDeepSeekLogo } from '../base/icons.js'
import { ChatInput } from '../chatInput/ChatInput.js'
import { MobileHeader } from './MobileHeader.js'
import styles from './Welcome.module.css'

/** 新对话：移动端 Logo 与问候语居中、输入框吸底；桌面端问候语与输入框居中 */
export const Welcome = () => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  return (
    <div className={styles.container}>
      {isMobile ? <MobileHeader /> : null}
      <div className={styles.welcome}>
        {isMobile ? (
          <div className={styles.logo}>
            <IconDeepSeekLogo />
          </div>
        ) : null}
        <div className={styles.greeting}>
          {t(isMobile ? 'welcomeMessageMobile' : 'welcomeMessageChat250808')}
        </div>
        <ChatInput sessionId={null} />
        {isMobile ? <div className={styles.caveat}>{t('contentCaveat')}</div> : null}
      </div>
    </div>
  )
}
