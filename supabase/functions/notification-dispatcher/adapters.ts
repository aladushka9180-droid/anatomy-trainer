import { renderPostcardPng, type PostcardModel, type PostcardRow } from "./postcard.ts";

export const notificationChannels = ["telegram", "email", "sms", "max", "push"] as const;
export type NotificationChannel = typeof notificationChannels[number];

type NotificationBase = {
  outbox_id: string;
  lock_token: string;
  event_key: string;
  organization_id: string;
  performer_id: string;
  channel: NotificationChannel;
  audience: "provider" | "client";
  attempt_no: number;
  destination: Record<string, unknown> | null;
  message_payload: Record<string, unknown>;
};
export type NotificationJob = NotificationBase & (
  { booking_id:string; group_participant_id?:never; subject_kind?:"booking";
    kind:"booking_created"|"booking_confirmed"|"booking_confirmation_request"|"booking_rescheduled"|"booking_cancelled"|"booking_reminder" }
  | { booking_id:null; group_participant_id:string; subject_kind:"group_participant"; kind:"group_reminder" }
);

export type DeliveryResult = {
  ok: boolean;
  providerMessageId?: string;
  deliveryState?: "sent" | "delivered";
  deliveredAt?: string;
  receiptSource?: string;
  errorCode?: string;
  errorMessage?: string;
  retryable?: boolean;
  retryAfterSeconds?: number;
  transport?: "photo" | "text";
};

type GatewayConfiguration = { url: string; token: string; sender?: string };
export type AdapterConfiguration = {
  telegram?: { token: string; fallbackChatId?: string; fallbackPerformerId?: string };
  email?: GatewayConfiguration;
  sms?: GatewayConfiguration;
  max?: GatewayConfiguration;
  push?: GatewayConfiguration;
};

function env(name: string): string {
  return Deno.env.get(name)?.trim() || "";
}

function gateway(prefix: string): GatewayConfiguration | undefined {
  const url = env(`${prefix}_PROVIDER_URL`);
  const token = env(`${prefix}_PROVIDER_TOKEN`);
  if (!url || !token) return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return undefined;
  } catch {
    return undefined;
  }
  return { url, token, sender: env(`${prefix}_SENDER`) || undefined };
}

export function loadAdapterConfiguration(): AdapterConfiguration {
  const telegramToken = env("TELEGRAM_BOT_TOKEN");
  return {
    telegram: telegramToken ? {
      token: telegramToken,
      fallbackChatId: env("TELEGRAM_CHAT_ID") || undefined,
      fallbackPerformerId: env("TELEGRAM_PERFORMER_ID") || undefined,
    } : undefined,
    email: gateway("EMAIL"),
    sms: gateway("SMS"),
    max: gateway("MAX"),
    push: gateway("PUSH"),
  };
}

export function configuredChannels(configuration: AdapterConfiguration): NotificationChannel[] {
  return notificationChannels.filter(channel => Boolean(configuration[channel]));
}

function escapeTelegramHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>]/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;",
  })[character] || character);
}

function dateText(value: unknown): string {
  const source = String(value || "");
  const parts = source.split("-");
  return parts.length === 3 ? `${parts[2]}.${parts[1]}.${parts[0]}` : source;
}

function eventTitle(job: NotificationJob): string {
  if (job.audience === "provider" && job.kind === "booking_created") return "Новая запись";
  return ({
    booking_created: "Запись создана",
    booking_confirmed: "Запись подтверждена",
    booking_confirmation_request: "Подтвердите посещение",
    booking_rescheduled: "Запись перенесена",
    booking_cancelled: "Запись отменена",
    booking_reminder: "Напоминание о записи",
    group_reminder: "Напоминание о групповом занятии",
  } as const)[job.kind];
}

