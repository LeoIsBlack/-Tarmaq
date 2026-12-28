import * as XLSX from 'xlsx';
import { edgeBack, legacyIosBack } from './iosNavigation';
import { requestAppBack } from './router';

/**
 * Связь с приложением Tarmaq: Android и ТСД (папка android/), iPhone (папка ios/).
 * Мост у обоих один и тот же и называется window.TarmaqAndroid.
 *
 * Приложение открывает эту же программу во встроенном браузере и добавляет то, чего браузер
 * по http не умеет: камеру-сканер, встроенный сканер ТСД, печать, сохранение файлов.
 * В обычном браузере window.TarmaqAndroid нет, и каждая функция здесь делает привычное
 * браузерное действие — поведение сайта не меняется.
 */

interface AndroidBridge {
  getInfo(): string;
  scanCamera(requestId: string, title: string): void;
  print(jobName: string, page: string): void;
  saveFile(fileName: string, base64: string, mime: string): void;
  copyText(text: string): void;
  openSettings(): void;
  /** Отклик под пальцем; есть только в приложении для iPhone, с версии 1.0.2 */
  haptic?(kind: string): void;
}

export interface NativeAppInfo {
  versionCode: number;
  versionName: string;
  webView: string;
  device: string;
  android: string;
  /** Устройство похоже на ТСД со встроенным сканером */
  tsd: boolean;
  /** Есть только в приложении для iPhone (папка ios/) */
  platform?: 'ios';
}

declare global {
  interface Window {
    TarmaqAndroid?: AndroidBridge;
    __tarmaqNative?: {
      emit(type: string, payload: unknown): void;
      back(): boolean;
      edgeBack?: typeof edgeBack;
    };
  }
}

const bridge = (): AndroidBridge | undefined => (typeof window === 'undefined' ? undefined : window.TarmaqAndroid);

/** Программа открыта в приложении Tarmaq (Android или iPhone), а не в браузере */
export function isNativeApp(): boolean {
  return Boolean(bridge());
}

let infoCache: NativeAppInfo | null | undefined;

export function nativeAppInfo(): NativeAppInfo | null {
  if (infoCache !== undefined) return infoCache;
  const b = bridge();
  try {
    infoCache = b ? (JSON.parse(b.getInfo()) as NativeAppInfo) : null;
  } catch {
    infoCache = null;
  }
  return infoCache;
}

/** Приложение для iPhone: файла apk и ТСД там нет */
export function isIosApp(): boolean {
  return nativeAppInfo()?.platform === 'ios';
}

/** true — приложение отклик умеет и уже дало его */
export function nativeHaptic(kind: string): boolean {
  const b = bridge();
  if (!b || typeof b.haptic !== 'function') return false;
  b.haptic(kind);
  return true;
}

export function openAppSettings(): void {
  bridge()?.openSettings();
}

/* ---------------- Встроенный сканер ТСД (режим рассылки) ---------------- */

/** Скан пришёл от приложения, а фокус не в поле ввода: его ловит useBarcodeWedge */
export const NATIVE_SCAN_EVENT = 'tarmaq-native-scan';

export interface NativeScanDetail {
  code: string;
  source: string;
}

let lastNativeScan = { code: '', at: 0 };

/**
 * Тот же код только что пришёл рассылкой. Сканер, включённый сразу в два режима, присылает его
 * ещё и нажатиями клавиш — второй раз товар добавлять нельзя.
 */
export function isEchoOfNativeScan(code: string): boolean {
  return code === lastNativeScan.code && Date.now() - lastNativeScan.at < 1500;
}

const TEXT_INPUT_TYPES = new Set(['text', 'search', 'tel', 'url', 'email', 'number', '']);

export function editableField(el: Element | null): HTMLInputElement | HTMLTextAreaElement | null {
  if (el instanceof HTMLTextAreaElement) return el.readOnly || el.disabled ? null : el;
  if (el instanceof HTMLInputElement && !el.readOnly && !el.disabled && TEXT_INPUT_TYPES.has(el.type)) return el;
  return null;
}

