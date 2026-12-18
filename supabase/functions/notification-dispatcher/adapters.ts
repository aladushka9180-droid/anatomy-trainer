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
  lines.push(`Дата: ${dateText(payload.booking_date)}`);
  lines.push(`Время: ${String(payload.booking_time || "").slice(0, 5)}`);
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

const PROVIDER_CABINET_URL = "https://aladushka9180-droid.github.io/anatomy-trainer/minuta-online-booking/provider.html";

function escapeTelegramAttribute(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character] || character);
}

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

type TelegramCard = {
  eyebrow: string;
  title: string;
  badge: string;
  service: string;
  rows: Array<{ label: string; value: string }>;
  note: string;
  links: Array<{ label: string; url: string; primary: boolean }>;
};

const telegramBadges: Record<NotificationJob["kind"], string> = {
  booking_created: "Новая запись",
  booking_confirmed: "Подтверждена",
  booking_confirmation_request: "Нужно подтвердить",
  booking_rescheduled: "Перенесена",
  booking_cancelled: "Отменена",
  booking_reminder: "Ждём вас",
  group_reminder: "Напоминание",
};

function telegramCard(job: NotificationJob, links?: TelegramLinks): TelegramCard {
  const payload = job.message_payload || {};
  const provider = job.audience === "provider";
  const date = clippedTelegramText(dateText(payload.booking_date), 24);
  const time = clippedTelegramText(String(payload.booking_time || "").slice(0, 5), 12);
  const rows: Array<{ label: string; value: string }> = [];
  if (provider) {
    rows.push({ label: "Клиент", value: clippedTelegramText(payload.client_name || "Клиент", 80) });
    if (payload.client_phone) rows.push({ label: "Телефон", value: clippedTelegramText(payload.client_phone, 40) });
    rows.push({ label: "Дата и время", value: `${date}, ${time}` });
  } else {
    rows.push({ label: "Дата", value: date });
    rows.push({ label: "Время", value: time });
  }
  rows.push({ label: "Исполнитель", value: clippedTelegramText(payload.performer_name || "Специалист", 80) });
  if (payload.booking_code) rows.push({ label: "Код", value: clippedTelegramText(payload.booking_code, 40) });

  const actions: TelegramCard["links"] = [];
  if (provider) {
    actions.push({ label: "Открыть кабинет", url: PROVIDER_CABINET_URL, primary: true });
  } else {
    const manageUrl = safeTelegramLink(links?.manageUrl);
    if (manageUrl) actions.push({
      label: job.kind === "booking_cancelled" ? "Выбрать другое время" : "Управлять записью",
      url: manageUrl, primary: true,
    });
    const contactUrl = safeTelegramLink(links?.contactUrl);
    if (contactUrl) actions.push({ label: "Написать мастеру", url: contactUrl, primary: false });
  }
  const badge = job.kind === "booking_reminder" && provider ? "Скоро визит" : telegramBadges[job.kind];
  return {
    eyebrow: provider ? "Онлайн запись · мастеру" : "Онлайн запись · клиенту",
    title: eventTitle(job),
    badge,
    service: clippedTelegramText(payload.service_name || "Услуга", 120),
    rows,
    note: job.kind === "booking_confirmation_request"
      ? "Пожалуйста, подтвердите, что придёте, на странице управления записью."
      : "",
    links: actions,
  };
}

// Pink Porcelain palette from the client pages, styled for Telegram HTML widgets.
const TELEGRAM_WIDGET_STYLE = [
  "html,body{margin:0;padding:0}",
  "body{padding:14px 15px 13px;background:linear-gradient(180deg,#fff5f8 0%,#ffeef4 100%);color:#302c30;font-family:system-ui,sans-serif;font-size:14px;line-height:1.35}",
  ".eyebrow{display:flex;align-items:center;gap:6px;margin:0 0 5px;color:#c43372;font-size:10.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase}",
  ".dot{width:7px;height:7px;border-radius:50%;background:#c43372}",
  ".head{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}",
  ".title{margin:0;font-size:17px;font-weight:700;line-height:1.2;color:#302c30}",
  ".badge{flex:none;margin-top:1px;padding:4px 9px;border-radius:999px;background:#ffe1eb;color:#a32a60;font-size:11px;font-weight:600;white-space:nowrap}",
  ".svc{margin:8px 0 0;font-size:14.5px;font-weight:600;line-height:1.3;overflow-wrap:anywhere}",
  ".rows{margin-top:9px;padding:7px 0;border-top:1px solid #e9cbd6;border-bottom:1px solid #e9cbd6}",
  ".row{display:flex;justify-content:space-between;gap:12px;margin-top:5px;font-size:13.5px;line-height:1.3}",
  ".row:first-child{margin-top:0}",
  ".k{flex:none;color:#6b5a63}",
  ".v{color:#302c30;font-weight:600;text-align:right;overflow-wrap:anywhere}",
  ".note{margin:9px 0 0;color:#6b5a63;font-size:12.5px;line-height:1.35}",
  ".actions{margin-top:11px}",
  ".btn{display:block;box-sizing:border-box;width:100%;padding:10px 12px;border-radius:11px;text-align:center;text-decoration:none;font-size:14px;font-weight:600;line-height:1.25}",
  ".btn+.btn{margin-top:7px}",
  ".btn-p{background:#c43372;border:1px solid #c43372;color:#fff}",
  ".btn-s{background:#fff;border:1px solid #e3b3c6;color:#c43372}",
].join("");