function plainMessage(job: NotificationJob): { subject: string; text: string } {
  const payload = job.message_payload || {};
  const subject = eventTitle(job);
  const lines = [subject, ""];
  if (job.audience === "provider") {
    lines.push(`Клиент: ${String(payload.client_name || "Клиент")}`);
    if (payload.client_phone) lines.push(`Телефон: ${String(payload.client_phone)}`);
  }
  lines.push(`Услуга: ${String(payload.service_name || "Услуга")}`);
  const display = visitDisplay(job);
  lines.push(`Дата: ${display.date}`);
  lines.push(`Время: ${display.time}`);
  lines.push(`Исполнитель: ${String(payload.performer_name || "Специалист")}`);
  if (payload.booking_code) lines.push(`Код: ${String(payload.booking_code)}`);
  if (job.kind === "booking_confirmation_request") {
    lines.push("", "Пожалуйста, подтвердите, что придёте, на странице управления записью.");
  }
  return { subject, text: lines.join("\n") };
}

function telegramMessage(job: NotificationJob): string {
  const message = plainMessage(job);
  const [title, ...lines] = message.text.split("\n");
  return [`<b>${escapeTelegramHtml(title)}</b>`, ...lines.map(escapeTelegramHtml)].join("\n");
}

export type TelegramLinks = { manageUrl?: string; contactUrl?: string };
export type TelegramButton = { text: string; url: string };

export const DEFAULT_VISIT_ADDRESS = "Ижевск, ул. Карла Маркса, 304б";
const PROVIDER_CABINET_URL = "https://aladushka9180-droid.github.io/anatomy-trainer/minuta-online-booking/provider.html";

function clippedTelegramText(value: unknown, limit: number): string {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

function safeTelegramLink(value: unknown): string {
  const raw = String(value ?? "").trim();
  if (!raw || raw.length > 256) return "";
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || url.href.length > 256) return "";
    return url.href;
  } catch {
    return "";
  }
}

export function reminderAddress(payload: Record<string, unknown>): string {
  return clippedTelegramText(payload.address, 140) || DEFAULT_VISIT_ADDRESS;
}

export function reminderPostcard(job: NotificationJob): PostcardModel {
  const payload = job.message_payload || {};
  const provider = job.audience === "provider";
  const rows: PostcardRow[] = [];
  if (provider) {
    rows.push({ label: "Клиент", value: clippedTelegramText(payload.client_name, 60) || "Клиент" });
    const phone = clippedTelegramText(payload.client_phone, 40);
    if (phone) rows.push({ label: "Телефон", value: phone });
  } else {
    rows.push({ label: "Мастер", value: clippedTelegramText(payload.performer_name, 60) || "Специалист" });
    rows.push({ label: "Адрес", value: reminderAddress(payload) });
  }
  const { date, time } = visitDisplay(job);
  return {
    badge: provider ? "Скоро визит" : "Ждём вас",
    title: "Напоминание о записи",
    service: clippedTelegramText(payload.service_name, 120) || "Услуга",
    rows,
    date,
    time,
  };
}

function reminderShortDate(value: unknown): string {
  const full = dateText(value);
  const parts = full.split(".");
  return parts.length === 3 ? `${parts[0]}.${parts[1]}` : clippedTelegramText(full, 24);
}

const REMINDER_TIME_ZONE = "Europe/Samara";
const REMINDER_MONTHS = [
  "января", "февраля", "марта", "апреля", "мая", "июня",
  "июля", "августа", "сентября", "октября", "ноября", "декабря",
];
const REMINDER_WEEKDAYS = ["воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"];

export type ReminderTextOptions = { links?: TelegramLinks; now?: Date };
type ReminderDay = { stamp: string; label: string };
type ZoneClock = { stamp: string; time: string };

function reminderDay(value: unknown): ReminderDay | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? "").trim());
  if (!match) return null;
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return {
    stamp: `${match[1]}-${match[2]}-${match[3]}`,
    label: `${day} ${REMINDER_MONTHS[month - 1]} (${REMINDER_WEEKDAYS[date.getUTCDay()]})`,
  };
}