/** Значение поля так, чтобы React увидел изменение (onChange), как при наборе с клавиатуры */
export function setFieldValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Форма отправилась бы по Enter: в ней есть кнопка отправки или одно-единственное поле */
function submitsOnEnter(form: HTMLFormElement): boolean {
  if (form.querySelector('button[type="submit"], input[type="submit"], button:not([type])')) return true;
  return form.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"])').length === 1;
}

/**
 * Код в поле, где стоит курсор, и Enter — ровно то, что делает сканер в режиме клавиатуры.
 * Все экраны программы рассчитаны на такой скан, поэтому ведут себя одинаково в обоих режимах.
 */
async function typeIntoField(el: HTMLInputElement | HTMLTextAreaElement, code: string): Promise<void> {
  let next = code;
  if (!(el instanceof HTMLInputElement && el.type === 'number')) {
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    next = el.value.slice(0, start) + code + el.value.slice(end);
  }
  if (el.maxLength > 0) next = next.slice(0, el.maxLength);
  setFieldValue(el, next);
  // Сканер печатает по клавише — React успевает обновиться до Enter. Даём ему то же время.
  await new Promise((resolve) => window.setTimeout(resolve, 30));
  if (!el.isConnected) return;
  const init: KeyboardEventInit = { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, cancelable: true };
  const down = new KeyboardEvent('keydown', init);
  el.dispatchEvent(down);
  el.dispatchEvent(new KeyboardEvent('keyup', init));
  if (!down.defaultPrevented && el instanceof HTMLInputElement && el.form && submitsOnEnter(el.form)) {
    el.form.requestSubmit();
  }
}

/*
 * Сканер, включённый сразу в два режима, шлёт код и рассылкой, и нажатиями клавиш.
 * Пропускаем второй экземпляр, в каком бы порядке они ни пришли: иначе товар добавится дважды.
 */
let lastWedgeBurst = { code: '', at: 0 };
let burst = '';
let burstAt = 0;
/** После скана рассылкой ждём его же «эхо» с клавиатуры и не пускаем его в поля */
let echo: { code: string; pos: number; until: number } | null = null;