export function telegramWidgetHtml(job: NotificationJob, links?: TelegramLinks): string {
  const card = telegramCard(job, links);
  const rows = card.rows.map(row => `<div class="row"><span class="k">${escapeTelegramHtml(row.label)}</span><span class="v">${escapeTelegramHtml(row.value)}</span></div>`).join("");
  const actions = card.links.map(link => `<a class="btn ${link.primary ? "btn-p" : "btn-s"}" href="${escapeTelegramAttribute(link.url)}">${escapeTelegramHtml(link.label)}${link.primary ? " ↗" : ""}</a>`).join("");
  return `<!doctype html><html><head><style>${TELEGRAM_WIDGET_STYLE}</style></head><body>`
    + `<div class="eyebrow"><span class="dot"></span>${escapeTelegramHtml(card.eyebrow)}</div>`
    + `<div class="head"><div class="title">${escapeTelegramHtml(card.title)}</div><div class="badge">${escapeTelegramHtml(card.badge)}</div></div>`
    + `<div class="svc">${escapeTelegramHtml(card.service)}</div>`
    + `<div class="rows">${rows}</div>`
    + (card.note ? `<div class="note">${escapeTelegramHtml(card.note)}</div>` : "")
    + (actions ? `<div class="actions">${actions}</div>` : "")
    + `</body></html>`;
}

export function telegramWidgetCaption(job: NotificationJob): string {
  const payload = job.message_payload || {};
  const details: string[] = [];
  if (job.audience === "provider") {
    details.push(clippedTelegramText(payload.client_name || "Клиент", 80));
    if (payload.client_phone) details.push(clippedTelegramText(payload.client_phone, 40));
  }
  details.push(clippedTelegramText(payload.service_name || "Услуга", 120));
  details.push(`${clippedTelegramText(dateText(payload.booking_date), 24)}, ${clippedTelegramText(String(payload.booking_time || "").slice(0, 5), 12)}`);
  details.push(clippedTelegramText(payload.performer_name || "Специалист", 80));
  if (payload.booking_code) details.push(`код ${clippedTelegramText(payload.booking_code, 40)}`);
  let caption = `<b>${escapeTelegramHtml(eventTitle(job))}</b>\n${details.map(escapeTelegramHtml).join(" · ")}`;
  if (job.kind === "booking_confirmation_request") {
    caption += "\nПожалуйста, подтвердите, что придёте, на странице управления записью.";
  }
  return caption.slice(0, 1024);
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

async function callTelegram(token: string, method: string, payload: Record<string, unknown>): Promise<TelegramMethodReply | null> {
  let response: Response;
  try {
    response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify(payload),
    });
  } catch {
    // The request may have reached Telegram before the connection failed. A
    // blind retry can duplicate the message, so quarantine the event for
    // explicit review instead of scheduling an automatic retry.
    return null;
  }
  let body: Record<string, unknown> = {};
  try {
    const parsed = await response.json();
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed;
  } catch { /* status is enough */ }
  return { ok: response.ok, status: response.status, body, retryAfterSeconds: retryAfter(response) };
}

function telegramDeliveryUnknown(errorMessage = "Результат отправки Telegram неизвестен; автоматический повтор заблокирован"): DeliveryResult {
  return { ok: false, errorCode: "telegram_delivery_unknown", errorMessage, retryable: false };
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
    if (!accepted && !rejected) return telegramDeliveryUnknown("Подтверждение Telegram неоднозначно; повтор заблокирован");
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

async function telegram(job: NotificationJob, configuration: NonNullable<AdapterConfiguration["telegram"]>, links?: TelegramLinks): Promise<DeliveryResult> {
  let chatId = destinationString(job.destination, "chat_id");
  if (!chatId && job.audience === "provider"
      && configuration.fallbackPerformerId === job.performer_id) {
    chatId = configuration.fallbackChatId || "";
  }
  if (!chatId) return {
    ok: false, errorCode: "recipient_not_configured",
    errorMessage: "Получатель Telegram не подключён", retryable: false,
  };
  const widget = await callTelegram(configuration.token, "sendWidget", {
    chat_id: chatId,
    html: telegramWidgetHtml(job, links),
    caption: telegramWidgetCaption(job),
    parse_mode: "HTML",
  });
  if (!widget) return telegramDeliveryUnknown();
  // Only an explicit "method unavailable / widget rejected" response falls
  // back to plain text. Timeouts and unknown replies stay quarantined so a
  // delivered card is never duplicated by a fallback send.
  const widgetRejected = widget.body.ok !== true && [400, 404, 405].includes(Number(widget.body.error_code || widget.status));
  if (!widgetRejected) return telegramDeliveryResult(job, widget);
  const message = await callTelegram(configuration.token, "sendMessage", {
    chat_id: chatId,
    text: telegramMessage(job),
    parse_mode: "HTML",
    disable_web_page_preview: true,
  });
  if (!message) return telegramDeliveryUnknown();
  return telegramDeliveryResult(job, message);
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

export async function deliverNotification(job: NotificationJob, configuration: AdapterConfiguration, links?: TelegramLinks): Promise<DeliveryResult> {
  const adapter = configuration[job.channel];
  if (!adapter) return {
    ok: false, errorCode: `${job.channel}_not_configured`,
    errorMessage: `Канал ${job.channel} не настроен`, retryable: false,
  };
  return job.channel === "telegram"
    ? telegram(job, adapter as NonNullable<AdapterConfiguration["telegram"]>, links)
    : gatewayDelivery(job, adapter as GatewayConfiguration);
}