function shiftStamp(stamp: string, days: number): string {
  const [year, month, day] = stamp.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

function zoneClock(date: Date, timeZone: string): ZoneClock {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  const pick = (type: string) => parts.find(part => part.type === type)?.value || "";
  return { stamp: `${pick("year")}-${pick("month")}-${pick("day")}`, time: `${pick("hour")}:${pick("minute")}` };
}

function visitDisplay(job: NotificationJob) {
  const payload = job.message_payload || {};
  let date = clippedTelegramText(dateText(payload.booking_date), 24);
  let time = clippedTelegramText(String(payload.booking_time || "").slice(0, 5), 12);
  if (job.audience === "client") {
    const rawTime = String(payload.booking_time || "").slice(0, 5);
    const day = reminderDay(payload.booking_date);
    const clientZone = reminderClientTimeZone(payload);
    const visitInstant = day && /^\d{2}:\d{2}$/.test(rawTime)
      ? zonedWallInstant(day.stamp, rawTime, visitZone(payload)) : null;
    if (visitInstant && clientZone && clientZone !== visitZone(payload)) {
      const clientClock = zoneClock(visitInstant, clientZone);
      const [year, month, dayOfMonth] = clientClock.stamp.split("-");
      date = `${dayOfMonth}.${month}.${year}`;
      time = clientClock.time;
    }
  }
  return {date, time};
}

function visitZone(payload: Record<string, unknown>): string {
  return validZone(payload.location_timezone) || REMINDER_TIME_ZONE;
}
function reminderClientTimeZone(payload: Record<string, unknown>): string {
  return validZone(payload.client_timezone);
}
function validZone(value: unknown): string {
  const raw = String(value ?? "").trim();
  if (!raw || raw.length > 64 || !/^[A-Za-z][A-Za-z0-9_+.-]*(\/[A-Za-z0-9_+.-]+)*$/.test(raw)) return "";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: raw });
    return raw;
  } catch {
    return "";
  }
}

function zoneOffsetMs(instant: number, timeZone: string): number {
  const clock = zoneClock(new Date(instant), timeZone);
  const wall = Date.parse(`${clock.stamp}T${clock.time}:00Z`);
  return wall - Math.floor(instant / 60000) * 60000;
}

// Branch local wall time from the booking → the exact UTC instant of the visit.
function zonedWallInstant(stamp: string, time: string, timeZone: string): Date | null {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(stamp);
  const clock = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!day || !clock) return null;
  const wall = Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3]), Number(clock[1]), Number(clock[2]));
  // Same fold policy as PostgreSQL. A missing wall time must not be shifted silently.
  for (const probe of [wall + 86400000, wall - 86400000]) {
    const instant = new Date(wall - zoneOffsetMs(probe, timeZone));
    const local = zoneClock(instant, timeZone);
    if (local.stamp === stamp && local.time === time.padStart(5, "0")) return instant;
  }
  return null;
}

function reminderRelativeDay(stamp: string, today: string): string {
  if (stamp === today) return "сегодня";
  return stamp === shiftStamp(today, 1) ? "завтра" : "";
}

function reminderWhenText(job: NotificationJob, now: Date): string {
  const payload = job.message_payload || {};
  const time = clippedTelegramText(String(payload.booking_time || "").slice(0, 5), 12);
  const day = reminderDay(payload.booking_date);
  const label = day ? day.label : reminderShortDate(payload.booking_date);
  const relative = day ? reminderRelativeDay(day.stamp, zoneClock(now, visitZone(payload)).stamp) : "";
  return [relative, label, time ? `в ${time}` : ""].filter(Boolean).join(", ");
}

function reminderClientWhenText(job: NotificationJob, now: Date): string {
  const payload = job.message_payload || {};
  const time = clippedTelegramText(String(payload.booking_time || "").slice(0, 5), 12);
  const day = reminderDay(payload.booking_date);
  const clientZone = reminderClientTimeZone(payload);
  const visitInstant = day && /^\d{2}:\d{2}$/.test(time) ? zonedWallInstant(day.stamp, time, visitZone(payload)) : null;
  if (!day || !visitInstant || !clientZone || clientZone === visitZone(payload)) {
    return reminderWhenText(job, now);
  }
  const clientClock = zoneClock(visitInstant, clientZone);
  const relative = reminderRelativeDay(clientClock.stamp, zoneClock(now, clientZone).stamp);
  return [relative, reminderDayLabel(clientClock.stamp), `в ${clientClock.time}`].filter(Boolean).join(", ");
}

