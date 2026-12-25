// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Поддержка кольца QRing R08 — всё в одном файле: протокол, контроллер подключения
 * и карточка в Settings > R08 (разметка — в index.html, стили — в style.css).
 * С BLE-очками кольцо не конфликтует: у него свой сервис 6e40fff0-…, а плагин тот же,
 * что у очков (see ble.ts).
 *
 * Что делает приложение:
 *   • подключается само (через 15 с после старта, чтобы не мешать поиску очков) и держит
 *     связь: при обрыве — автоповтор с экспоненциальной задержкой;
 *   • показывает батарею/зарядку и ленту событий (сон/пробуждение, батарея, жесты);
 *   • жесты: кольцо переведено в режим «Игра» (appType 7) — оно НЕ генерирует HID-клавиши,
 *     а на каждое касание touch-площадки шлёт GATT-пуш 0x73·0x29 (RING_GAME_KEY). Пуш
 *     приходит в любом состоянии телефона (экран выключен, под плеером) — GATT не зависит
 *     от Android-ввода. Кадры «залпом» сворачиваются в тап / дабл тап / холд / квад тап,
 *     логируются и отдельным подписчиком передаются в очки как жесты дужек и экран (wireRingActions).
 *
 * Из GATT-пушей кольца нас интересуют батарея (0x73·0x0C), сон/пробуждение touch-микросхемы
 * (0x73·0x2A) и касания режима «Игра» (0x73·0x29); прочие пуши молча игнорируются.
 *
 * Работа в фоне есть у самого companion: Settings > Phone > «keep apps and dashboard
 * running with the phone locked» (keepRunning() в mobile.ts) — GATT-подключение живёт,
 * события кольца продолжают приходить при заблокированном телефоне.
 *
 * ВНИМАНИЕ: сканирование BLE одно на приложение — старт подключения кольца сделан
 * с задержкой, чтобы не мешать поиску очков (pair.find в main.ts).
 */
import { BleClient } from "@capacitor-community/bluetooth-le";

// ── Протокол R08 / QRing ──────────────────────────────────────────────────────────────────────

// Командный порт кольца — Nordic UART. Сервис 6e40fff0-… отличается от сервиса очков
// (6e400001-…), хотя UUID характеристик совпадают: конфликтов при чтении/записи нет.
const RING = {
  SERVICE: "6e40fff0-b5a3-f393-e0a9-e50e24dcca9e",
  WRITE: "6e400002-b5a3-f393-e0a9-e50e24dcca9e", // телеф → кольцо
  NOTIFY: "6e400003-b5a3-f393-e0a9-e50e24dcca9e", // кольцо → телефон
};

// Операции (opcode) кадра — только те, что эта прошивка реально использует.
const OP = {
  SET_TIME: 0x01,
  BATTERY: 0x03,
  BIND_ANCS: 0x04,
  TOUCH_CONTROL: 0x3b,
  DEVICE_SUPPORT: 0x3c,
  GET_MESSAGE_PUSH: 0x61,
  DEVICE_NOTIFY: 0x73, // unsolicited-пуши: батарея, сон touch-микросхемы, касания…
  ERROR_FLAG: 0x80, // старший бит = кадр-ответ «не поддерживается»
};

// Подкоды для пушей 0x73 (остальные в этом приложении не используются).
const SUB = {
  BATTERY_STATE: 0x0c,
  TOUCH_STATUS: 0x2a,
  GAME_KEY: 0x29, // 0x73·29 = RING_GAME_KEY: касание touch-площадки, когда кольцо в режиме «Игра» (appType 7)
};

// Кадр фиксированного размера: [opcode][payload до 14 байт, заполнение нулями][checksum].
function buildFrame(opcode: number, payload: number[] = []): Uint8Array {
  if (payload.length > 14) throw new Error(`R08 payload too long: ${payload.length}`);
  const frame = new Uint8Array(16);
  frame[0] = opcode & 0xff;
  payload.forEach((byte, i) => (frame[i + 1] = byte & 0xff));
  let sum = 0;
  for (let i = 0; i < 15; i++) sum += frame[i];
  frame[15] = sum & 0xff; // контрольная сумма — сумма байт 0..14
  return frame;
}

// Год/месяц/… в BCD — так просит время прошивка кольца (0x01 SetTime).
function decimalToBcd(value: number): number {
  return ((Math.floor(value / 10) << 4) | (value % 10)) & 0xff;
}

// 0x01 SetTime: локальное время телефона в BCD + язык (1 = English).
function buildSetTimePayload(date = new Date(), language = 1): number[] {
  return [
    decimalToBcd(date.getFullYear() - 2000),
    decimalToBcd(date.getMonth() + 1),
    decimalToBcd(date.getDate()),
    decimalToBcd(date.getHours()),
    decimalToBcd(date.getMinutes()),
    decimalToBcd(date.getSeconds()),
    language & 0xff,
  ];
}

// 0x04 BindAncs: [0x02][sdkLevel][модель телефона UTF-8, до 13 байт].
function buildBindAncsPayload(model = "glyphOS", sdkLevel = 2): number[] {
  const bytes: number[] = [0x02, sdkLevel & 0xff];
  for (const ch of model) {
    const code = ch.codePointAt(0) ?? 0;
    if (code > 0x7f) continue; // только ASCII
    if (bytes.length >= 15) break;
    bytes.push(code);
  }
  return bytes;
}

