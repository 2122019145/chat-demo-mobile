import { spawnSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const androidDir = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(androidDir, '..')
const args = new Set(process.argv.slice(2))

const sdkRoot =
  process.env.ANDROID_SDK_ROOT || process.env.ANDROID_HOME || 'D:/workspace/node/android-sdk'
const androidJar = path.join(sdkRoot, 'platforms', 'android-34', 'android.jar')
const buildTools = ['36.0.0', '34.0.0']
  .map((version) => path.join(sdkRoot, 'build-tools', version))
  .find((dir) => existsSync(dir))
if (!existsSync(androidJar) || !buildTools) {
  console.error('Android SDK (platform android-34 + build-tools) not found at: ' + sdkRoot)
  process.exit(1)
}
const localAapt2 = path.join(
  androidDir,
  'tools',
  process.platform === 'win32' ? 'aapt2.exe' : 'aapt2'
)
const aapt2 =
  process.env.AAPT2 ||
  (existsSync(localAapt2)
    ? localAapt2
    : path.join(buildTools, process.platform === 'win32' ? 'aapt2.exe' : 'aapt2'))
const zipalign = path.join(buildTools, process.platform === 'win32' ? 'zipalign.exe' : 'zipalign')
const d8Jar = path.join(buildTools, 'lib', 'd8.jar')
const apksignerJar = path.join(buildTools, 'lib', 'apksigner.jar')

const mainDir = path.join(androidDir, 'app', 'src', 'main')
const resDir = path.join(mainDir, 'res')
const assetsDir = path.join(mainDir, 'assets')
const wwwDir = path.join(assetsDir, 'www')
const manifest = path.join(mainDir, 'AndroidManifest.xml')
const javaMain = path.join(mainDir, 'java', 'com', 'deepseek', 'chatdemo', 'MainActivity.java')
const buildDir = path.join(androidDir, 'build')
const genDir = path.join(buildDir, 'gen')
const classesDir = path.join(buildDir, 'classes')
const dexDir = path.join(buildDir, 'dex')
const unsignedApk = path.join(buildDir, 'unsigned.apk')
const alignedApk = path.join(buildDir, 'aligned.apk')
const finalApk = path.join(buildDir, 'ChatDemo-debug.apk')
const keystore = path.join(androidDir, 'debug.keystore')
const distDir = path.join(projectRoot, 'dist')

const run = (cmd, cmdArgs, options = {}) => {
  console.log('> ' + cmd + ' ' + cmdArgs.join(' '))
  const result = spawnSync(cmd, cmdArgs, { stdio: 'inherit', ...options })
  if (result.error) {
    console.error(result.error.message)
    process.exit(1)
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1)
  }
}

const walk = (dir, filter) => {
  const files = []
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) {
      files.push(...walk(full, filter))
    } else if (filter(full)) {
      files.push(full)
    }
  }
  return files
}

const readVersion = () => {
  try {
    const pkg = JSON.parse(readFileSync(path.join(projectRoot, 'package.json'), 'utf8'))
    return typeof pkg.version === 'string' ? pkg.version : '1.0.0'
  } catch {
    return '1.0.0'
  }
}

if (!existsSync(path.join(distDir, 'index.html'))) {
  console.log('dist/index.html not found, building web bundle...')
  run('pnpm', ['exec', 'rspack', 'build', '-c', 'rspack.config.ts'], {
    cwd: projectRoot,
    env: { ...process.env, NODE_ENV: 'production' },
    shell: process.platform === 'win32',
  })
}

console.log('Syncing web assets...')
rmSync(wwwDir, { recursive: true, force: true })
mkdirSync(wwwDir, { recursive: true })
cpSync(distDir, wwwDir, { recursive: true })

rmSync(buildDir, { recursive: true, force: true })
mkdirSync(genDir, { recursive: true })
mkdirSync(classesDir, { recursive: true })
mkdirSync(dexDir, { recursive: true })

const resZip = path.join(buildDir, 'resources.zip')
run(aapt2, ['compile', '--dir', resDir, '-o', resZip])