function reminderDayLabel(stamp: string): string {
  const [year, month, day] = stamp.split("-").map(Number);
  return `${day} ${REMINDER_MONTHS[month - 1]} (${REMINDER_WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()]})`;
}

function reminderClientText(job: NotificationJob, options: ReminderTextOptions = {}): string {
  const payload = job.message_payload || {};
  const name = clippedTelegramText(payload.client_name, 60);
  const greeting = name ? `${name}, добрый день!` : "Здравствуйте!";
  const lines = [
    `${greeting} Будем ждать вас ${reminderClientWhenText(job, options.now || new Date())}.`,
  ];
  if (safeTelegramLink(options.links?.manageUrl)) {
    lines.push("Если планы изменились, перенести запись можно кнопкой ниже.");
  }
  return lines.join("\n");
}

function clipCaption(value: string): string {
  return value.length > 1024 ? `${value.slice(0, 1023)}…` : value;
}

export function reminderCaption(job: NotificationJob, options: ReminderTextOptions = {}): string {
  if (job.audience === "provider") {
    const payload = job.message_payload || {};
    const time = clippedTelegramText(String(payload.booking_time || "").slice(0, 5), 12);
    const when = reminderShortDate(payload.booking_date);
    return clipCaption(`Напоминание: ${clippedTelegramText(payload.client_name, 60) || "Клиент"} · ${when}, ${time}`);
  }
  return clipCaption(reminderClientText(job, options));
}

export function reminderKeyboard(job: NotificationJob, links?: TelegramLinks): { inline_keyboard: TelegramButton[][] } | undefined {
  const rows: TelegramButton[][] = [];
  if (job.audience === "provider") {
    const cabinetUrl = safeTelegramLink(PROVIDER_CABINET_URL);
    if (cabinetUrl) rows.push([{ text: "Управлять записью", url: cabinetUrl }]);
  } else {
    const manageUrl = safeTelegramLink(links?.manageUrl);
    if (manageUrl) rows.push([{ text: "Управлять записью", url: manageUrl }]);
    const contactUrl = safeTelegramLink(links?.contactUrl);
    if (contactUrl) rows.push([{ text: "Написать мастеру", url: contactUrl }]);
  }
  return rows.length ? { inline_keyboard: rows } : undefined;
}

function retryableStatus(status: number): boolean {
  return status === 408 || status === 409 || status === 425 || status === 429 || status >= 500;
}

function retryAfter(response: Response): number | undefined {
  const parsed = Number(response.headers.get("retry-after") || "");
  return Number.isFinite(parsed) && parsed >= 0 ? Math.min(Math.round(parsed), 86400) : undefined;
}

function destinationString(destination: Record<string, unknown> | null, key: string): string {
  return String(destination?.[key] ?? "").trim();
}

type TelegramMethodReply = {
  ok: boolean;
  status: number;
  body: Record<string, unknown>;
  retryAfterSeconds?: number;
};

async function parseTelegramReply(response: Response): Promise<TelegramMethodReply> {
  let body: Record<string, unknown> = {};
  try {
    const parsed = await response.json();
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed;
  } catch { /* status is enough */ }
  return { ok: response.ok, status: response.status, body, retryAfterSeconds: retryAfter(response) };
}

function telegramDeliveryUnknown(): DeliveryResult {
  return {
    ok:false,errorCode:"telegram_delivery_unknown",
    errorMessage:"Результат отправки Telegram неизвестен; автоматический повтор заблокирован",
    retryable:false,
  };
}