// Готовые команды без тела.
const BATTERY_QUERY = buildFrame(OP.BATTERY);
const DEVICE_SUPPORT_QUERY = buildFrame(OP.DEVICE_SUPPORT);
const GET_MESSAGE_PUSH = buildFrame(OP.GET_MESSAGE_PUSH);

// 0x3B TouchControl: включение touch и режим appType 7 «Игра» (сон микросхемы — 1 минута,
// экономит батарею). В «Игре» кольцо не генерирует HID-клавиши, а на каждое касание
// touch-площадки шлёт GATT-пуш 0x73·0x29 (проверено на прошивке RT08_3.10.39).
const TOUCH_ENABLE = buildFrame(OP.TOUCH_CONTROL, [0x01, 0x00, 0x01, 0x01]);
const TOUCH_GAME_MODE = buildFrame(OP.TOUCH_CONTROL, [0x02, 0x00, 0x07, 0x01]);

// Результат разбора входящего кадра. Нам важны батарея и сон/пробуждение; прочие кадры — это
// ответы на команды (нужны только ожидателю) или пуши, которые мы сознательно игнорируем.
type ParsedFrame =
  | { kind: "battery"; percent: number; charging: boolean }
  | { kind: "touch_status"; enabled: boolean } // 0x73·0x2a: включена ли touch-микросхема (не спит ли кольцо)
  | { kind: "game_key" } // 0x73·0x29: касание в режиме «Игра» (appType 7), HID-клавиш при этом нет
  | { kind: "ignore" };

function parseFrame(bytes: Uint8Array): ParsedFrame {
  if (bytes.length === 0) return { kind: "ignore" };
  const op = bytes[0] & 0x7f;
  const second = bytes.length > 1 ? bytes[1] : -1;

  if (op === OP.BATTERY && bytes.length >= 3 && bytes[1] <= 100)
    // Ответ на 0x03: [3][процент][зарядка].
    return { kind: "battery", percent: bytes[1], charging: bytes[2] !== 0 };

  if (op === OP.DEVICE_NOTIFY) {
    // 0x73: unsolicited-пуши, подкод в byte[1].
    if (second === SUB.BATTERY_STATE && bytes.length >= 4 && bytes[2] <= 100)
      return { kind: "battery", percent: bytes[2], charging: bytes[3] !== 0 };
    if (second === SUB.TOUCH_STATUS && bytes.length >= 3)
      return { kind: "touch_status", enabled: bytes[2] === 0 };
    if (second === SUB.GAME_KEY) return { kind: "game_key" };
  }

  return { kind: "ignore" }; // ответ на команду, шаги/жесты/камера и прочее — молча обслуживаем ожидателей
}

// Кольца R08 advertise только именем (UUID сервиса в рекламе нет). R08_ — самый уверенный
// префикс, остальное — OEM-псевдонимы (Doc/09 §1.2); короткие префиксы получают меньший score,
// чтобы не перепутать с телефоном.
const RING_PREFIXES = ["R08_", "R0", "R1", "VK-", "MERLIN", "Hello Ring", "RING1", "boAtring", "Y25", "H59", "DS", "QRing", "QC", "Q_", "O_"];
function scoreRingName(name?: string | null): { matched: boolean; score: number } {
  if (!name) return { matched: false, score: 0 };
  const upper = name.toUpperCase();
  if (upper.startsWith("R08_")) return { matched: true, score: 100 };
  for (const prefix of RING_PREFIXES) {
    const p = prefix.toUpperCase();
    if (upper.startsWith(p)) return { matched: true, score: p.length <= 2 ? 30 : 70 };
  }
  for (const prefix of RING_PREFIXES) {
    const p = prefix.toUpperCase();
    if (p.length > 3 && upper.includes(p)) return { matched: true, score: 40 };
  }
  return { matched: false, score: 0 };
}

// Человеческий текст ошибки: подсказки про Bluetooth,
// разрешения и приложение QRing, которое держит кольцо.
function friendlyError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  if (/permission|denied|not authorized/i.test(raw))
    return "No Bluetooth permission. Allow “Nearby devices” in the app's settings.";
  if (/bluetooth/i.test(raw) && /powered off|off/i.test(raw))
    return "Bluetooth is off. Turn Bluetooth on and try again.";
  if (/timed? ?out|timeout|133|gatt/i.test(raw))
    return `Could not reach the ring. It may be held by the QRing app — disconnect it there and try again. (${raw})`;
  return raw;
}

// ── Контроллер кольца ─────────────────────────────────────────────────────────────────────────

type ConnectionState = "idle" | "scanning" | "connecting" | "bootstrapping" | "ready" | "disconnected" | "error";
type LogTone = "info" | "ok" | "warn" | "error" | "event";

interface LogEntry {
  time: number;
  text: string;
  tone: LogTone;
}

// Снимок состояния: карточка на экране рисуется только из него.
interface RingSnapshot {
  connection: ConnectionState;
  statusText: string;
  error: string | null;
  busy: boolean;
  deviceName: string | null;
  deviceId: string | null;
  batteryPercent: number | null;
  charging: boolean | null;
}

// Ответ команды: ok с байтами, «прошивка не поддерживает», или нет ответа.
type CommandResult = { status: "ok"; bytes: Uint8Array } | { status: "unsupported" } | { status: "timeout" };