const versionName = readVersion()
run(aapt2, [
  'link',
  '-o',
  unsignedApk,
  '-I',
  androidJar,
  '--manifest',
  manifest,
  '-A',
  assetsDir,
  '--java',
  genDir,
  '--auto-add-overlay',
  '--min-sdk-version',
  '24',
  '--target-sdk-version',
  '34',
  '--version-code',
  '1',
  '--version-name',
  versionName,
  resZip,
])

const javaSources = [
  ...walk(genDir, (file) => file.endsWith('.java')),
  javaMain,
]
run('javac', [
  '-encoding',
  'UTF-8',
  '--release',
  '8',
  '-cp',
  androidJar,
  '-d',
  classesDir,
  ...javaSources,
])

const classFiles = walk(classesDir, (file) => file.endsWith('.class'))
run('java', [
  '-cp',
  d8Jar,
  'com.android.tools.r8.D8',
  '--release',
  '--lib',
  androidJar,
  '--min-api',
  '24',
  '--output',
  dexDir,
  ...classFiles,
])

const dexFile = path.join(dexDir, 'classes.dex')
if (!existsSync(dexFile)) {
  console.error('classes.dex was not generated')
  process.exit(1)
}

const pythonScript = [
  'import sys, zipfile',
  'src, dex, out = sys.argv[1], sys.argv[2], sys.argv[3]',
  "with zipfile.ZipFile(src) as zin, zipfile.ZipFile(out, 'w') as zout:",
  '    for item in zin.infolist():',
  '        data = zin.read(item.filename)',
  '        info = zipfile.ZipInfo(item.filename, item.date_time)',
  '        info.compress_type = item.compress_type',
  '        info.external_attr = item.external_attr',
  '        info.internal_attr = item.internal_attr',
  '        info.create_system = item.create_system',
  '        extra = item.extra',
  '        if info.compress_type == zipfile.ZIP_STORED:',
  '            offset = zout.fp.tell()',
  "            name_len = len(info.filename.encode('utf-8'))",
  "            pad = (4 - ((offset + 30 + name_len + len(extra)) % 4)) % 4",
  "            if pad:",
  "                extra = extra + b'\\x00' * pad",
  '        info.extra = extra',
  '        zout.writestr(info, data)',
  "    dex_info = zipfile.ZipInfo.from_file(dex, 'classes.dex')",
  '    dex_info.compress_type = zipfile.ZIP_DEFLATED',
  '    zout.writestr(dex_info, open(dex, "rb").read())',
].join('\n')
const zipResult = spawnSync('python', ['-c', pythonScript, unsignedApk, dexFile, alignedApk], {
  stdio: 'inherit',
})
if (zipResult.error || zipResult.status !== 0) {
  console.error('Adding classes.dex and aligning APK via python failed')
  process.exit(1)
}

const alignResult = spawnSync(zipalign, ['-c', '4', alignedApk], { encoding: 'utf8' })
if (alignResult.status !== 0) {
  console.error(alignResult.stdout || alignResult.stderr || 'zipalign verification failed')
  process.exit(1)
}

if (!existsSync(keystore)) {
  run('keytool', [
    '-genkeypair',
    '-keystore',
    keystore,
    '-alias',
    'androiddebugkey',
    '-storepass',
    'android',
    '-keypass',
    'android',
    '-keyalg',
    'RSA',
    '-keysize',
    '2048',
    '-validity',
    '10000',
    '-dname',
    'CN=Android Debug,O=Android,C=US',
  ])
}

run('java', [
  '-jar',
  apksignerJar,
  'sign',
  '--ks',
  keystore,
  '--ks-key-alias',
  'androiddebugkey',
  '--ks-pass',
  'pass:android',
  '--key-pass',
  'pass:android',
  '--out',
  finalApk,
  alignedApk,
])
run('java', ['-jar', apksignerJar, 'verify', '--print-certs', finalApk])

console.log('APK built: ' + finalApk)

if (args.has('--install') || args.has('--launch')) {
  const adb = process.env.ADB || 'adb'
  run(adb, ['install', '-r', finalApk])
  if (args.has('--launch')) {
    run(adb, ['shell', 'am', 'start', '-n', 'com.deepseek.chatdemo/.MainActivity'])
  }
}
