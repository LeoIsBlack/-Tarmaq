// Сборка приложения Tarmaq для Android и ТСД: android/ → android/release/tarmaq.apk
// Сервер раздаёт его по адресу /download/tarmaq.apk, а установленные приложения обновляются сами.
//
// Нужны JDK 17 и Android SDK. Скрипт ищет их в переменных JAVA_HOME / ANDROID_HOME
// и в обычных папках (%USERPROFILE%\Android, %LOCALAPPDATA%\Android\Sdk, Android Studio).

import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const androidDir = path.join(root, 'android');
const releaseDir = path.join(androidDir, 'release');
const isWin = process.platform === 'win32';
const home = os.homedir();

function fail(message) {
  console.error(`\n✗ ${message}\n`);
  process.exit(1);
}

function javaMajor(javaHome) {
  const bin = path.join(javaHome, 'bin', isWin ? 'java.exe' : 'java');
  if (!fs.existsSync(bin)) return 0;
  const r = spawnSync(bin, ['-version'], { encoding: 'utf8' });
  const m = `${r.stderr}${r.stdout}`.match(/version "(\d+)(?:\.(\d+))?/);
  if (!m) return 0;
  return m[1] === '1' ? Number(m[2]) : Number(m[1]);
}

function listDirs(parent, filter) {
  try {
    return fs
      .readdirSync(parent, { withFileTypes: true })
      .filter((d) => d.isDirectory() && filter(d.name))
      .map((d) => path.join(parent, d.name))
      .sort()
      .reverse();
  } catch {
    return [];
  }
}

function findJdk() {
  const candidates = [
    process.env.TARMAQ_JAVA_HOME,
    process.env.JAVA_HOME,
    ...listDirs(path.join(home, 'Android'), (n) => /^jdk-?(17|21)/i.test(n)),
    ...listDirs(path.join(home, '.jdks'), (n) => /(17|21)/.test(n)),
    ...listDirs('C:\\Program Files\\Eclipse Adoptium', (n) => /^jdk-(17|21)/i.test(n)),
    ...listDirs('C:\\Program Files\\Microsoft', (n) => /^jdk-(17|21)/i.test(n)),
    'C:\\Program Files\\Android\\Android Studio\\jbr'
  ].filter(Boolean);
  for (const dir of candidates) {
    const major = javaMajor(dir);
    if (major >= 17) return dir;
  }
  return null;
}

function findSdk() {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    path.join(home, 'Android', 'Sdk'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk')
  ].filter(Boolean);
  // Годится и «пустой» SDK, где пока есть только cmdline-tools: остальное скрипт докачает
  return (
    candidates.find((dir) => fs.existsSync(path.join(dir, 'platforms'))) ||
    candidates.find((dir) => fs.existsSync(path.join(dir, 'cmdline-tools'))) ||
    null
  );
}

/** Что нужно для сборки: compileSdk 35 из android/app/build.gradle.kts и build-tools по умолчанию для AGP 8.7 */
const SDK_PACKAGES = [
  { id: 'platforms;android-35', dir: ['platforms', 'android-35'] },
  { id: 'build-tools;34.0.0', dir: ['build-tools', '34.0.0'] },
  // adb: поставить приложение на ТСД по USB (adb install android/release/tarmaq.apk)
  { id: 'platform-tools', dir: ['platform-tools'] }
];

function findSdkManager(sdk) {
  const name = isWin ? 'sdkmanager.bat' : 'sdkmanager';
  const dirs = [path.join(sdk, 'cmdline-tools', 'latest'), ...listDirs(path.join(sdk, 'cmdline-tools'), (n) => n !== 'latest')];
  for (const dir of dirs) {
    const bin = path.join(dir, 'bin', name);
    if (fs.existsSync(bin)) return bin;
  }
  return null;
}

function runTool(jdk, bin, args) {
  const env = { ...process.env, JAVA_HOME: jdk, PATH: `${path.join(jdk, 'bin')}${path.delimiter}${process.env.PATH}` };
  if (!isWin) return spawnSync(bin, args, { env, stdio: 'inherit' });
  // .bat запускается только через cmd; кавычки — на случай пробелов в пути к папке пользователя
  // (и на «;» и «=» в «platforms;android-35», «--sdk_root=…», которые cmd иначе может разрезать)
  const quoted = [bin, ...args].map((a) => (/[\s";=,&|<>^()]/.test(a) ? `"${a.replace(/"/g, '""')}"` : a)).join(' ');
  return spawnSync('cmd.exe', ['/d', '/s', '/c', `"${quoted}"`], { env, stdio: 'inherit', windowsVerbatimArguments: true });
}

/**
 * Докачивает недостающие части Android SDK. Перед первой загрузкой Google показывает свою лицензию,
 * и принять её должен человек: скрипт её не подтверждает. Без окна консоли (stdin не терминал) — только подсказка.
 */
function ensureSdkPackages(jdk, sdk) {
  const missing = SDK_PACKAGES.filter((p) => !fs.existsSync(path.join(sdk, ...p.dir, 'source.properties')));
  if (missing.length === 0) return;
  const sdkmanager = findSdkManager(sdk);
  if (!sdkmanager) fail(`В ${sdk} нет cmdline-tools/…/bin/sdkmanager. Установите «Android SDK Command-line Tools».`);
  const accepted = fs.existsSync(path.join(sdk, 'licenses', 'android-sdk-license'));
  if (!accepted && !process.stdin.isTTY) {
    fail(
      'Для сборки нужно скачать Android SDK, а перед этим Google просит принять лицензию.\n' +
        '  Запустите build-android.bat двойным щелчком: в окне появится текст лицензии, ответьте y.'
    );
  }
  console.log(`Скачиваю Android SDK: ${missing.map((p) => p.id).join(', ')}`);
  if (!accepted) {
    console.log('\nСейчас Google покажет лицензию Android SDK. Прочитайте её и, если согласны, введите y и нажмите Enter.\n');
  }
  runTool(jdk, sdkmanager, [`--sdk_root=${sdk}`, '--install', ...missing.map((p) => p.id)]);
  const still = missing.filter((p) => !fs.existsSync(path.join(sdk, ...p.dir, 'source.properties')));
  if (still.length === 0) return;
  if (!fs.existsSync(path.join(sdk, 'licenses', 'android-sdk-license'))) {
    fail('Лицензию не приняли — без неё Google не даёт скачать Android SDK, и собрать приложение нельзя.');
  }
  fail(`Не скачались: ${still.map((p) => p.id).join(', ')}. Проверьте интернет и запустите build-android.bat ещё раз.`);
}

function readProps(file) {
  const props = {};
  if (!fs.existsSync(file)) return props;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([^#=\s][^=]*?)\s*=\s*(.*?)\s*$/);
    if (m) props[m[1]] = m[2];
  }
  return props;
}

/** Ключ подписи создаётся один раз. Потеряете его — обновления не встанут поверх старой версии */
function ensureKeystore(jdk) {
  const propsFile = path.join(androidDir, 'keystore.properties');
  if (fs.existsSync(propsFile)) return false;
  const keyDir = path.join(androidDir, 'keystore');
  fs.mkdirSync(keyDir, { recursive: true });
  const storeFile = path.join(keyDir, 'tarmaq-release.jks');
  if (fs.existsSync(storeFile)) {
    fail(`Есть ${storeFile}, но нет keystore.properties с его паролем. Верните keystore.properties из резервной копии.`);
  }
  const password = crypto.randomBytes(18).toString('base64url');
  const keytool = path.join(jdk, 'bin', isWin ? 'keytool.exe' : 'keytool');
  const r = spawnSync(
    keytool,
    [
      '-genkeypair', '-keystore', storeFile, '-alias', 'tarmaq', '-keyalg', 'RSA', '-keysize', '2048',
      '-validity', '10000', '-storepass', password, '-keypass', password,
      '-dname', 'CN=Tarmaq, O=Tarmaq, C=KZ'
    ],
    { stdio: 'inherit' }
  );
  if (r.status !== 0) fail('Не удалось создать ключ подписи (keytool).');
  fs.writeFileSync(
    propsFile,
    [
      '# Ключ подписи приложения Tarmaq. Не публикуйте и сохраните копию вместе с папкой keystore/:',
      '# без этого ключа новые версии не установятся поверх старых.',
      'storeFile=keystore/tarmaq-release.jks',
      `storePassword=${password}`,
      'keyAlias=tarmaq',
      `keyPassword=${password}`,
      ''
    ].join('\n')
  );
  return true;
}

function writeLocalProperties(sdk) {
  // В .properties двоеточие и обратная косая черта экранируются
  const escaped = sdk.replace(/\\/g, '\\\\').replace(/:/g, '\\:');
  fs.writeFileSync(path.join(androidDir, 'local.properties'), `sdk.dir=${escaped}\n`);
}

function gradle(jdk, args) {
  const env = { ...process.env, JAVA_HOME: jdk, PATH: `${path.join(jdk, 'bin')}${path.delimiter}${process.env.PATH}` };
  const r = isWin
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', `""${path.join(androidDir, 'gradlew.bat')}" ${args.join(' ')}"`], {
        cwd: androidDir,
        env,
        stdio: 'inherit',
        windowsVerbatimArguments: true
      })
    : spawnSync('./gradlew', args, { cwd: androidDir, env, stdio: 'inherit' });
  if (r.status !== 0) fail(`Сборка не удалась (gradlew ${args.join(' ')}). Ошибка выше.`);
}

// ---------------------------------------------------------------------------

const jdk = findJdk();
if (!jdk) fail('Не найден JDK 17. Установите Temurin 17 или укажите путь в переменной TARMAQ_JAVA_HOME.');
const sdk = findSdk();
if (!sdk) fail('Не найден Android SDK. Укажите путь в переменной ANDROID_HOME.');
if (!fs.existsSync(path.join(androidDir, isWin ? 'gradlew.bat' : 'gradlew'))) {
  fail('Нет android/gradlew — папка android/ скопирована не полностью.');
}

console.log(`JDK:         ${jdk}`);
console.log(`Android SDK: ${sdk}`);
ensureSdkPackages(jdk, sdk);
writeLocalProperties(sdk);
const newKey = ensureKeystore(jdk);

const version = readProps(path.join(androidDir, 'version.properties'));
const versionCode = Number(version.versionCode) || 1;
const versionName = version.versionName || '1.0.0';
console.log(`Версия:      ${versionName} (${versionCode})\n`);

gradle(jdk, ['--no-daemon', 'testReleaseUnitTest', 'assembleRelease']);

const built = path.join(androidDir, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
if (!fs.existsSync(built)) fail(`Нет файла ${built}`);
fs.mkdirSync(releaseDir, { recursive: true });
const target = path.join(releaseDir, 'tarmaq.apk');
fs.copyFileSync(built, target);
const bytes = fs.readFileSync(target);
const info = {
  versionCode,
  versionName,
  size: bytes.length,
  sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
  builtAt: new Date().toISOString()
};
// version.json пишем последним: по нему сервер и приложения узнают о новой версии
fs.writeFileSync(path.join(releaseDir, 'version.json'), `${JSON.stringify(info, null, 2)}\n`);

console.log(`\n✓ Готово: ${path.relative(root, target)} — ${(bytes.length / 1048576).toFixed(1)} МБ, версия ${versionName}`);
console.log('  Скачать на ТСД или телефон: «Отчёты и настройки» → «Телефоны и ТСД» → QR приложения.');
if (newKey) {
  console.log('\n! Создан ключ подписи android/keystore/ и android/keystore.properties.');
  console.log('  Сохраните их копию: без них обновления не встанут поверх установленного приложения.');
}