function telegramDeliveryResult(job: NotificationJob, reply: TelegramMethodReply): DeliveryResult {
  const { ok, status, body } = reply;
  if (job.kind === "group_reminder") {
    // A successful HTTP exchange alone is not a Bot API acknowledgment.
    // Keep this stricter group contract out of the legacy booking path.
    const object = body !== null && typeof body === "object" && !Array.isArray(body);
    const result = object ? body.result as Record<string, unknown> | null | undefined : undefined;
    const accepted = ok && object && body.ok === true
      && result !== null && typeof result === "object" && !Array.isArray(result)
      && typeof result.message_id === "number" && Number.isSafeInteger(result.message_id) && result.message_id > 0;
    const rejected = !ok && object && body.ok === false
      && Number.isInteger(body.error_code) && body.error_code === status
      && status >= 400 && status < 500 && status !== 408;
    if (!accepted && !rejected) return {
      ok:false,errorCode:"telegram_delivery_unknown",
      errorMessage:"Подтверждение Telegram неоднозначно; повтор заблокирован",retryable:false,
    };
  }
  if (!ok || body.ok !== true) return {
    ok: false,
    errorCode: `telegram_${Number(body.error_code || status)}`,
    errorMessage: `Telegram отклонил отправку (${status})`,
    retryable: retryableStatus(Number(body.error_code || status)),
    retryAfterSeconds: Number((body.parameters as Record<string, unknown> | undefined)?.retry_after || reply.retryAfterSeconds) || undefined,
  };
  const result = body.result as Record<string, unknown> | undefined;
  // Telegram Bot API confirms that the message was accepted, not that the
  // recipient opened or even received it. Keep the state explicitly "sent".
  return {
    ok: true,
    deliveryState: "sent",
    providerMessageId: result?.message_id == null ? undefined : String(result.message_id),
  };
}

type PhotoAttempt =
  | { state: "reply"; reply: TelegramMethodReply }
  | { state: "local_error" }
  | { state: "network_unknown" };

async function sendReminderPhoto(
  job: NotificationJob, token: string, chatId: string, links: TelegramLinks | undefined, now: Date,
): Promise<PhotoAttempt> {
  let photo: Uint8Array;
  try {
    photo = await renderPostcardPng(reminderPostcard(job));
  } catch {
    return { state: "local_error" };
  }
  const form = new FormData();
  form.append("chat_id", chatId);
  form.append("caption", reminderCaption(job, { links, now }));
  const keyboard = reminderKeyboard(job, links);
  if (keyboard) form.append("reply_markup", JSON.stringify(keyboard));
  form.append("photo", new File([photo as unknown as BlobPart], "postcard.png", { type: "image/png" }));
  let response: Response;
  try {
    response = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
      method: "POST",
      signal: AbortSignal.timeout(15000),
      body: form,
    });
  } catch {
    return { state: "network_unknown" };
  }
  return { state: "reply", reply: await parseTelegramReply(response) };
}