// Ожидатель ответа на отправленную команду (совпадение по opcode и, если задан, по sub).
interface PendingWaiter {
  op: number;
  sub?: number;
  timer: ReturnType<typeof setTimeout>;
  resolve: (r: CommandResult) => void;
}

// Ключи localStorage: переживают перезапуск приложения.
const STORAGE = {
  DEVICE_ID: "ring.deviceId",
  DEVICE_NAME: "ring.deviceName",
};

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

class RingController {
  private device: string | null = null; // deviceId из BLE-плагина
  private connected = false;
  private pending: PendingWaiter[] = [];
  private logListeners = new Set<(e: LogEntry) => void>();
  private gestureListeners = new Set<(g: string) => void>();
  private sleepListeners = new Set<(asleep: boolean, first: boolean) => void>();
  private listeners = new Set<() => void>();
  private connectTask: Promise<boolean> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private batteryTimer: ReturnType<typeof setInterval> | null = null;
  private manualStop = true;
  private out: (line: string) => void = () => {}; // в общий лог приложения (main.ts log())

  // Состояние сна кольца из пуша 0x73·0x2a (null = ещё не видели) — логируем только перемены.
  private asleep: boolean | null = null;

  /** Общий лог приложения (main.ts): служебные строки кольца дублируются туда. */
  setOuterLog(fn: (line: string) => void): void {
    this.out = fn;
  }

  private snapshot: RingSnapshot = {
    connection: "idle",
    statusText: "Ready to connect",
    error: null,
    busy: false,
    deviceName: null,
    deviceId: null,
    batteryPercent: null,
    charging: null,
  };

  // ── Хранилище снимка и подписки ──

  getSnapshot = (): RingSnapshot => this.snapshot;

  subscribe = (listener: () => void): void => {
    this.listeners.add(listener);
  };

  /** Обновляет снимок и будит UI. busy — производное от состояния подключения. */
  private update(patch: Partial<RingSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    this.snapshot.busy =
      this.snapshot.connection === "scanning" ||
      this.snapshot.connection === "connecting" ||
      this.snapshot.connection === "bootstrapping";
    this.listeners.forEach(l => l());
  }

  /** Подписка на лог кольца (лента карточки): строки приходят напрямую, минуя снимок. */
  onLog = (fn: (e: LogEntry) => void): void => {
    this.logListeners.add(fn);
  };

  /** Подписка на готовые жесты (тап / дабл тап / холд / квад тап): действия отдельно от лога. */
  onGesture = (fn: (g: string) => void): void => {
    this.gestureListeners.add(fn);
  };

  /** Подписка на сон/пробуждение touch-микросхемы (first — первое наблюдение после подключения). */
  onSleepChange = (fn: (asleep: boolean, first: boolean) => void): void => {
    this.sleepListeners.add(fn);
  };

  /** Одна строка лога кольца: подписчикам ленты (событие в DOM добавляется сразу —
   *  работает и с выключенным экраном) и в общий лог приложения. */
  private log(text: string, tone: LogTone = "info") {
    const entry: LogEntry = { time: Date.now(), text, tone };
    this.logListeners.forEach(l => l(entry));
    this.out(`ring: ${text}`); // и события, и служебное: лог кольца виден и в логе приложения
  }

  /** Смена состояния подключения одной операцией. */
  private setConnection(connection: ConnectionState, statusText: string, error: string | null = null) {
    this.update({ connection, statusText, error });
  }

  // ── Инициализация ─────────────────────────────────────────────────────────────────────────────

  /** Читает сохранённые настройки; BLE-плагин инициализирует сам (idempotent, если уже — ок). */
  async init(): Promise<void> {
    try {
      this.update({
        deviceId: localStorage.getItem(STORAGE.DEVICE_ID),
        deviceName: localStorage.getItem(STORAGE.DEVICE_NAME),
      });
    } catch { /* приватный режим: дефолты */ }
    try {
      await BleClient.initialize({ androidNeverForLocation: true });
    } catch { /* уже инициализирован (pair.init в ble.ts) */ }
  }

  // ── Подключение: сначала спаренное устройство, потом скан по имени ──

  async connect(reason: "user" | "auto" = "user"): Promise<boolean> {
    if (this.connectTask) return this.connectTask; // уже подключаемся — не плодим параллельных попыток
    this.connectTask = this.doConnect(reason).finally(() => {
      this.connectTask = null;
      this.update({});
    });
    return this.connectTask;
  }

