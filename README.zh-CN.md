# chat-demo-mobile

[English](README.md) | 简体中文

基于 DeepSeek API 的移动端聊天示例，同时提供静态网页版和 Android APK。无需应用后端，浏览器（或 Android WebView）直接请求所配置的 API 服务。

## 功能亮点

- **移动端优先的界面**：响应式布局、300px 抽屉式侧边栏、搜索对话内容、时间分组（今天 / 昨天 / 7 天内 / 按月）、设置页两列导航，录音时输入框首行显示实时音频频谱。
- **模型选择与 API 接入**：在 `deepseek-flash` 与 `deepseek-v4-pro` 之间切换，查看 DeepSeek 官方 Key 的已用额度与余额，直达官方定价页。选择 `deepseek-v4-pro` 时可开启「使用 v4.1flash 进行识图」，先由 `deepseek-flash` 描述图片再发给主模型；未开启时会拦截图片输入并给出提示。
- **语音通话**：顶栏电话入口进入全屏通话，VAD 分段实时转写（官方 ASR）→ 按 `deepseek-flash` / `deepseek-v4-pro` 或自定义模型流式回复 → TTS 朗读；支持通话中切换模型、静音、打断与连续对话。未填写官方 API Key 时会提示前往设置。
- **定制你的 agent**：配置系统提示词；开启跨会话记忆后，模型回复中的评估块会被自动过滤并解析为约束、偏好、事实与任务状态等记忆，按入库阈值与召回预算在后续请求中按需注入，并自动生成会话摘要。支持敏感信息脱敏、记忆库编辑/归档/恢复、一键整理（执行前自动备份，可回滚）、JSON 导出与最近召回日志。
- **语义增强（Embedding）**：可接入 OpenAI 兼容、Ollama 或自定义 Embedding 服务，记忆向量与关键词混合召回，查看向量状态并重建索引；未配置、过期或请求失败时自动降级为关键词召回。开启「发送记忆内容」前会明确提示记忆文本将发送到所配置的服务。
- **高级选项（自定义 OpenAI 兼容端点）**：文本 LLM、TTS、网页搜索三组服务可独立配置。TTS 请求携带 `response_format: "pcm"`，期望返回 24 kHz 单声道 16-bit PCM 音频。
- **聊天能力**：流式回复、深度思考、智能搜索、链接阅读与来源引用、停止与继续生成、编辑提问和切换消息分支。
- **附件与语音**：上传、粘贴或拖拽附件；语音输入与回复朗读。
- **内容渲染**：Markdown、代码高亮、KaTeX 公式、Mermaid 图表。
- **多语言与主题**：简体中文 / 英文、浅色 / 深色 / 跟随系统主题、位置设置、ZIP 格式历史导入导出。

## 运行网页版

需要 Node.js 22.12+ 与 pnpm。

```sh
git clone https://github.com/2122019145/chat-demo-mobile.git
cd chat-demo-mobile
pnpm install
pnpm dev
```

打开 http://localhost:8090 。默认连接 DeepSeek 官方 API；如需使用自己的 Key，可在「设置 → 模型选择与api接入」中填写，仅保存在本机。

构建静态产物：

```sh
pnpm build
```

产物位于 `dist/`，可部署到任意静态服务器，也可直接打开 `dist/index.html`（直接打开时，浏览器与 API 服务需允许 `file://` 页面的存储与跨域请求）。

## 打包 Android APK

`android/` 是一个轻量 WebView 壳，把 `dist/` 复制到 `assets/www/` 并加载 `file:///android_asset/www/index.html`。包名 `com.deepseek.chatdemo`，`minSdkVersion 24`、`targetSdkVersion 34`，声明 `INTERNET` 和 `RECORD_AUDIO` 权限。

需要 JDK（`javac`、`keytool`、`java`）、Python 3、带 `android-34` 平台与 `34.0.0` / `36.0.0` build-tools 的 Android SDK；安装到设备还需要 `adb`。

```sh
pnpm build
node android/build.mjs                 # 产出 android/build/ChatDemo-debug.apk
node android/build.mjs --install       # 额外通过 adb 安装
node android/build.mjs --launch        # 安装并启动 MainActivity
```

打包脚本依次从 `ANDROID_SDK_ROOT`、`ANDROID_HOME`、`D:/workspace/node/android-sdk` 查找 SDK，首次运行会自动生成 `android/debug.keystore`。keystore 与 `android/app/src/main/assets/www/` 均已加入 `.gitignore`。若 `dist/index.html` 不存在，脚本会先自动构建网页产物。

## 数据与隐私

API Key、自定义端点、系统提示词、记忆开关、Embedding 配置和各项偏好保存在浏览器 `localStorage` 的 `chat-demo:*` 键中；会话与附件原件保存在 IndexedDB，跨会话记忆（原始轮次、记忆卡、向量与整理备份）保存在 IndexedDB 的 `chat-demo-memory` 数据库。本地数据按浏览器用户配置和站点源（origin）隔离，不会在设备间自动同步。发送对话、上传附件和使用语音功能时，相应内容会提交给配置的 API 服务；开启语义增强并确认发送记忆内容后，记忆文本会发送到所配置的 Embedding 服务。

「设置 → 数据管理」中的历史导入导出使用 ZIP 格式。导入会在校验成功后替换全部本地会话和附件；导出包含会话与本地可用的图片原件，不包含 API Key、设置或非图片附件原件。格式与保留范围见[历史导入导出](src/services/chat/history/README.md)。

「删除所有对话」会在确认后清空全部本地会话、附件原件与未发送草稿，同时保留 API Key 和其他设置。

## 开发

| 命令          | 用途                |
| ------------- | ------------------- |
| `pnpm dev`    | 启动开发服务器      |
| `pnpm build`  | 构建到 `dist/`      |
| `pnpm type`   | TypeScript 类型检查 |
| `pnpm lint`   | oxlint 检查         |
| `pnpm format` | oxfmt 格式化        |

[rspack.config.ts](rspack.config.ts) 默认连接 `https://api.deepseek.com`。`createConfig({ apiOrigin, devServer })` 支持自定义 API 地址和开发服务器代理。

默认聊天走 Anthropic 兼容的 Messages / Files API，使用 `deepseek-flash`；语音走 ASR / TTS 接口。开启自定义端点后，文本 LLM 使用 OpenAI 兼容的 `POST /chat/completions`（SSE 流式），TTS 使用 `POST /audio/speech`（`response_format: "pcm"`），网页搜索使用配置的 OpenAI 兼容搜索端点。所需服务端能力取决于启用的功能，附件实际支持的格式以服务端校验为准。

```text
android/             Android WebView 壳与 APK 打包脚本
src/
  app/               应用布局、主题与全局样式
  components/        聊天、设置、Markdown 等界面组件
  i18n/              中英文文案
  services/
    api/             API 请求、SSE 与协议类型
    chat/            会话、消息分支、本地存储与历史导入导出
    memory/          记忆存储、评估解析、召回、整理与 Embedding
    markdown/        Markdown 解析、代码高亮与图表
    speech/          录音与朗读
  utils/             通用工具
```

## 许可证

[MIT](LICENSE)。构建会将许可证复制到 `dist/LICENSE`，分发时请一并保留；第三方依赖遵循各自的许可证。
