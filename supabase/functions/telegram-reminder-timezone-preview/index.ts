import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  deliverNotification,
  reminderCaption,
  reminderPostcard,
  type NotificationJob,
  type TelegramLinks,
} from "./adapters.ts";
import { renderPostcardPng } from "./postcard.ts";

const jsonHeaders = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
};

const PREVIEW_PAYLOAD = {
  client_name: "Тестовый клиент",
  client_phone: "+7 999 000-00-01",
  service_name: "Массаж спины, рук и головы",
  booking_date: "2026-12-19",
  booking_time: "10:00:00",
  performer_name: "Рамиль",
  booking_code: "MIN-2B78AB00",
};

const PREVIEW_NOW = new Date("2026-12-18T09:00:00Z");
const VARIANTS = [
  { key: "izhevsk", client_timezone: "Europe/Samara" },
  { key: "vladivostok", client_timezone: "Asia/Vladivostok" },
  { key: "los_angeles", client_timezone: "America/Los_Angeles" },
] as const;

const PLACEHOLDER_UUID = "00000000-0000-4000-8000-000000000000";
const UNAVAILABLE_MANAGE_TOKEN = "00000000-0000-4000-8000-000000000003";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: jsonHeaders });
}

function requiredEnv(name: string): string {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error(`missing_${name.toLowerCase()}`);
  return value;
}

function supabaseSecretKey(): string {
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim();
  if (legacy) return legacy;
  const keys = JSON.parse(requiredEnv("SUPABASE_SECRET_KEYS")) as Record<string, string>;
  const key = keys.default?.trim();
  if (!key) throw new Error("missing_supabase_secret_key");
  return key;
}

async function sameSecret(actual: string, expected: string): Promise<boolean> {
  if (!actual || !expected) return false;
  const encoder = new TextEncoder();
  const [leftHash, rightHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(actual)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const left = new Uint8Array(leftHash);
  const right = new Uint8Array(rightHash);
  let difference = left.length ^ right.length;
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    difference |= (left[index] || 0) ^ (right[index] || 0);
  }
  return difference === 0;
}

function restHeaders(secretKey: string): Record<string, string> {
  const headers: Record<string, string> = { apikey: secretKey, "content-type": "application/json" };
  if (secretKey.split(".").length === 3) headers.authorization = `Bearer ${secretKey}`;
  return headers;
}

function telegramContactUsername(value: unknown): string {
  const username = String(value || "").trim()
    .replace(/^https?:\/\/(?:www\.)?t\.me\//i, "")
    .replace(/^@/, "")
    .split(/[/?#]/, 1)[0];
  return /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(username) ? username : "";
}

Deno.serve(async request => {
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  const workerSecret = Deno.env.get("NOTIFICATION_DISPATCHER_SECRET")?.trim() || "";
  if (!workerSecret) return json({ ok: false, error: "not_configured", component: "dispatcher_secret" }, 503);
  if (!await sameSecret(request.headers.get("x-worker-secret") || "", workerSecret)) {
    return json({ ok: false, error: "unauthorized" }, 401);
  }
  let secretKey: string;
  let botToken: string;
  try {
    secretKey = supabaseSecretKey();
    botToken = requiredEnv("TELEGRAM_BOT_TOKEN");
  } catch {
    return json({ ok: false, error: "not_configured", component: "delivery_channels" }, 503);
  }

  let body: { chat_id?: unknown; performer_id?: unknown } = {};
  try { body = await request.json(); } catch { /* validated below */ }
  const requestedChatId = typeof body.chat_id === "string" ? body.chat_id.trim() : "";
  const fallbackChatId = Deno.env.get("TELEGRAM_CHAT_ID")?.trim() || "";
  const chatId = requestedChatId || fallbackChatId;
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!/^-?[0-9]{1,20}$/.test(chatId)) {
    return json({ ok: false, error: "missing_preview_chat_id" }, 400);
  }
  const performerId = typeof body.performer_id === "string" && uuidPattern.test(body.performer_id.trim())
    ? body.performer_id.trim() : "";

  let contactUsername = "";
  if (performerId) {
    try {
      const baseUrl = requiredEnv("SUPABASE_URL").replace(/\/$/, "");
      const response = await fetch(`${baseUrl}/auth/v1/admin/users/${encodeURIComponent(performerId)}`, {
        headers: restHeaders(secretKey),
      });
      if (response.ok) {
        const payload = await response.json() as { user?: { user_metadata?: Record<string, unknown> } };
        const raw = payload?.user?.user_metadata?.telegram_client_settings;
        const settings = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
        contactUsername = telegramContactUsername(settings.contact_username ?? settings.contactUsername);
      }
    } catch { /* the contact button is optional */ }
  }

  const links: TelegramLinks = {
    manageUrl: `https://aladushka9180-droid.github.io/anatomy-trainer/minuta-online-booking/booking.html#token=${encodeURIComponent(UNAVAILABLE_MANAGE_TOKEN)}`,
    contactUrl: contactUsername ? `https://t.me/${contactUsername}` : undefined,
  };

  const results: Array<Record<string, unknown>> = [];
  let allSent = true;
  for (const variant of VARIANTS) {
    const job: NotificationJob = {
      outbox_id: PLACEHOLDER_UUID,
      lock_token: PLACEHOLDER_UUID,
      event_key: `preview:telegram_reminder_timezone:${variant.key}:client`,
      organization_id: PLACEHOLDER_UUID,
      performer_id: performerId || PLACEHOLDER_UUID,
      booking_id: PLACEHOLDER_UUID,
      kind: "booking_reminder",
      channel: "telegram",
      audience: "client",
      attempt_no: 1,
      destination: { chat_id: chatId },
      message_payload: { ...PREVIEW_PAYLOAD, client_timezone: variant.client_timezone },
    };
    const caption = reminderCaption(job, { links, now: PREVIEW_NOW });
    let renderBytes = 0;
    try {
      renderBytes = (await renderPostcardPng(reminderPostcard(job))).length;
    } catch (error) {
      return json({
        ok: false,
        error: "postcard_render_failed",
        variant: variant.key,
        error_message: String(error).slice(0, 300),
      }, 502);
    }
    const result = await deliverNotification(job, { telegram: { token: botToken } }, links, PREVIEW_NOW);
    const photoSent = result.ok && result.transport === "photo";
    if (!photoSent) allSent = false;
    results.push({
      key: variant.key,
      client_timezone: variant.client_timezone,
      caption,
      sent: {
        ok: photoSent,
        transport: result.transport || "none",
        message_id: result.providerMessageId,
        delivery_state: result.deliveryState,
        error_code: result.errorCode || (photoSent ? undefined : "photo_transport_not_used"),
        error_message: result.errorMessage,
        render_bytes: renderBytes,
      },
    });
  }

  return json({
    ok: allSent,
    target: requestedChatId ? "provider_endpoint" : "fallback_env",
    contact_button: Boolean(contactUsername),
    now: PREVIEW_NOW.toISOString(),
    results,
  }, allSent ? 200 : 502);
});