  private async doConnect(reason: "user" | "auto"): Promise<boolean> {
    this.manualStop = false;
    this.clearReconnectTimer();
    if (reason === "user") this.reconnectAttempt = 0;

    try {
      this.update({ error: null });
      await this.disposeConnection();

      let id: string | null = null;
      let name = "";

      // 1) Прямое подключение к сохранённому устройству. Кольцо, подключённое как HID, не
      //    рекламируется — скан его не увидит, а прямое GATT-подключение работает.
      const stored = this.snapshot.deviceId;
      if (stored) {
        this.setConnection("connecting", reason === "auto" ? "Reconnecting…" : "Connecting…");
        this.log("Connecting to the ring paired with this phone…", "info");
        try {
          await this.open(stored, 12000);
          id = stored;
          name = this.snapshot.deviceName ?? stored;
        } catch (error) {
          this.log(`Direct connect failed: ${friendlyError(error)} Trying the paired devices…`, "warn");
        }
      }

      // 2) Список СПАРЕННЫХ с телефоном устройств. Это главный путь для
      //    кольца, которое уже подключено к телефону как Bluetooth-HID: с активной связью оно
      //    не рекламируется и сканом не находится, но прямое GATT-подключение к его MAC работает.
      if (!id) {
        const paired = await this.findPairedRing();
        if (paired) {
          this.setConnection("connecting", "Connecting to the paired ring…");
          try {
            await this.open(paired.id, 12000);
            id = paired.id;
            name = paired.name || this.snapshot.deviceName || paired.id;
            this.update({ deviceName: name, deviceId: paired.id });
          } catch (error) {
            this.log(`The paired ring did not answer: ${friendlyError(error)} Scanning instead…`, "warn");
          }
        }
      }

      // 3) Скан с отбором по имени (scoreRingName), лучший по score, при равном — по RSSI.
      if (!id) {
        this.setConnection("scanning", "Looking for the ring…");
        const device = await this.findRing(this.snapshot.deviceId);
        if (this.manualStop) return false;
        name = device.name;
        id = device.id;
        this.update({ deviceName: name, deviceId: id });
        this.setConnection("connecting", "Connecting…");
        await this.open(id, 15000);
      }

      if (this.manualStop) {
        await BleClient.disconnect(id).catch(() => {});
        return false;
      }
      this.device = id;
      this.connected = true;

      // MTU не просим: кадры фиксированные 16-байтные, влезают в базовый MTU (23).

      // Уведомления — до всего остального: bootstrap-команды ждут ответы именно в них.
      await BleClient.startNotifications(id, RING.SERVICE, RING.NOTIFY, v =>
        this.handleNotification(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)),
      ).catch(e => {
        throw new Error(`startNotifications: ${friendlyError(e)}`);
      });

      // Инициализация протокола.
      this.setConnection("bootstrapping", "Setting the ring up…");
      await sleep(500);
      await this.bootstrap();
      if (this.manualStop) return false;

      this.reconnectAttempt = 0;
      try {
        localStorage.setItem(STORAGE.DEVICE_ID, id);
        localStorage.setItem(STORAGE.DEVICE_NAME, name);
      } catch { /* приватный режим */ }
      this.update({ deviceId: id, deviceName: name });

      this.setConnection("ready", ""); // слева дублировать нечего: статус уже показывает чип «Connected»
      this.log("Connected.", "ok");
      this.startBatteryPolling();
      return true;
    } catch (error) {
      if (this.manualStop) return false;
      const message = friendlyError(error);
      this.log(`Connection failed: ${message}`, "error");
      await this.disposeConnection();
      this.setConnection("error", "Could not connect", message);
      // Разрешения просить повторно бессмысленно — остальное пробуем заново сами.
      if (!/permission/i.test(message)) this.scheduleReconnect();
      return false;
    }
  }

  /** GATT-подключение с колбэком потери связи (BleClient.connect сам зовёт его при разрыве). */
  private async open(id: string, timeoutMs: number): Promise<void> {
    await BleClient.connect(id, lostId => {
      // Внезапный разрыв: чистимся и, если это не «отключили руками», идём на переподключение.
      if (lostId === this.device && this.connected && !this.manualStop) this.onUnexpectedDisconnect(null);
    }, { timeout: timeoutMs });
  }

  /**
   * Bootstrap протокола: время, ANCS-привязка, возможности, батарея, touch-режим.
   * Пропущенные ответы не фатальны — прошивки колец разного OEM отвечают по-разному.
   */
  private async bootstrap() {
    // Логи bootstrap-команд намеренно скупые: интересует только сон/пробуждение и батарея,
    // остальное — служебное, всплывает лишь если что-то не сработало.
    const quiet = (label: string, res: CommandResult) => {
      if (res.status === "ok") return;
      this.log(`${label}: ${res.status === "unsupported" ? "not supported by this firmware" : "the ring did not answer"}`, "warn");
    };

    // 0x01 SetTime: первый запись кольцо иногда теряет (известно по Halo-Ring) — один повтор.
    const setTime = buildFrame(OP.SET_TIME, buildSetTimePayload(new Date()));
    let res = await this.sendCommand(setTime, OP.SET_TIME, { timeoutMs: 1600 });
    if (res.status === "timeout") {
      await sleep(200);
      res = await this.sendCommand(setTime, OP.SET_TIME, { timeoutMs: 1600 });
    }
    quiet("SetTime", res);

    // 0x04 BindAncs: говорим, кто мы (модель телефона + sdk level).
    res = await this.sendCommand(buildFrame(OP.BIND_ANCS, buildBindAncsPayload("glyphOS", 2)), OP.BIND_ANCS, { timeoutMs: 1400 });
    quiet("BindAncs", res);

    // 0x3C DeviceSupport: битмапа возможностей кольца.
    res = await this.sendCommand(DEVICE_SUPPORT_QUERY, OP.DEVICE_SUPPORT, { timeoutMs: 1600 });
    quiet("DeviceSupport", res);

    // 0x61 GetMessagePush.
    res = await this.sendCommand(GET_MESSAGE_PUSH, OP.GET_MESSAGE_PUSH, { timeoutMs: 1400 });
    quiet("GetMessagePush", res);

    // 0x03 Battery: запрос батареи — ответ придёт в handleNotification как кадр 0x03.
    res = await this.sendCommand(BATTERY_QUERY, OP.BATTERY, { timeoutMs: 1600 });
    quiet("Battery", res);

    // 0x3B TouchControl: включить touch, потом режим appType=7 «Игра» — в нём кольцо шлёт
    // каждое касание как GATT-пуш 0x73·29 (RING_GAME_KEY) и не генерирует HID-клавиши.
    // Тапы считает контроллер — см. onGameKey.
    await sleep(250);
    res = await this.sendCommand(TOUCH_ENABLE, OP.TOUCH_CONTROL, { sub: 1, timeoutMs: 1200 });
    quiet("TouchEnable", res);
    await sleep(500);
    res = await this.sendCommand(TOUCH_GAME_MODE, OP.TOUCH_CONTROL, { sub: 2, timeoutMs: 1200 });
    quiet("TouchMode", res);
  }

  // ── Отключение и переподключение ─────────────────────────────────────────────────────────────

  async disconnect(): Promise<void> {
    this.manualStop = true; // колбэк BleClient.connect должен это увидеть и не идти на reconnect
    this.clearReconnectTimer();
    await this.disposeConnection();
    this.setConnection("idle", "Disconnected");
    this.log("Disconnected by you.", "info");
  }

  private async disposeConnection() {
    const id = this.device;
    this.device = null;
    this.connected = false;
    if (id) {
      await BleClient.stopNotifications(id, RING.SERVICE, RING.NOTIFY).catch(() => {});
      await BleClient.disconnect(id).catch(() => {});
    }
    this.failPending();
    this.stopBatteryPolling();
    this.asleep = null; // при новом подключении состояние сна выяснится заново
  }

  private onUnexpectedDisconnect(reason: string | null) {
    if (this.manualStop) return;
    this.device = null;
    this.connected = false;
    this.failPending();
    this.log(reason ? `Lost the ring: ${reason}` : "Lost the ring", "warn");
    this.setConnection("disconnected", "Lost the ring");
    this.scheduleReconnect();
  }

  /** Повтор с экспоненциальной задержкой 1.5с…15с. */
  private scheduleReconnect() {
    if (this.reconnectTimer || this.manualStop) return;
    const delay = Math.min(1500 * Math.pow(2, Math.min(this.reconnectAttempt, 5)), 15000);
    this.reconnectAttempt++;
    this.log(`Retrying in ${(delay / 1000).toFixed(1)} s…`, "info");
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.manualStop) return;
      this.connect("auto").catch(() => {});
    }, delay);
  }

  private clearReconnectTimer() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  // ── Поиск кольца среди спаренных устройств ──
  //
  // Кольца R08 сопрягаются с телефоном как Bluetooth-HID (так их кнопки и доходят до Android)
  // и обычно держат активную LE-связь. Пока связь активна, кольцо НЕ рекламируется — скан его
  // никогда не увидит, а прямое GATT-подключение к спаренному MAC работает. На iOS этот метод
  // недоступен — возвращается пусто, и там работает путь скана.
  private async findPairedRing(): Promise<{ id: string; name: string } | null> {
    let bonded: { deviceId: string; name?: string }[] = [];
    try {
      bonded = await BleClient.getBondedDevices(); // Android: список спаренных; iOS: ошибка/пусто
    } catch (error) {
      // Например SecurityException: разрешение «Устройства поблизости» не выдано.
      this.log(`Cannot read the paired devices list: ${(error as Error).message}`, "warn");
      return null;
    }
    if (!bonded.length) {
      this.log("This phone has no paired devices — the ring is not paired in Bluetooth settings.", "warn");
      return null;
    }
    // Сначала сохранённый MAC, если он всё ещё спарен.
    const stored = (this.snapshot.deviceId ?? "").toUpperCase();
    if (stored) {
      const exact = bonded.find(d => d.deviceId.toUpperCase() === stored);
      if (exact) return { id: exact.deviceId, name: exact.name ?? "" };
    }
    // Иначе любое спаренное устройство из R08-семейства, лучшее по score имени.
    const candidates = bonded
      .map(d => ({ d, info: scoreRingName(d.name || null) }))
      .filter(c => c.info.matched);
    if (!candidates.length) {
      this.log("No ring among the paired devices — is it paired in Bluetooth settings, not only inside the QRing app?", "warn");
      return null;
    }
    candidates.sort((a, b) => b.info.score - a.info.score);
    return { id: candidates[0].d.deviceId, name: candidates[0].d.name ?? "" };
  }

  // ── Поиск кольца сканом ──

  private findRing(preferredId: string | null): Promise<{ id: string; name: string }> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const candidates = new Map<string, { id: string; name: string; score: number; rssi: number }>();
      let settleTimer: ReturnType<typeof setTimeout> | null = null;
      let softTimer: ReturnType<typeof setTimeout> | null = null;
      let hardTimer: ReturnType<typeof setTimeout> | null = null;
      const seen = new Map<string, string>(); // что вообще было в эфире — для диагностики

      const cleanup = () => {
        for (const t of [settleTimer, softTimer, hardTimer]) if (t) clearTimeout(t);
        BleClient.stopLEScan().catch(() => {});
      };

      // Лучший кандидат: предпочитали сохранённый id, иначе max score, при равном — RSSI.
      const pickBest = () => {
        if (preferredId) {
          const preferred = candidates.get(preferredId);
          if (preferred) return preferred;
        }
        let best: { id: string; name: string; score: number; rssi: number } | null = null;
        for (const c of candidates.values())
          if (!best || c.score > best.score || (c.score === best.score && c.rssi > best.rssi)) best = c;
        return best;
      };

      const finish = (found: { id: string; name: string } | null, error?: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (found) resolve(found);
        else {
          this.describeSeenDevices(seen); // что вообще было в эфире — главная подсказка при пустом скане
          reject(error ?? new Error("No ring found. Make sure it is nearby, switched on, and not held by the QRing app."));
        }
      };

      // Жёсткий дедлайн 15 с.
      hardTimer = setTimeout(
        () =>
          finish(
            pickBest(),
            new Error("No ring found in 15 s. Make sure no other app (for example QRing) holds it, then search again."),
          ),
        15000,
      );

      // Скан без фильтра по сервисам: кольцо advertise только именем.
      BleClient.requestLEScan({ allowDuplicates: true }, r => {
        if (settled) return;
        const name = r.localName || r.device.name || "";
        if (name && seen.size < 60) seen.set(r.device.deviceId, name);
        const info = scoreRingName(name);
        if (!info.matched) return;
        candidates.set(r.device.deviceId, { id: r.device.deviceId, name, score: info.score, rssi: r.rssi ?? -127 });
        if (!softTimer) {
          // Если видны только низкоуверенные псевдонимы — не ждать все 15 с, взять лучшее через 4.
          softTimer = setTimeout(() => finish(pickBest()), 4000);
        }
        if ((preferredId && r.device.deviceId === preferredId) || info.score >= 100) {
          if (settleTimer) clearTimeout(settleTimer);
          settleTimer = setTimeout(() => {
            const best = pickBest();
            finish(best);
          }, preferredId && r.device.deviceId === preferredId ? 250 : 900);
        }
      }).catch(error => finish(null, new Error(friendlyError(error))));
    });
  }

  /** Диагностика пустого скана: список того, что телефон вообще видел в эфире. */
  private describeSeenDevices(seen: Map<string, string>) {
    if (!seen.size) {
      this.log("The scan saw no named device at all.", "warn");
      return;
    }
    const names = Array.from(seen.values()).slice(0, 14);
    this.log(
      `In the air: ${seen.size} devices · ${names.join(", ")}${names.length < seen.size ? "…" : ""}`,
      "warn",
    );
  }

  // ── Канал команд ──

  /** Запись кадра с ответом (write = write with response), до 3 попыток с нарастающей паузой. */
  private async writeFrame(frame: Uint8Array): Promise<void> {
    if (!this.device || !this.connected) throw new Error("Not connected to the ring");
    let lastError: unknown = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await BleClient.write(this.device, RING.SERVICE, RING.WRITE, new DataView(frame.buffer));
        return;
      } catch (error) {
        lastError = error;
        if (attempt < 3) await sleep(120 * attempt);
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  /**
   * Отправляет кадр и ждёт ответ с тем же opcode (и, если задан, с тем же payload[0]).
   * Никогда не оставляет незакрытого ожидания: без ответа — {status:"timeout"}.
   */
  private async sendCommand(
    frame: Uint8Array,
    op: number,
    options: { sub?: number; timeoutMs?: number } = {},
  ): Promise<CommandResult> {
    const timeoutMs = options.timeoutMs ?? 1500;
    let waiter!: PendingWaiter;
    const response = new Promise<CommandResult>(resolve => {
      waiter = {
        op,
        sub: options.sub,
        timer: setTimeout(() => {
          this.pending = this.pending.filter(w => w !== waiter);
          resolve({ status: "timeout" });
        }, timeoutMs),
        resolve,
      };
      this.pending.push(waiter);
    });
    try {
      await this.writeFrame(frame);
    } catch (error) {
      clearTimeout(waiter.timer);
      this.pending = this.pending.filter(w => w !== waiter);
      throw error;
    }
    return response;
  }

  /** Разворачивает все ожидающие по данному opcode (вызывается из handleNotification). */
  private resolvePending(op: number, bytes: Uint8Array, unsupported: boolean) {
    const waiters = this.pending.filter(
      w => w.op === op && (w.sub === undefined || (bytes.length > 1 && bytes[1] === w.sub)),
    );
    if (!waiters.length) return;
    this.pending = this.pending.filter(w => !waiters.includes(w));
    for (const w of waiters) {
      clearTimeout(w.timer);
      w.resolve(unsupported ? { status: "unsupported" } : { status: "ok", bytes });
    }
  }

  /** Обрываем всё ожидающее: связь умерла — ответов не будет. */
  private failPending() {
    const waiters = this.pending;
    this.pending = [];
    for (const w of waiters) {
      clearTimeout(w.timer);
      w.resolve({ status: "timeout" });
    }
  }

  // ── Входящие уведомления ────────────────────────────────────────────────────────────────────

  private handleNotification(bytes: Uint8Array) {
    const first = bytes[0] ?? 0;
    const op = first & 0x7f;
    const isErrorFrame = (first & OP.ERROR_FLAG) !== 0;
    const unsupported = isErrorFrame && bytes[1] === 0xee; // «прошивка не поддерживает»

    if (isErrorFrame) {
      this.resolvePending(op, bytes, unsupported);
      if (unsupported) this.log(`Command 0x${op.toString(16).padStart(2, "0")} is not supported by this firmware.`, "warn");
      return;
    }

    const parsed = parseFrame(bytes);

    // Из всего потока кадров важны ровно три вещи: батарея (ответ 0x03 и пуш 0x73·0x0C),
    // сон/пробуждение touch-микросхемы (0x73·0x2a) и касания режима «Игра» (0x73·0x29).
    // Прочее (шаги, камера, ответы команд) молча обслуживает ожидателей ответов.
    if (parsed.kind === "battery") {
      const changed = parsed.percent !== this.snapshot.batteryPercent || parsed.charging !== this.snapshot.charging;
      this.update({ batteryPercent: parsed.percent, charging: parsed.charging });
      this.resolvePending(op, bytes, false);
      if (changed)
        this.log(`Battery: ${parsed.percent}%${parsed.charging ? " · charging" : " · not charging"}`, "ok");
      return;
    }

    if (parsed.kind === "touch_status") {
      // 0x73·0x2a: touch-микросхема отключена = кольцо уснуло, включена = проснулось.
      // Пуш — не ответ на команду, ожидателей не будим.
      const asleep = !parsed.enabled;
      if (this.asleep !== asleep) {
        const first = this.asleep === null; // первое наблюдение состояния после подключения — не пробуждение
        this.asleep = asleep;
        this.log(asleep ? "The ring fell asleep." : "The ring woke up.", asleep ? "info" : "ok");
        this.sleepListeners.forEach(l => l(asleep, first));
      }
      return;
    }

    if (parsed.kind === "game_key") {
      // 0x73·0x29 — касание кольца в режиме «Игра»: основной канал жестов (работает и с
      // выключенным экраном, и под плеером — GATT-пуши не зависят от Android-ввода).
      this.onGameKey();
      return;
    }

    // Обычный ответ на команду или кадр, который нам не интересен: ожидающего всё равно будим.
    this.resolvePending(op, bytes, false);
  }

  /** Запрос батареи: кольцо не всегда шлёт её само, поэтому опрос раз в 10 минут. */
  private async refreshBattery(): Promise<void> {
    if (this.snapshot.connection !== "ready" || !this.connected) return;
    const result = await this.sendCommand(BATTERY_QUERY, OP.BATTERY, { timeoutMs: 1800 });
    if (result.status === "timeout") this.log("The ring did not answer the battery request.", "warn");
    else if (result.status === "unsupported") this.log("This firmware does not support the battery request.", "warn");
  }

  /** Процент и зарядка должны быть свежими сами: кольцо не всегда шлёт их само. */
  private startBatteryPolling(): void {
    if (this.batteryTimer) return;
    this.batteryTimer = setInterval(() => void this.refreshBattery(), 10 * 60 * 1000);
  }

  private stopBatteryPolling(): void {
    if (this.batteryTimer) {
      clearInterval(this.batteryTimer);
      this.batteryTimer = null;
    }
  }

  // ── GATT-канал: режим «Игра» (appType 7), пуш 0x73·0x29 (RING_GAME_KEY) ────────────────────
  //
  // Кольцо шлёт кадр 0x29 на каждое касание touch-площадки; если держать палец, кадр
  // повторяется (автоповтор ~150-600 мс). Касания, пришедшие подряд (окно 500 мс),
  // склеиваются в один «залп», и по числу кадров залпа считаем жест:
  // 1 кадр → тап, 2 → дабл тап, 3 → холд, 4 → квад тап (выключить экран очков).
  // 500 мс — стандартная пауза двойного нажатия (Windows GetDoubleClickTime = 500 мс;
  // Android double-tap ~300 мс, X11 400 мс): цепочка до четырёх тапов в неё укладывается,
  // а автоповтор долгого удержания склеивается в один залп. Кадр приходит в любом состоянии
  // телефона: экран выключен, под плеером — GATT не зависит от Android-ввода, в отличие от HID.

  private gameWindow: ReturnType<typeof setTimeout> | null = null;
  private gameCount = 0;

  private onGameKey() {
    this.gameCount++;
    if (this.gameWindow !== null) clearTimeout(this.gameWindow);
    this.gameWindow = setTimeout(() => this.flushGame(), 500);
  }

  /** Выдаёт свёрнутый жест «залпа» кадров 0x29: 1/2/3/4 кадра = тап / дабл / холд / квад. */
  private flushGame() {
    this.gameWindow = null;
    const count = this.gameCount;
    this.gameCount = 0;
    if (!count) return;
    const name = count === 1 ? "tap" : count === 2 ? "double tap" : count === 3 ? "hold" : count === 4 ? "quad tap" : `${count}× tap`;
    this.log(`[GATT] ${name}`, "event");
    this.gestureListeners.forEach(l => l(name));
  }
}

