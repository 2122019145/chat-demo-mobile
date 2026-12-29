# chat-demo-mobile

[简体中文](README.zh-CN.md) | English

A mobile-first chat demo powered by the DeepSeek API, packaged as both a static web app and an Android APK. There is no application backend: the browser (or the Android WebView) talks directly to the configured API service.

## Highlights

- **Mobile-first UI**: responsive layout, 300px slide-in drawer, session search, time-based grouping (Today / Yesterday / Last 7 days / by month), two-column settings navigation, and a live audio spectrum in the input bar while recording.
- **Model selection & API access**: switch between `deepseek-flash` and `deepseek-v4-pro`, view your DeepSeek API key usage and balance, and open the official pricing page. When `deepseek-v4-pro` is selected, an optional **Use v4.1-flash for image understanding** toggle transcribes attached images via `deepseek-flash` before sending them to the model.
- **Voice call**: tap the phone icon for a full-screen call — VAD-based segmented live transcription (official ASR) → streaming replies from `deepseek-flash`, `deepseek-v4-pro`, or a custom model → TTS playback. Supports switching models mid-call, mute, interruption, and continuous conversation; prompts for an official API Key if none is set.
- **Customize your agent**: set a system prompt and enable cross-session memory (with a clear-memory action).
- **Advanced options (custom OpenAI-compatible endpoints)**: independently configure the text LLM, TTS, and web search services. The TTS endpoint is called with `response_format: "pcm"` and expects 24 kHz mono 16-bit PCM audio.
- **Chat**: streaming replies, deep thinking, smart search, link reading with source citations, stop/continue generation, message editing and branching.
- **Attachments & voice**: upload, paste, or drag and drop files; voice input and read-aloud playback.
- **Rendering**: Markdown, syntax highlighting, KaTeX math, Mermaid diagrams.
- **Localization & themes**: Simplified Chinese and English, light/dark/system themes, location settings, and ZIP history import/export.

## Run the web app

Requires Node.js 22.12+ and pnpm.

```sh
git clone https://github.com/2122019145/chat-demo-mobile.git
cd chat-demo-mobile
pnpm install
pnpm dev
```

Open http://localhost:8090. By default the app talks to the DeepSeek official API; to use your own key, enter or create one in **Settings → Model selection & API access** (stored locally only).

To produce a static bundle in `dist/`:

```sh
pnpm build
```

`dist/` can be deployed to any static host, or opened directly via `dist/index.html` (the browser and API service must allow storage and cross-origin requests from `file://` pages).

## Build the Android APK

The `android/` directory is a lightweight WebView shell that bundles `dist/` into `assets/www/` and loads `file:///android_asset/www/index.html`. Package name is `com.deepseek.chatdemo`, `minSdkVersion 24`, `targetSdkVersion 34`, with `INTERNET` and `RECORD_AUDIO` permissions.

Requirements: JDK (`javac`, `keytool`, `java`), Python 3, Android SDK with platform `android-34` and build-tools `34.0.0` or `36.0.0`, plus `adb` if installing to a device.

```sh
pnpm build
node android/build.mjs                 # outputs android/build/ChatDemo-debug.apk
node android/build.mjs --install       # also install via adb
node android/build.mjs --launch        # install and launch MainActivity
```

The build script looks for the SDK in `ANDROID_SDK_ROOT`, `ANDROID_HOME`, or `D:/workspace/node/android-sdk`, and generates `android/debug.keystore` on first run. Both the keystore and `android/app/src/main/assets/www/` are git-ignored. `android/build.mjs` builds the web bundle automatically if `dist/index.html` is missing.

## Settings and data privacy

API keys, custom endpoints, system prompt, memory toggle, and preferences are stored in the browser's `localStorage` under `chat-demo:*` keys. Conversations and original attachments are stored in IndexedDB. Local data is isolated by browser profile and site origin; nothing is synced between devices. Sending messages, uploading attachments, and using speech features sends the relevant content to the configured API service.

History import/export in **Settings → Data management** uses ZIP archives. Importing replaces all local conversations and attachments after validation. Exports include conversations and locally available original images, but exclude API keys, settings, and non-image attachment originals; see [history import/export documentation](src/services/chat/history/README.md).

**Delete all chats** clears all local conversations, original attachments, and unsent drafts after confirmation, while preserving API keys and other settings.

## Development

| Command       | Description                  |
| ------------- | ---------------------------- |
| `pnpm dev`    | Start the development server |
| `pnpm build`  | Build into `dist/`           |
| `pnpm type`   | Run TypeScript type checks   |
| `pnpm lint`   | Lint with oxlint             |
| `pnpm format` | Format with oxfmt            |

[rspack.config.ts](rspack.config.ts) defaults to `https://api.deepseek.com`; use `createConfig({ apiOrigin, devServer })` to customize the API origin or dev-server proxy.

By default chat uses `deepseek-flash` over the Anthropic-compatible Messages / Files APIs, and speech uses the ASR / TTS endpoints. When custom endpoints are enabled, text LLM calls use OpenAI-compatible `POST /chat/completions` (SSE streaming), TTS uses `POST /audio/speech` with `response_format: "pcm"`, and web search calls the configured OpenAI-compatible search endpoint. Required API capabilities depend on enabled features, and supported attachment formats are determined by server-side validation.

```text
android/             Android WebView shell and APK build script
src/
  app/               Application layout, themes, and global styles
  components/        Chat, settings, Markdown, and other UI components
  i18n/              English and Chinese translations
  services/
    api/             API requests, SSE, and protocol types
    chat/            Conversations, branches, storage, and history import/export
    markdown/        Markdown parsing, syntax highlighting, and diagrams
    speech/          Audio recording and read-aloud playback
  utils/             Shared utilities
```

## License

[MIT](LICENSE). The build copies the license to `dist/LICENSE`; include it when distributing the app. Third-party dependencies are subject to their own licenses.
