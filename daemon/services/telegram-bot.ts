/**
 * ==============================================================================
 * 🤖 OpenPisoWiFi - Telegram Bot Service (Zero-Dependency Long-Polling)
 * ==============================================================================
 * Features:
 *   - 100% Free CGNAT-friendly remote admin via Telegram Bot API.
 *   - No port-forwarding or public IP needed (uses outbound long-polling).
 *   - Security: Restricts commands strictly to the configured TELEGRAM_ADMIN_CHAT_ID.
 *   - Instant push notifications: coin drops, session authorisations, WAN outages.
 *   - Remote management: /sales, /slots, /emptybox, /wan, /help.
 * ==============================================================================
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface TelegramBotConfig {
  token?: string;
  adminChatId?: string;
  locationName?: string;
  eodReportEnabled?: boolean;
  reportTimeZone?: string;
  configFilePath?: string;
}

export interface DailySalesReport {
  date: string;
  totalRevenue: number;
  totalTransactions: number;
  coinRevenue: number;
  coinTransactions: number;
  voucherRevenue: number;
  voucherTransactions: number;
  uniqueCustomers: number;
  uncollectedCashBox: number;
  activeSessions?: number;
  source: 'database' | 'daemon_memory';
}

export interface ShieldAlertSummary {
  type: string;
  severity: string;
  message: string;
  timestamp: number;
}

export interface MachineStatsProvider {
  getTodaySales: () => { totalAmount: number; transactionCount: number };
  getCashBoxAmount: () => number;
  resetCashBox: () => number;
  getSlotsStatus: () => Array<{ id: string; name: string; ip: string; status: string; rssi?: number }>;
  isWanOnline: () => boolean;
  getDailySalesReport?: (dateStr: string) => Promise<DailySalesReport | null>;
  getShieldStatus?: () => {
    stormShieldActive: boolean;
    stormShieldRemainingSec: number;
    counts: { deauthStorms: number; evilTwins: number; coinTampers: number; total: number };
    recentAlerts: ShieldAlertSummary[];
  };
}

export interface TunnelStatusSummary {
  installed: boolean;
  running: boolean;
  enabled: boolean;
  mode: 'quick' | 'named';
  publicUrl: string | null;
  lastError: string | null;
}

export interface TunnelControllerProvider {
  getStatus: () => TunnelStatusSummary;
  start: () => Promise<TunnelStatusSummary>;
  stop: () => Promise<TunnelStatusSummary>;
  restart: () => Promise<TunnelStatusSummary>;
}

export const DEFAULT_LOCAL_LOCATION_NAME = 'Local GPIO Slot';
const DEFAULT_REPORT_TIMEZONE = 'Asia/Manila';
const EOD_MIDNIGHT_WINDOW_MINUTES = 15;
const EOD_CHECK_INTERVAL_MS = 30_000;
const EOD_RETRY_DELAY_MS = 60_000;
const EOD_MAX_RETRIES = 10;

export interface TelegramBotCommand {
  command: string;
  description: string;
}

export const TELEGRAM_BOT_COMMANDS: readonly TelegramBotCommand[] = [
  { command: 'sales', description: "View today's earnings & cash box" },
  { command: 'eod', description: 'Generate End-of-Day sales report' },
  { command: 'slots', description: 'Live status of ESP32 coin slots' },
  { command: 'emptybox', description: 'Reset cash box counter after collecting' },
  { command: 'wan', description: 'Check live internet connectivity status' },
  { command: 'shield', description: 'Check OpenPiso Shield & security alerts' },
  { command: 'tunnel', description: 'View or control Cloudflare Remote Admin Tunnel' },
  { command: 'help', description: 'Show all remote commands' },
];

export function escapeTelegramMarkdown(text: string): string {
  return text.replace(/([_*`\[])/g, '\\$1');
}

export function normalizeLocationName(value?: string | null): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 64);
  return cleaned.length > 0 ? cleaned : null;
}

export function resolveReportTimeZone(preferred?: string | null): string {
  const candidate = (preferred || process.env.EOD_REPORT_TIMEZONE || process.env.TZ || DEFAULT_REPORT_TIMEZONE).trim();
  if (!candidate) return DEFAULT_REPORT_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return candidate;
  } catch {
    return DEFAULT_REPORT_TIMEZONE;
  }
}

export interface ZonedDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  dateStr: string;
}

export function getZonedDateParts(date: Date, timeZone: string): ZonedDateParts {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(date);
  const pick = (type: string) => parseInt(parts.find((p) => p.type === type)?.value || '0', 10) || 0;
  const year = pick('year');
  const month = pick('month');
  const day = pick('day');
  const rawHour = pick('hour');
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = pick('minute');
  const second = pick('second');
  const pad2 = (n: number) => String(n).padStart(2, '0');
  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    dateStr: `${year}-${pad2(month)}-${pad2(day)}`,
  };
}

function shiftDateStr(dateStr: string, deltaDays: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return dateStr;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const shifted = new Date(Date.UTC(y, m - 1, d, 12, 0, 0) + deltaDays * 86_400_000);
  const pad2 = (n: number) => String(n).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
}

export function getPreviousDateStr(dateStr: string): string {
  return shiftDateStr(dateStr, -1);
}

export function getNextDateStr(dateStr: string): string {
  return shiftDateStr(dateStr, 1);
}

export function getZonedMidnightUtcMs(dateStr: string, timeZone: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return Date.now();
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const targetWallUtc = Date.UTC(y, m - 1, d, 0, 0, 0);

  let guess = targetWallUtc;
  for (let i = 0; i < 2; i++) {
    const p = getZonedDateParts(new Date(guess), timeZone);
    const observedWallUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const diff = observedWallUtc - targetWallUtc;
    if (diff === 0) break;
    guess -= diff;
  }
  return guess;
}

export function getMsUntilNextMidnight(now: Date, timeZone: string): number {
  const todayStr = getZonedDateParts(now, timeZone).dateStr;
  const tomorrowStr = getNextDateStr(todayStr);
  const nextMidnightUtc = getZonedMidnightUtcMs(tomorrowStr, timeZone);
  return Math.max(1000, nextMidnightUtc - now.getTime() + 2000);
}

export function formatReportDateLabel(dateStr: string, timeZone: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return dateStr;
  const noonUtc = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0));
  try {
    return new Intl.DateTimeFormat('en-PH', {
      timeZone,
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(noonUtc);
  } catch {
    return dateStr;
  }
}

interface PersistedTelegramConfig {
  token?: string;
  adminChatId?: string;
  locationName?: string;
  eodReportEnabled?: boolean;
  lastEodReportDate?: string | null;
}

interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    from?: { id: number; username?: string; first_name?: string };
    chat?: { id: number | string };
    text?: string;
    date: number;
  };
}

export class TelegramBotService {
  private token: string | null = null;
  private adminChatId: string | null = null;
  private locationName: string | null = null;
  private eodReportEnabled = true;
  private lastEodReportDate: string | null = null;
  private eodInFlightDate: string | null = null;
  private readonly reportTimeZone: string;
  private isPolling = false;
  private lastUpdateId = 0;
  private statsProvider: MachineStatsProvider | null = null;
  private tunnelController: TunnelControllerProvider | null = null;
  private pollAbortController: AbortController | null = null;
  private bootNotifTimer: ReturnType<typeof setTimeout> | null = null;
  private menuSyncTimer: ReturnType<typeof setTimeout> | null = null;
  private tunnelNotifTimer: ReturnType<typeof setTimeout> | null = null;
  private eodMidnightTimer: ReturnType<typeof setTimeout> | null = null;
  private eodCheckInterval: ReturnType<typeof setInterval> | null = null;
  private eodRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingTunnelNotification: { url: string; mode: 'quick' | 'named' } | null = null;
  private readonly configFilePath: string;

  constructor(config?: TelegramBotConfig) {
    this.configFilePath = config?.configFilePath || path.join(process.cwd(), '.telegram-config.json');
    this.reportTimeZone = resolveReportTimeZone(config?.reportTimeZone);
    const saved = this.loadPersistedConfig();
    this.token = config?.token || saved.token || process.env.TELEGRAM_BOT_TOKEN || null;
    this.adminChatId = config?.adminChatId || saved.adminChatId || process.env.TELEGRAM_ADMIN_CHAT_ID || null;
    this.locationName = normalizeLocationName(
      config?.locationName !== undefined
        ? config.locationName
        : saved.locationName ?? process.env.TELEGRAM_LOCATION_NAME ?? null
    );
    const envEod = process.env.TELEGRAM_EOD_REPORT_ENABLED;
    if (typeof config?.eodReportEnabled === 'boolean') {
      this.eodReportEnabled = config.eodReportEnabled;
    } else if (typeof saved.eodReportEnabled === 'boolean') {
      this.eodReportEnabled = saved.eodReportEnabled;
    } else if (envEod !== undefined) {
      this.eodReportEnabled = envEod.trim().toLowerCase() !== 'false';
    } else {
      this.eodReportEnabled = true;
    }
    this.lastEodReportDate = saved.lastEodReportDate || null;
  }

  private loadPersistedConfig(): {
    token: string | null;
    adminChatId: string | null;
    locationName: string | null;
    eodReportEnabled?: boolean;
    lastEodReportDate: string | null;
  } {
    try {
      if (fs.existsSync(this.configFilePath)) {
        const raw = fs.readFileSync(this.configFilePath, 'utf8');
        const parsed = JSON.parse(raw) as PersistedTelegramConfig;
        return {
          token: parsed.token?.trim() || null,
          adminChatId: parsed.adminChatId?.trim() || null,
          locationName: normalizeLocationName(parsed.locationName),
          eodReportEnabled: typeof parsed.eodReportEnabled === 'boolean' ? parsed.eodReportEnabled : undefined,
          lastEodReportDate:
            typeof parsed.lastEodReportDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.lastEodReportDate)
              ? parsed.lastEodReportDate
              : null,
        };
      }
    } catch (err: any) {
      console.warn('[TELEGRAM] Could not read persisted config:', err?.message || err);
    }
    return { token: null, adminChatId: null, locationName: null, lastEodReportDate: null };
  }

  private persistConfig() {
    try {
      const payload = JSON.stringify(
        {
          token: this.token || '',
          adminChatId: this.adminChatId || '',
          locationName: this.locationName || '',
          eodReportEnabled: this.eodReportEnabled,
          lastEodReportDate: this.lastEodReportDate,
          updatedAt: new Date().toISOString(),
        },
        null,
        2
      );
      fs.writeFileSync(this.configFilePath, payload, { mode: 0o600 });
    } catch (err: any) {
      console.warn('[TELEGRAM] Could not persist config to disk:', err?.message || err);
    }
  }

  public getLocationName(fallback: string = DEFAULT_LOCAL_LOCATION_NAME): string {
    return this.locationName || fallback;
  }

  public hasCustomLocationName(): boolean {
    return Boolean(this.locationName);
  }

  public getReportTimeZone(): string {
    return this.reportTimeZone;
  }

  public setStatsProvider(provider: MachineStatsProvider) {
    this.statsProvider = provider;
  }

  public setTunnelController(controller: TunnelControllerProvider) {
    this.tunnelController = controller;
  }

  public async notifyTunnelUrl(url: string, mode: 'quick' | 'named', attempt = 1) {
    if (this.tunnelNotifTimer) {
      clearTimeout(this.tunnelNotifTimer);
      this.tunnelNotifTimer = null;
    }

    if (!this.token || !this.adminChatId || !this.isPolling) {
      this.pendingTunnelNotification = { url, mode };
      return;
    }

    this.pendingTunnelNotification = null;
    const cleanUrl = url.replace(/\/+$/, '');
    const adminUrl = `${cleanUrl}/admin`;
    const modeLabel = mode === 'named' ? 'Named Tunnel' : 'Quick Tunnel (trycloudflare.com)';
    const msg =
      `🌐 *Remote Admin Tunnel Ready*\n\n` +
      `• *Location:* ${escapeTelegramMarkdown(this.getLocationName())}\n` +
      `• *Mode:* ${modeLabel}\n` +
      `• *Admin Panel:* ${adminUrl}\n\n` +
      `🔒 Protected by your Admin PIN. Captive portal & coin APIs are blocked over the tunnel.`;

    const ok = await this.sendNotification(msg, { skipDedupe: true });
    if (ok) {
      console.log(`[TELEGRAM] ✅ Tunnel URL notification delivered (attempt ${attempt}).`);
      return;
    }

    if (attempt < 8 && this.isPolling) {
      this.tunnelNotifTimer = setTimeout(() => {
        void this.notifyTunnelUrl(url, mode, attempt + 1);
      }, 5000);
    }
  }

  public start(options?: { isBoot?: boolean }) {
    if (!this.token || !this.adminChatId) {
      console.log('[TELEGRAM] ℹ️ Bot credentials not configured (TELEGRAM_BOT_TOKEN / TELEGRAM_ADMIN_CHAT_ID). Running in offline/disabled mode.');
      return;
    }

    if (this.isPolling) return;
    this.isPolling = true;
    console.log(`[TELEGRAM] 🚀 Starting long-polling service for admin chat ID: ${this.adminChatId}...`);

    const host = os.hostname();
    const portalIp = process.env.PORTAL_IP || '10.0.0.1';
    const bootLabel = options?.isBoot ? '🟢 *OpenPisoWiFi Machine Booted & Online*' : '🟢 *OpenPisoWiFi Daemon Online*';
    const message =
      `${bootLabel}\n\n` +
      `• *Location:* ${escapeTelegramMarkdown(this.getLocationName())}\n` +
      `• *Host:* \`${host}\`\n` +
      `• *Portal:* http://${portalIp}/\n` +
      `• *EOD Sales Report:* ${this.eodReportEnabled ? `Enabled (12:00 AM ${this.reportTimeZone})` : 'Disabled'}\n` +
      `• *Status:* Active and ready\n\n` +
      `Type /help for remote commands.`;

    this.registerBotCommandsWithRetry();
    this.sendBootNotificationWithRetry(message);
    if (this.eodReportEnabled) {
      this.startEodScheduler();
    }
    if (this.pendingTunnelNotification) {
      const pending = this.pendingTunnelNotification;
      this.pendingTunnelNotification = null;
      void this.notifyTunnelUrl(pending.url, pending.mode);
    }
    this.pollLoop();
  }

  /**
   * Registers the native Telegram command menu (setMyCommands + setChatMenuButton)
   * so commands appear in Telegram's Menu button and "/" autocomplete list.
   */
  public async registerBotCommands(): Promise<boolean> {
    if (!this.token) return false;

    try {
      const setCommandsRes = await fetch(`https://api.telegram.org/bot${this.token}/setMyCommands`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ commands: TELEGRAM_BOT_COMMANDS }),
        signal: AbortSignal.timeout(10000),
      });
      if (!setCommandsRes.ok) return false;

      const data = (await setCommandsRes.json().catch(() => ({}))) as { ok?: boolean };
      if (data.ok === false) return false;

      // Ensure the chat menu button displays the registered commands menu
      try {
        await fetch(`https://api.telegram.org/bot${this.token}/setChatMenuButton`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ menu_button: { type: 'commands' } }),
          signal: AbortSignal.timeout(10000),
        });
      } catch (menuErr: any) {
        console.warn('[TELEGRAM] Could not set chat menu button:', menuErr?.message || menuErr);
      }

      return true;
    } catch (err: any) {
      console.warn('[TELEGRAM] Failed to register bot commands:', err?.message || err);
      return false;
    }
  }

  private registerBotCommandsWithRetry(attempt = 1) {
    if (this.menuSyncTimer) {
      clearTimeout(this.menuSyncTimer);
      this.menuSyncTimer = null;
    }
    if (!this.isPolling || !this.token) return;

    void this.registerBotCommands().then((ok) => {
      if (ok) {
        console.log(`[TELEGRAM] ✅ Registered ${TELEGRAM_BOT_COMMANDS.length} Telegram bot menu commands (attempt ${attempt}).`);
        return;
      }
      if (attempt < 12 && this.isPolling) {
        this.menuSyncTimer = setTimeout(() => {
          this.registerBotCommandsWithRetry(attempt + 1);
        }, 5000);
      }
    });
  }

  private startEodScheduler() {
    this.stopEodScheduler();
    if (!this.isPolling || !this.token || !this.adminChatId || !this.eodReportEnabled) return;

    const scheduleNextMidnightTimer = () => {
      if (this.eodMidnightTimer) {
        clearTimeout(this.eodMidnightTimer);
        this.eodMidnightTimer = null;
      }
      if (!this.isPolling || !this.eodReportEnabled) return;

      const delayMs = getMsUntilNextMidnight(new Date(), this.reportTimeZone);
      const nextFire = new Date(Date.now() + delayMs);
      console.log(`[TELEGRAM] 🕛 Scheduled next 12:00 AM EOD sales report (${this.reportTimeZone}) at ${nextFire.toISOString()}.`);
      this.eodMidnightTimer = setTimeout(() => {
        void this.checkAndRunScheduledEod();
        scheduleNextMidnightTimer();
      }, delayMs);
    };

    scheduleNextMidnightTimer();

    // Periodic wall-clock check protects against Raspberry Pi NTP clock jumps
    this.eodCheckInterval = setInterval(() => {
      void this.checkAndRunScheduledEod();
    }, EOD_CHECK_INTERVAL_MS);

    // Catch up immediately if the daemon booted/restarted inside the 12:00-12:15 AM window
    void this.checkAndRunScheduledEod();
  }

  private stopEodScheduler() {
    if (this.eodMidnightTimer) {
      clearTimeout(this.eodMidnightTimer);
      this.eodMidnightTimer = null;
    }
    if (this.eodCheckInterval) {
      clearInterval(this.eodCheckInterval);
      this.eodCheckInterval = null;
    }
    if (this.eodRetryTimer) {
      clearTimeout(this.eodRetryTimer);
      this.eodRetryTimer = null;
    }
  }

  public async checkAndRunScheduledEod(now: Date = new Date()): Promise<boolean> {
    if (!this.isPolling || !this.token || !this.adminChatId || !this.eodReportEnabled) {
      return false;
    }

    const parts = getZonedDateParts(now, this.reportTimeZone);
    if (parts.hour !== 0 || parts.minute >= EOD_MIDNIGHT_WINDOW_MINUTES) {
      return false;
    }

    const targetDateStr = getPreviousDateStr(parts.dateStr);
    if (this.lastEodReportDate === targetDateStr || this.eodInFlightDate === targetDateStr) {
      return false;
    }

    return this.deliverScheduledEodWithRetry(targetDateStr, 1);
  }

  private async deliverScheduledEodWithRetry(targetDateStr: string, attempt: number): Promise<boolean> {
    if (!this.isPolling || !this.eodReportEnabled || this.lastEodReportDate === targetDateStr) {
      return false;
    }

    if (this.eodRetryTimer) {
      clearTimeout(this.eodRetryTimer);
      this.eodRetryTimer = null;
    }

    this.eodInFlightDate = targetDateStr;
    try {
      const ok = await this.sendEodSalesReport({ dateStr: targetDateStr, isScheduled: true });
      if (ok) {
        console.log(`[TELEGRAM] ✅ 12:00 AM EOD sales report delivered for ${targetDateStr} (attempt ${attempt}).`);
        return true;
      }

      if (attempt < EOD_MAX_RETRIES && this.isPolling && this.eodReportEnabled) {
        console.log(`[TELEGRAM] ⏳ EOD report for ${targetDateStr} deferred (retry ${attempt}/${EOD_MAX_RETRIES} in 60s)...`);
        this.eodRetryTimer = setTimeout(() => {
          void this.deliverScheduledEodWithRetry(targetDateStr, attempt + 1);
        }, EOD_RETRY_DELAY_MS);
      }
      return false;
    } finally {
      if (this.eodInFlightDate === targetDateStr) {
        this.eodInFlightDate = null;
      }
    }
  }

  /**
   * Retries delivering the startup/boot notification if the machine booted
   * before WAN/router internet connectivity became ready (up to ~60s).
   */
  private sendBootNotificationWithRetry(markdownText: string, attempt = 1) {
    if (this.bootNotifTimer) {
      clearTimeout(this.bootNotifTimer);
      this.bootNotifTimer = null;
    }
    if (this.tunnelNotifTimer) {
      clearTimeout(this.tunnelNotifTimer);
      this.tunnelNotifTimer = null;
    }
    if (!this.isPolling || !this.token || !this.adminChatId) return;

    this.sendNotification(markdownText, { skipDedupe: true }).then((ok) => {
      if (ok) {
        console.log(`[TELEGRAM] ✅ Startup notification delivered (attempt ${attempt}).`);
        return;
      }
      if (attempt < 12 && this.isPolling) {
        console.log(`[TELEGRAM] ⏳ Startup notification deferred (WAN not ready, retry ${attempt}/12 in 5s)...`);
        this.bootNotifTimer = setTimeout(() => {
          this.sendBootNotificationWithRetry(markdownText, attempt + 1);
        }, 5000);
      }
    });
  }

  public stop() {
    this.isPolling = false;
    this.stopEodScheduler();
    if (this.bootNotifTimer) {
      clearTimeout(this.bootNotifTimer);
      this.bootNotifTimer = null;
    }
    if (this.menuSyncTimer) {
      clearTimeout(this.menuSyncTimer);
      this.menuSyncTimer = null;
    }
    if (this.tunnelNotifTimer) {
      clearTimeout(this.tunnelNotifTimer);
      this.tunnelNotifTimer = null;
    }
    if (this.pollAbortController) {
      this.pollAbortController.abort();
      this.pollAbortController = null;
    }
  }

  public updateConfig(
    token?: string | null,
    adminChatId?: string | null,
    options?: { isBoot?: boolean; locationName?: string | null; eodReportEnabled?: boolean }
  ) {
    const prevToken = this.token;
    const prevChatId = this.adminChatId;

    if (token !== undefined) this.token = token ? token.trim() : null;
    if (adminChatId !== undefined) this.adminChatId = adminChatId ? adminChatId.trim() : null;
    if (options?.locationName !== undefined) {
      this.locationName = normalizeLocationName(options.locationName);
    }
    if (typeof options?.eodReportEnabled === 'boolean') {
      this.eodReportEnabled = options.eodReportEnabled;
    }

    this.persistConfig();

    const credentialsChanged = prevToken !== this.token || prevChatId !== this.adminChatId;

    if (!this.token || !this.adminChatId) {
      if (this.isPolling) {
        this.stop();
      }
      return;
    }

    if (credentialsChanged || !this.isPolling) {
      if (this.isPolling) {
        this.stop();
      }
      this.start({ isBoot: options?.isBoot });
      return;
    }

    // Credentials unchanged & already polling: apply EOD scheduler toggle without restarting polling
    if (this.eodReportEnabled) {
      this.startEodScheduler();
    } else {
      this.stopEodScheduler();
    }
  }

  public getStatus() {
    const nextEodReportAt =
      this.token && this.adminChatId && this.eodReportEnabled
        ? new Date(Date.now() + getMsUntilNextMidnight(new Date(), this.reportTimeZone)).toISOString()
        : null;

    return {
      configured: Boolean(this.token && this.adminChatId),
      hasToken: Boolean(this.token),
      tokenMasked: this.token
        ? (this.token.length > 10 ? `${this.token.slice(0, 6)}...${this.token.slice(-4)}` : '******')
        : null,
      adminChatId: this.adminChatId || '',
      locationName: this.locationName || '',
      effectiveLocationName: this.getLocationName(),
      eodReportEnabled: this.eodReportEnabled,
      lastEodReportDate: this.lastEodReportDate,
      reportTimeZone: this.reportTimeZone,
      nextEodReportAt,
      isPolling: this.isPolling,
    };
  }

  private sentHistory = new Map<string, number>();

  private isDuplicate(key: string, cooldownMs: number): boolean {
    const now = Date.now();
    const lastSent = this.sentHistory.get(key);
    if (lastSent && now - lastSent < cooldownMs) {
      return true;
    }
    this.sentHistory.set(key, now);
    // Cleanup old entries
    if (this.sentHistory.size > 200) {
      for (const [k, time] of this.sentHistory.entries()) {
        if (now - time > 3600000) {
          this.sentHistory.delete(k);
        }
      }
    }
    return false;
  }

  public async sendNotification(
    markdownText: string,
    options?: { dedupeKey?: string; cooldownMs?: number; skipDedupe?: boolean }
  ): Promise<boolean> {
    if (!this.token || !this.adminChatId) return false;

    const dedupeKey = options?.dedupeKey || `msg:${markdownText}`;
    const cooldown = options?.cooldownMs ?? 20000; // 20s cooldown for identical messages

    if (!options?.skipDedupe && this.isDuplicate(dedupeKey, cooldown)) {
      console.log(`[TELEGRAM] ⏳ Suppressed duplicate notification within ${cooldown / 1000}s cooldown.`);
      return false;
    }

    try {
      const url = `https://api.telegram.org/bot${this.token}/sendMessage`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: this.adminChatId,
          text: markdownText,
          parse_mode: 'Markdown',
        }),
      });
      return res.ok;
    } catch (err: any) {
      console.error('[TELEGRAM] ❌ Failed to send notification:', err?.message || err);
      return false;
    }
  }

  // --- Real-Time Push Triggers ---

  public notifyCoinInserted(slotName: string, amount: number, pendingTotal: number) {
    this.sendNotification(
      `🪙 *Coin Inserted!*\n` +
      `• *Location:* ${escapeTelegramMarkdown(slotName)}\n` +
      `• *Drop:* +₱${amount.toFixed(2)}\n` +
      `• *Current Balance:* ₱${pendingTotal.toFixed(2)}`
    );
  }

  public notifySessionAuthorized(slotName: string, amount: number, durationMinutes: number, mac: string) {
    const normalizedMac = mac.toLowerCase();

    // Safety Gate: If duration represents an unlimited/whitelisted session (e.g. 1 year / 8760h),
    // redirect to VIP notification instead of presenting as a paid coinslot session!
    if (durationMinutes >= 500000) {
      this.notifyVipConnected(mac);
      return;
    }

    const dedupeKey = `session:${normalizedMac}`;
    if (this.isDuplicate(dedupeKey, 2 * 60 * 1000)) {
      console.log(`[TELEGRAM] ⏳ Suppressed duplicate session notification for ${mac}`);
      return;
    }

    const hours = Math.floor(durationMinutes / 60);
    const mins = durationMinutes % 60;
    const timeStr = hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;

    this.sendNotification(
      `📶 *New Wi-Fi Session Started*\n` +
      `• *Location:* ${escapeTelegramMarkdown(slotName)}\n` +
      `• *Paid:* ₱${amount.toFixed(2)}\n` +
      `• *Duration:* ${timeStr}\n` +
      `• *Client MAC:* \`${mac}\``,
      { dedupeKey, cooldownMs: 2 * 60 * 1000 }
    );
  }

  public async sendEodSalesReport(options?: {
    dateStr?: string;
    period?: 'today' | 'yesterday';
    isScheduled?: boolean;
  }): Promise<boolean> {
    if (!this.token || !this.adminChatId) return false;

    const todayStr = getZonedDateParts(new Date(), this.reportTimeZone).dateStr;
    const targetDateStr =
      options?.dateStr && /^\d{4}-\d{2}-\d{2}$/.test(options.dateStr)
        ? options.dateStr
        : options?.period === 'yesterday' || options?.isScheduled
          ? getPreviousDateStr(todayStr)
          : todayStr;

    let report: DailySalesReport | null = null;
    if (this.statsProvider?.getDailySalesReport) {
      try {
        report = await this.statsProvider.getDailySalesReport(targetDateStr);
      } catch (err: any) {
        console.warn('[TELEGRAM] Daily sales report provider failed:', err?.message || err);
      }
    }

    if (!report && this.statsProvider) {
      const fallbackSales = this.statsProvider.getTodaySales();
      report = {
        date: targetDateStr,
        totalRevenue: fallbackSales.totalAmount,
        totalTransactions: fallbackSales.transactionCount,
        coinRevenue: fallbackSales.totalAmount,
        coinTransactions: fallbackSales.transactionCount,
        voucherRevenue: 0,
        voucherTransactions: 0,
        uniqueCustomers: 0,
        uncollectedCashBox: this.statsProvider.getCashBoxAmount(),
        source: 'daemon_memory',
      };
    }

    if (!report) {
      return this.sendNotification('⚠️ Unable to generate EOD sales report: telemetry provider not initialized.', {
        skipDedupe: true,
      });
    }

    const dateLabel = formatReportDateLabel(report.date, this.reportTimeZone);
    const header = options?.isScheduled
      ? '🌙 *End-of-Day Sales Report (12:00 AM)*'
      : '📊 *End-of-Day Sales Report*';

    const lines = [
      header,
      '',
      `• *Location:* ${escapeTelegramMarkdown(this.getLocationName())}`,
      `• *Date:* ${escapeTelegramMarkdown(dateLabel)}`,
      `• *Total Sales:* ₱${report.totalRevenue.toFixed(2)}`,
      `• *Transactions:* ${report.totalTransactions}`,
    ];

    if (report.source === 'database') {
      lines.push(
        `• *Coin Sales:* ₱${report.coinRevenue.toFixed(2)} (${report.coinTransactions} tx)`,
        `• *Voucher Sales:* ₱${report.voucherRevenue.toFixed(2)} (${report.voucherTransactions} tx)`,
        `• *Unique Devices:* ${report.uniqueCustomers}`
      );
    }

    lines.push(`• *Cash in Box:* ₱${report.uncollectedCashBox.toFixed(2)}`);

    if (typeof report.activeSessions === 'number') {
      lines.push(`• *Active Sessions:* ${report.activeSessions}`);
    }

    if (report.source === 'daemon_memory') {
      lines.push('', 'ℹ️ _Generated from daemon memory (portal database unreachable)._');
    }

    const ok = await this.sendNotification(lines.join('\n'), {
      dedupeKey: options?.isScheduled ? `eod:${targetDateStr}` : undefined,
      cooldownMs: options?.isScheduled ? 6 * 60 * 60 * 1000 : undefined,
      skipDedupe: !options?.isScheduled,
    });

    if (ok && options?.isScheduled) {
      this.lastEodReportDate = targetDateStr;
      this.persistConfig();
    }

    return ok;
  }

  public notifyVipConnected(mac: string, deviceName?: string, notes?: string) {
    const normalizedMac = mac.toLowerCase();
    const dedupeKey = `vip:${normalizedMac}`;

    // Suppress repeated VIP notifications within 30 minutes for the same device
    if (this.isDuplicate(dedupeKey, 30 * 60 * 1000)) {
      return;
    }

    const nameLine = deviceName ? `• *Device:* ${deviceName}\n` : '';
    const notesLine = notes ? `• *Notes:* ${notes}\n` : '';

    this.sendNotification(
      `👑 *VIP / Whitelisted Device Online*\n` +
      `• *Status:* Unlimited Access (Whitelisted)\n` +
      nameLine +
      notesLine +
      `• *Client MAC:* \`${mac}\``,
      { dedupeKey, cooldownMs: 30 * 60 * 1000 }
    );
  }

  public notifyWanStatus(isOnline: boolean) {
    const dedupeKey = `wan:${isOnline ? 'online' : 'offline'}`;
    if (this.isDuplicate(dedupeKey, 60 * 1000)) {
      return;
    }

    if (isOnline) {
      this.sendNotification('🌐 *WAN Recovered*\nInternet connection has been restored.', {
        dedupeKey,
        cooldownMs: 60 * 1000,
      });
    } else {
      this.sendNotification('⚠️ *WAN Outage Alert!*\nInternet connection is DOWN. Coinslots have been inhibited.', {
        dedupeKey,
        cooldownMs: 60 * 1000,
      });
    }
  }

  public notifySlotRegistered(slotId: string, slotName: string, ip: string) {
    this.sendNotification(
      `🔌 *Coinslot Satellite Online*\n` +
      `• *ID:* \`${escapeTelegramMarkdown(slotId)}\`\n` +
      `• *Name:* ${escapeTelegramMarkdown(slotName)}\n` +
      `• *IP:* \`${escapeTelegramMarkdown(ip)}\``
    );
  }

  public notifySecurityAlert(
    type: string,
    severity: 'high' | 'medium' | 'low',
    details: string | Record<string, unknown>,
    cooldownMs = 60000
  ): Promise<boolean> {
    const icon = severity === 'high' ? '🚨' : severity === 'medium' ? '⚠️' : 'ℹ️';
    let detailStr = '';
    let identifier = '';

    if (typeof details === 'string') {
      detailStr = escapeTelegramMarkdown(details);
      identifier = details.slice(0, 64);
    } else if (details && typeof details === 'object') {
      const lines: string[] = [];
      for (const [k, v] of Object.entries(details)) {
        if (v === undefined || v === null || v === '') continue;
        const safeKey = escapeTelegramMarkdown(k);
        const safeVal = escapeTelegramMarkdown(String(v));
        lines.push(`• *${safeKey}:* ${safeVal}`);
      }
      detailStr = lines.join('\n');
      identifier = String(details.bssid || details.mac || details.ssid || details.message || '');
    }

    const dedupeKey = `shield:${type}:${severity}:${identifier}`;
    const headerType = escapeTelegramMarkdown(type.toUpperCase());
    const text =
      `${icon} *OpenPiso Shield Alert*\n` +
      `• *Type:* \`${headerType}\`\n` +
      `• *Severity:* *${severity.toUpperCase()}*\n` +
      (detailStr ? (typeof details === 'string' ? `• *Details:* ${detailStr}` : detailStr) : '');

    return this.sendNotification(text, { dedupeKey, cooldownMs });
  }

  // --- Inbound Long-Polling Engine ---

  private async pollLoop() {
    while (this.isPolling) {
      try {
        this.pollAbortController = new AbortController();
        const timeoutMs = 25000;
        const url = `https://api.telegram.org/bot${this.token}/getUpdates?offset=${this.lastUpdateId + 1}&timeout=20`;

        const res = await fetch(url, {
          signal: this.pollAbortController.signal,
        });

        if (!res.ok) {
          await new Promise((r) => setTimeout(r, 5000));
          continue;
        }

        const data = await res.json() as { ok: boolean; result: TelegramUpdate[] };
        if (data.ok && Array.isArray(data.result)) {
          for (const update of data.result) {
            this.lastUpdateId = Math.max(this.lastUpdateId, update.update_id);
            await this.handleUpdate(update);
          }
        }
      } catch (err: any) {
        if (err.name !== 'AbortError') {
          // Pause briefly on network drop
          await new Promise((r) => setTimeout(r, 5000));
        }
      }
    }
  }

  private async handleUpdate(update: TelegramUpdate) {
    if (!update.message || !update.message.text) return;

    const senderChatId = String(update.message.chat?.id);
    const text = update.message.text.trim();

    // Security Gate: Reject messages from unauthorized senders
    if (this.adminChatId && senderChatId !== this.adminChatId) {
      console.warn(`[TELEGRAM] 🛑 Ignored command from unauthorized chat: ${senderChatId}`);
      return;
    }

    const command = (text.split(' ')[0] || '').toLowerCase().split('@')[0] || '';

    switch (command) {
      case '/start':
      case '/help':
        await this.handleHelpCommand();
        break;

      case '/sales':
        await this.handleSalesCommand();
        break;

      case '/eod': {
        const arg = (text.split(/\s+/)[1] || '').trim().toLowerCase();
        if (arg === 'yesterday') {
          await this.sendEodSalesReport({ period: 'yesterday', isScheduled: false });
        } else if (/^\d{4}-\d{2}-\d{2}$/.test(arg)) {
          await this.sendEodSalesReport({ dateStr: arg, isScheduled: false });
        } else {
          await this.sendEodSalesReport({ period: 'today', isScheduled: false });
        }
        break;
      }

      case '/slots':
        await this.handleSlotsCommand();
        break;

      case '/emptybox':
        await this.handleEmptyBoxCommand();
        break;

      case '/wan':
        await this.handleWanCommand();
        break;

      case '/shield':
        await this.handleShieldCommand();
        break;

      case '/tunnel': {
        const arg = (text.split(/\s+/)[1] || '').toLowerCase();
        await this.handleTunnelCommand(arg);
        break;
      }

      default:
        // Ignore non-command messages
        break;
    }
  }

  private async handleHelpCommand() {
    const msg =
      '🤖 *OpenPisoWiFi Remote Commands*\n\n' +
      '• /sales — View today\'s total earnings & cash box\n' +
      '• /eod — Generate End-of-Day sales report (`yesterday` or `YYYY-MM-DD`)\n' +
      '• /slots — Live status of all ESP32 coin slots\n' +
      '• /emptybox — Reset cash box counter after collecting\n' +
      '• /wan — Check live internet connectivity status\n' +
      '• /shield — Check OpenPiso Shield & security alerts\n' +
      '• /tunnel — View or control Cloudflare Remote Admin Tunnel (`start|stop|restart`)\n' +
      '• /help — Display this command menu';
    await this.sendNotification(msg, { skipDedupe: true });
  }

  private async handleSalesCommand() {
    if (!this.statsProvider) {
      await this.sendNotification('⚠️ Telemetry provider not initialized.');
      return;
    }

    const todayStr = getZonedDateParts(new Date(), this.reportTimeZone).dateStr;
    let dbReport: DailySalesReport | null = null;
    if (this.statsProvider.getDailySalesReport) {
      try {
        dbReport = await this.statsProvider.getDailySalesReport(todayStr);
      } catch {}
    }

    const today = dbReport
      ? { totalAmount: dbReport.totalRevenue, transactionCount: dbReport.totalTransactions }
      : this.statsProvider.getTodaySales();
    const cashBox = dbReport ? dbReport.uncollectedCashBox : this.statsProvider.getCashBoxAmount();

    const lines = [
      '📊 *Sales Summary*',
      '',
      `• *Location:* ${escapeTelegramMarkdown(this.getLocationName())}`,
      `• *Today's Income:* ₱${today.totalAmount.toFixed(2)}`,
      `• *Transactions:* ${today.transactionCount}`,
    ];
    if (dbReport && dbReport.source === 'database') {
      lines.push(
        `• *Coin / Voucher:* ₱${dbReport.coinRevenue.toFixed(2)} / ₱${dbReport.voucherRevenue.toFixed(2)}`
      );
    }
    lines.push(
      `• *Current Cash in Box:* ₱${cashBox.toFixed(2)}`,
      `• *Last Updated:* ${new Date().toLocaleTimeString('en-PH', { timeZone: this.reportTimeZone })}`
    );

    await this.sendNotification(lines.join('\n'), { skipDedupe: true });
  }

  private async handleSlotsCommand() {
    if (!this.statsProvider) return;

    const slots = this.statsProvider.getSlotsStatus();
    if (slots.length === 0) {
      await this.sendNotification('ℹ️ No ESP32 satellite coinslots currently registered.');
      return;
    }

    let msg = '🪙 *Registered Coinslots:*\n\n';
    for (const s of slots) {
      const icon = s.status === 'unlocked' ? '🔓' : '🟢';
      const rssi = s.rssi ? ` (${s.rssi} dBm)` : '';
      msg += `${icon} *${s.name}* (\`${s.id}\`)\n   IP: \`${s.ip}\`${rssi} | Status: *${s.status}*\n\n`;
    }

    await this.sendNotification(msg);
  }

  private async handleEmptyBoxCommand() {
    if (!this.statsProvider) return;

    const collected = this.statsProvider.resetCashBox();
    const msg =
      '💰 *Cash Box Collected!*\n\n' +
      `• *Collected Amount:* ₱${collected.toFixed(2)}\n` +
      `• *Cash Box Reset To:* ₱0.00\n` +
      `• *Timestamp:* ${new Date().toLocaleString('en-PH')}`;
    await this.sendNotification(msg);
  }

  private async handleWanCommand() {
    if (!this.statsProvider) return;

    const online = this.statsProvider.isWanOnline();
    const status = online ? '🟢 Online (Operational)' : '🔴 Offline (Disconnected)';
    await this.sendNotification(`🌐 *WAN Status:* ${status}`);
  }

  private async handleShieldCommand() {
    if (!this.statsProvider?.getShieldStatus) {
      await this.sendNotification('🛡️ *OpenPiso Shield:* Telemetry not initialized.');
      return;
    }

    const shield = this.statsProvider.getShieldStatus();
    const stormText = shield.stormShieldActive
      ? `🔴 ENGAGED (${shield.stormShieldRemainingSec}s remaining)`
      : '🟢 Armed (Standby)';

    let msg =
      '🛡️ *OpenPiso Shield Status*\n\n' +
      `• *Storm Shield:* ${stormText}\n` +
      `• *Deauth Storms:* ${shield.counts.deauthStorms}\n` +
      `• *Evil Twins:* ${shield.counts.evilTwins}\n` +
      `• *Coin Tampers:* ${shield.counts.coinTampers}\n` +
      `• *Total Alerts:* ${shield.counts.total}`;

    if (shield.recentAlerts.length > 0) {
      msg += '\n\n*Recent Alerts:*\n';
      for (const a of shield.recentAlerts.slice(0, 3)) {
        const timeStr = new Date(a.timestamp).toLocaleTimeString('en-PH');
        msg += `• [${escapeTelegramMarkdown(a.severity.toUpperCase())}] \`${escapeTelegramMarkdown(a.type)}\`: ${escapeTelegramMarkdown(a.message)} (${timeStr})\n`;
      }
    }

    await this.sendNotification(msg, { skipDedupe: true });
  }

  private async handleTunnelCommand(arg: string) {
    if (!this.tunnelController) {
      await this.sendNotification('🌐 *Cloudflare Tunnel:* Service not initialized.');
      return;
    }

    if (arg === 'start') {
      const st = await this.tunnelController.start();
      if (!st.installed) {
        await this.sendNotification('⚠️ `cloudflared` binary is not installed on this machine.');
        return;
      }
      await this.sendNotification(
        st.publicUrl
          ? `🟢 *Tunnel Started*\n• *Admin Panel:* ${st.publicUrl.replace(/\/+$/, '')}/admin`
          : '⏳ *Cloudflare Tunnel starting...* You will receive the Admin URL shortly.'
      );
      return;
    }

    if (arg === 'stop') {
      await this.tunnelController.stop();
      await this.sendNotification('🛑 *Cloudflare Tunnel stopped.*');
      return;
    }

    if (arg === 'restart') {
      await this.tunnelController.restart();
      await this.sendNotification('🔄 *Cloudflare Tunnel restarting...* A new URL will be sent shortly.');
      return;
    }

    const st = this.tunnelController.getStatus();
    const stateLabel = !st.installed
      ? '⚠️ Not Installed (`cloudflared` missing)'
      : st.running
        ? '🟢 Running'
        : '🔴 Stopped';
    const adminUrl = st.publicUrl ? `${st.publicUrl.replace(/\/+$/, '')}/admin` : 'Not available yet';
    const msg =
      `🌐 *Cloudflare Tunnel Status*\n\n` +
      `• *Status:* ${stateLabel}\n` +
      `• *Mode:* ${st.mode === 'named' ? 'Named Tunnel' : 'Quick Tunnel (trycloudflare.com)'}\n` +
      `• *Auto-start:* ${st.enabled ? 'Enabled' : 'Disabled'}\n` +
      `• *Admin URL:* ${adminUrl}\n` +
      (st.lastError ? `• *Last Error:* ${escapeTelegramMarkdown(st.lastError)}\n` : '') +
      `\nCommands: \`/tunnel start\`, \`/tunnel stop\`, \`/tunnel restart\``;
    await this.sendNotification(msg, { skipDedupe: true });
  }
}