async function telegram(job: NotificationJob, configuration: NonNullable<AdapterConfiguration["telegram"]>, links: TelegramLinks | undefined, now: Date): Promise<DeliveryResult> {
  let chatId = destinationString(job.destination, "chat_id");
  if (!chatId && job.audience === "provider"
      && configuration.fallbackPerformerId === job.performer_id) {
    chatId = configuration.fallbackChatId || "";
  }
  if (!chatId) return {
    ok: false, errorCode: "recipient_not_configured",
    errorMessage: "Получатель Telegram не подключён", retryable: false,
  };
  if (job.kind === "booking_reminder") {
    const attempt = await sendReminderPhoto(job, configuration.token, chatId, links, now);
    if (attempt.state === "network_unknown") return telegramDeliveryUnknown();
    if (attempt.state === "reply") {
      const { reply } = attempt;
      const rejectedForPhoto = !reply.ok && [400, 413, 415].includes(Number(reply.body.error_code || reply.status));
      if (!rejectedForPhoto) return { ...telegramDeliveryResult(job, reply), transport: "photo" };
    }
    // A locally failed render or an explicit photo rejection falls back to the
    // plain text reminder; an ambiguous network reply stays quarantined above.
  }
  const clientReminder = job.kind === "booking_reminder" && job.audience === "client";
  const fallbackText = clientReminder
    ? `<b>Напоминание о записи</b>\n\n${escapeTelegramHtml(reminderClientText(job, { links, now }))}`
    : telegramMessage(job);
  const fallbackKeyboard = clientReminder ? reminderKeyboard(job, links) : undefined;
  let response: Response;
  try {
    response = await fetch(`https://api.telegram.org/bot${configuration.token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        chat_id: chatId,
        text: fallbackText,
        parse_mode: "HTML",
        disable_web_page_preview: true,
        ...(fallbackKeyboard ? { reply_markup: fallbackKeyboard } : {}),
      }),
    });
  } catch {
    // The request may have reached Telegram before the connection failed. A
    // blind retry can duplicate the message, so quarantine the event for
    // explicit review instead of scheduling an automatic retry.
    return telegramDeliveryUnknown();
  }
  const textResult = telegramDeliveryResult(job, await parseTelegramReply(response));
  return job.kind === "booking_reminder" ? { ...textResult, transport: "text" } : textResult;
}

function confirmedDelivery(body: Record<string, unknown>): { deliveredAt: string; receiptSource: string } | null {
  const state = String(body.delivery_status ?? body.status ?? "").trim().toLowerCase();
  if (state !== "delivered") return null;
  const source = String(body.receipt_source ?? body.provider ?? "provider_response").trim().slice(0, 120);
  const candidate = String(body.delivered_at ?? "").trim();
  const instant = candidate ? new Date(candidate) : null;
  if (!instant || Number.isNaN(instant.getTime()) || !source) return null;
  return { deliveredAt: instant.toISOString(), receiptSource: source };
}

async function gatewayDelivery(job: NotificationJob, configuration: GatewayConfiguration): Promise<DeliveryResult> {
  if (!job.destination || Object.keys(job.destination).length === 0) return {
    ok: false, errorCode: "recipient_not_configured",
    errorMessage: "Получатель канала не подключён", retryable: false,
  };
  const message = plainMessage(job);
  let response: Response;
  try {
    response = await fetch(configuration.url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${configuration.token}`,
        "content-type": "application/json",
        "idempotency-key": job.event_key,
      },
      body: JSON.stringify({
        outbox_id: job.outbox_id,
        event_key: job.event_key,
        idempotency_key: job.event_key,
        channel: job.channel,
        audience: job.audience,
        recipient: job.destination,
        sender: configuration.sender,
        subject: message.subject,
        text: message.text,
        event: job.kind,
        metadata: {
          outbox_id: job.outbox_id,
          event_key: job.event_key,
          organization_id: job.organization_id,
          booking_id: job.booking_id,
          ...(job.kind === "group_reminder" ? {subject_kind:job.subject_kind,group_participant_id:job.group_participant_id} : {}),
        },
      }),
    });
  } catch {
    return {
      ok: false, errorCode: `${job.channel}_network_error`,
      errorMessage: `Сетевая ошибка канала ${job.channel}`, retryable: true,
    };
  }
  let body: Record<string, unknown> = {};
  try { body = await response.json(); } catch { /* status is enough */ }
  if (!response.ok) return {
    ok: false, errorCode: `${job.channel}_${response.status}`,
    errorMessage: `Провайдер ${job.channel} отклонил отправку (${response.status})`,
    retryable: retryableStatus(response.status), retryAfterSeconds: retryAfter(response),
  };
  const messageId = body.message_id ?? body.id ?? response.headers.get("x-message-id");
  const receipt = confirmedDelivery(body);
  return {
    ok: true,
    providerMessageId: messageId == null ? undefined : String(messageId),
    deliveryState: receipt ? "delivered" : "sent",
    deliveredAt: receipt?.deliveredAt,
    receiptSource: receipt?.receiptSource,
  };
}

export async function deliverNotification(
  job: NotificationJob, configuration: AdapterConfiguration, links?: TelegramLinks, now: Date = new Date(),
): Promise<DeliveryResult> {
  const adapter = configuration[job.channel];
  if (!adapter) return {
    ok: false, errorCode: `${job.channel}_not_configured`,
    errorMessage: `Канал ${job.channel} не настроен`, retryable: false,
  };
  return job.channel === "telegram"
    ? telegram(job, adapter as NonNullable<AdapterConfiguration["telegram"]>, links, now)
    : gatewayDelivery(job, adapter as GatewayConfiguration);
}