function onKeyDownCapture(e: KeyboardEvent): void {
  // Свои искусственные нажатия (Enter после скана, Esc по «Назад») не считаем
  if (!e.isTrusted) return;
  const now = Date.now();
  if (echo && now <= echo.until) {
    if (e.key.length === 1 && echo.code[echo.pos] === e.key) {
      echo.pos += 1;
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (e.key === 'Enter' && echo.pos === echo.code.length) {
      echo = null;
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    echo = null;
  }
  // Быстрая серия символов с Enter в конце — скан в режиме клавиатуры
  if (now - burstAt > 85) burst = '';
  burstAt = now;
  if (e.key === 'Enter') {
    if (burst.length >= 4) lastWedgeBurst = { code: burst.trim(), at: now };
    burst = '';
  } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
    burst += e.key;
  }
}

/*
 * Открытая форма («Новый товар») забирает скан себе, где бы ни стоял курсор: иначе цифры следующего товара
 * впечатаются в название. Поле, которое само ждёт код, помечено data-scan — в него печатаем как обычно.
 */
const formScanHandlers: ((code: string) => void)[] = [];
export function catchScans(handler: (code: string) => void): () => void {
  formScanHandlers.push(handler);
  return () => {
    const i = formScanHandlers.lastIndexOf(handler);
    if (i >= 0) formScanHandlers.splice(i, 1);
  };
}

function deliverScan(code: string, source: string): void {
  const now = Date.now();
  // Этот код только что пришёл нажатиями клавиш — он уже обработан
  if (lastWedgeBurst.code === code && now - lastWedgeBurst.at < 1500) return;
  lastNativeScan = { code, at: now };
  echo = { code, pos: 0, until: now + 1000 };
  const field = editableField(document.activeElement);
  const handler = formScanHandlers[formScanHandlers.length - 1];
  if (handler && !field?.hasAttribute('data-scan')) {
    handler(code);
    return;
  }
  if (field) {
    void typeIntoField(field, code);
    return;
  }
  window.dispatchEvent(new CustomEvent<NativeScanDetail>(NATIVE_SCAN_EVENT, { detail: { code, source } }));
}

/* ---------------- Камера-сканер приложения ---------------- */

export type NativeCameraResult =
  | { status: 'code'; code: string }
  /** Нажали «Ввести вручную» */
  | { status: 'manual' }
  /** Закрыли или нет доступа к камере (error: 'camera_denied') */
  | { status: 'cancelled'; error?: string };

const pendingCamera = new Map<string, (result: NativeCameraResult) => void>();

/** Открыть сканер камерой приложения. В браузере сразу отвечает «отменено» */
export function scanWithNativeCamera(title: string): Promise<NativeCameraResult> {
  const b = bridge();
  if (!b) return Promise.resolve({ status: 'cancelled', error: 'no_app' });
  const id = `cam-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return new Promise((resolve) => {
    pendingCamera.set(id, resolve);
    try {
      b.scanCamera(id, title);
    } catch {
      pendingCamera.delete(id);
      resolve({ status: 'cancelled', error: 'bridge' });
    }
  });
}

function onCameraResult(p: { id?: string; code?: string; manual?: boolean; error?: string }): void {
  const code = typeof p.code === 'string' ? p.code.trim() : '';
  const result: NativeCameraResult = code
    ? { status: 'code', code }
    : p.manual
    ? { status: 'manual' }
    : { status: 'cancelled', error: p.error };
  // Если Android пересоздал экран, номер запроса мог потеряться — отвечаем всем ожидающим
  const ids = p.id && pendingCamera.has(p.id) ? [p.id] : [...pendingCamera.keys()];
  for (const id of ids) {
    const resolve = pendingCamera.get(id);
    pendingCamera.delete(id);
    resolve?.(result);
  }
}

/* ---------------- Печать, файлы, буфер обмена ---------------- */

/**
 * Печать страницы. [page] — подсказка размера бумаги для печати Android:
 * «A4», «A5», «58x40» (этикетка, мм) или «80x0» (лента чека). Браузер берёт размер из @page.
 */
export function printPage(jobName: string, page: string): void {
  const b = bridge();
  if (b) {
    try {
      b.print(jobName, page);
      return;
    } catch {
      // мост недоступен — обычная печать
    }
  }
  window.print();
}

const WORKBOOK_MIME: Partial<Record<XLSX.BookType, string>> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv'
};

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk) as unknown as number[]);
  }
  return btoa(binary);
}

/**
 * Сохранить таблицу Excel/CSV. В браузере — обычное скачивание (XLSX.writeFile).
 * Встроенный браузер Android скачивание blob: не умеет — файл сохраняет приложение в «Загрузки».
 */
export function saveWorkbook(wb: XLSX.WorkBook, fileName: string, opts: XLSX.WritingOptions = {}): void {
  const b = bridge();
  if (!b) {
    XLSX.writeFile(wb, fileName, opts);
    return;
  }
  const bookType: XLSX.BookType = opts.bookType || (/\.csv$/i.test(fileName) ? 'csv' : 'xlsx');
  const data = XLSX.write(wb, { ...opts, bookType, type: 'array' }) as ArrayBuffer;
  b.saveFile(fileName, toBase64(new Uint8Array(data)), WORKBOOK_MIME[bookType] || 'application/octet-stream');
}

/** Скопировать текст. По http браузер не даёт буфер обмена — в приложении он работает */
export async function copyText(text: string): Promise<boolean> {
  const b = bridge();
  if (b) {
    try {
      b.copyText(text);
      return true;
    } catch {
      return false;
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Подключить события приложения. Вызывается один раз при запуске (main.tsx) */
export function installNativeHooks(): void {
  if (!isNativeApp()) return;
  document.documentElement.dataset.app = isIosApp() ? 'ios' : 'android';
  window.addEventListener('keydown', onKeyDownCapture, true);
  window.__tarmaqNative = {
    emit(type, payload) {
      const p = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
      if (type === 'scan') {
        const code = typeof p.code === 'string' ? p.code.trim() : '';
        if (code) deliverScan(code, typeof p.source === 'string' ? p.source : '');
      } else if (type === 'camera') {
        onCameraResult(p as { id?: string; code?: string; manual?: boolean; error?: string });
      }
    },
    // true — «Назад» что-то закрыл; false — пусть приложение решает (выйти по второму нажатию)
    back: isIosApp() ? legacyIosBack : () => requestAppBack('system'),
    edgeBack: isIosApp() ? edgeBack : undefined
  };
}