// Что приложение умеет делать с очками — подставляет main.ts (те же каналы, что кнопки на
// главном экране): жесты тач-панелей и экран очков.
export interface RingHost {
  /** Жест тач-панели: 1 тап, 2 дабл тап, 3 холд, 4 отпустить; left — какая дужка. */
  bar?: (g: number, left: boolean) => void;
  /** Экран очков: вкл/выкл (0x11 на правую дужку). */
  screen?: (on: boolean) => void;
}

// Логика жестов — отдельным подписчиком на события контроллера (onGesture/onSleepChange),
// к логу она не привязана: лента может быть хоть пустой, действия выполняются всегда.
// Маппинг (режим «Игра», GATT-залпы 0x29): 1 тап кольца = тап левой дужки, 2 тапа = дабл
// тап левой, 3 тапа = холд левой (3, через 700 мс 4 — очкам нужно «отпустить»), 4 тапа =
// выключить экран очков; касание спящего кольца (touch проснулся) = включить экран.
function wireRingActions(controller: RingController, host: RingHost): void {
  controller.onGesture(g => {
    if (g === "tap") host.bar?.(1, true);
    else if (g === "double tap") host.bar?.(2, true);
    else if (g === "hold") {
      host.bar?.(3, true);
      setTimeout(() => host.bar?.(4, true), 700);
    } else if (g === "quad tap") host.screen?.(false);
  });
  controller.onSleepChange((asleep, first) => {
    if (!asleep && !first) host.screen?.(true); // проснулась touch-микросхема — будим экран
  });
}

// ── Карточка кольца: в Settings (разметка — в index.html, стили — в style.css) ───────────────
//
// Здесь только логика: состояние карточки — из снимка контроллера, лента событий — из своей
// подписки (onLog). Имя/MAC кольца на экран не выводим — кольцо одно, а идентификаторы нужны
// лишь для переподключения.

const stateLabels: Record<ConnectionState, string> = {
  idle: "Idle",
  scanning: "Looking…",
  connecting: "Connecting…",
  bootstrapping: "Setting up…",
  ready: "Connected",
  disconnected: "Lost",
  error: "Error",
};

/**
 * Привязывает карточку в Settings к контроллеру: состояние — из снимка (обновляются только
 * изменившиеся части), лента — отдельной подпиской на строки лога, по одной строке за событие.
 */
function bindRingView(controller: RingController, card: HTMLElement): void {
  const el = {
    state: card.querySelector("#ring-state") as HTMLElement,
    status: card.querySelector("#ring-status") as HTMLElement,
    battery: card.querySelector("#ring-battery") as HTMLElement,
    charging: card.querySelector("#ring-charging") as HTMLElement,
    buttons: card.querySelector("#ring-buttons") as HTMLElement,
    events: card.querySelector("#ring-events") as HTMLElement,
  };
  let lastButtons = "";

  const render = () => {
    const s = controller.getSnapshot();
    el.state.textContent = stateLabels[s.connection];
    const status = s.error ? `${s.statusText} — ${s.error}` : s.statusText;
    if (el.status.textContent !== status) el.status.textContent = status;

    // Батарея: крупный процент и рядом — заряжается ли сейчас.
    const percent = s.batteryPercent !== null ? `${s.batteryPercent}%` : "—";
    if (el.battery.textContent !== percent) el.battery.textContent = percent;
    el.battery.classList.toggle("low", s.batteryPercent !== null && s.batteryPercent <= 20 && s.charging !== true);
    const charging = s.charging === true ? "· Charging" : s.charging === false && s.batteryPercent !== null ? "· Not charging" : "";
    if (el.charging.textContent !== charging) el.charging.textContent = charging;

    // Кнопки: только подключение/отключение — переподключение и запрос батареи автоматические.
    const buttons =
      s.connection === "ready"
        ? `<button id="ring-disconnect" class="ghost">Disconnect</button>`
        : `<button id="ring-connect" class="primary wide">${s.busy ? "Wait…" : "Connect R08"}</button>`;
    if (buttons !== lastButtons) {
      lastButtons = buttons;
      el.buttons.innerHTML = buttons;
      const connect = el.buttons.querySelector("#ring-connect") as HTMLButtonElement | null;
      if (connect) connect.onclick = () => void controller.connect("user");
      const disconnect = el.buttons.querySelector("#ring-disconnect") as HTMLButtonElement | null;
      if (disconnect) disconnect.onclick = () => void controller.disconnect();
    }
  };

  // Лента: подписана на лог напрямую — каждая строка добавляется в DOM сразу, newest сверху,
  // держим 30. Без снимка и таймеров: перерисовка не зависит от кадров WebView, работает и
  // с выключенным экраном (именно поэтому события раньше «пропадали» до включения экрана).
  controller.onLog(l => {
    const row = document.createElement("div");
    row.className = l.tone;
    row.textContent = `${new Date(l.time).toLocaleTimeString()}  ${l.text}`;
    el.events.prepend(row);
    while (el.events.children.length > 30) el.events.lastChild?.remove();
  });

  // Состояние (чип, статус, батарея) меняется редко — перерисовываем сразу, без склейки.
  controller.subscribe(render);
  render();
}

// ── Точка входа (её зовёт main.ts одной строкой) ──────────────────────────────────────────────

export function initRing(appLog: (line: string) => void, host: RingHost = {}): void {
  const controller = new RingController();
  controller.setOuterLog(appLog); // служебные строки — в общий лог
  wireRingActions(controller, host); // действия кольца — своим подписчиком, независимо от лога и карточки
  const card = document.getElementById("ring-card");
  if (card) bindRingView(controller, card);
  void controller.init().then(() => {
    // Автоподключение при старте — всегда, без настройки. Через 15 с, чтобы не мешать
    // стартовому поиску очков (pair.find в ble.ts): два скана одновременно мешают друг другу.
    setTimeout(() => {
      if (controller.getSnapshot().connection === "idle") void controller.connect("auto");
    }, 15000);
  });
}
