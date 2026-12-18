import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  telegramWidgetCaption,
  telegramWidgetHtml,
  type NotificationJob,
  type TelegramLinks,
} from "./adapters.ts";

const jsonHeaders = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
};

const SYNTHETIC_CLIENT_PHONE_DIGITS = "79990000001";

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

async function rpc<T>(name: string, body: Record<string, unknown>, secretKey: string): Promise<T> {
  const baseUrl = requiredEnv("SUPABASE_URL").replace(/\/$/, "");
  const response = await fetch(`${baseUrl}/rest/v1/rpc/${name}`, {
    method: "POST", headers: restHeaders(secretKey), body: JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`rpc_${name}_${response.status}`);
  return (text ? JSON.parse(text) : null) as T;
}

function telegramContactUsername(value: unknown): string {
  const username = String(value || "").trim()
    .replace(/^https?:\/\/(?:www\.)?t\.me\//i, "")
    .replace(/^@/, "")
    .split(/[/?#]/, 1)[0];
  return /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(username) ? username : "";
}

type BookingContext = {
  id: string;
  booking_code: string;
  manage_token: string;
  performer_id: string;
  client_name: string;
  client_phone: string;
  booking_date: string;
  booking_time: string;
  service_name: string;
  performer_name: string;
};

type PreviewSend = {
  audience: "client" | "provider";
  ok: boolean;
  status: number;
  message_id?: string;
  error_code?: number;
  description?: string;
};

async function sendWidget(token: string, chatId: string, html: string, caption: string): Promise<PreviewSend & { audience: "client" | "provider" }> {
  let response: Response;
  try {
    response = await fetch(`https://api.telegram.org/bot${token}/sendWidget`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({ chat_id: chatId, html, caption, parse_mode: "HTML" }),
    });
  } catch {
    return { audience: "client", ok: false, status: 0, error_code: -1, description: "network_error" };
  }
  let body: Record<string, unknown> = {};
  try {
    const parsed = await response.json();
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed;
  } catch { /* status is enough */ }
  const result = body.result as Record<string, unknown> | undefined;
  const ok = response.ok && body.ok === true;
  return {
    audience: "client",
    ok,
    status: response.status,
    message_id: ok && result?.message_id != null ? String(result.message_id) : undefined,
    error_code: ok ? undefined : Number(body.error_code || response.status),
    description: ok ? undefined : String(body.description || "").slice(0, 300),
  };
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

  let body: { booking_id?: unknown; organization_id?: unknown; client_chat_id?: unknown; provider_chat_id?: unknown } = {};
  try { body = await request.json(); } catch { /* validated below */ }
  const bookingId = typeof body.booking_id === "string" ? body.booking_id.trim() : "";
  const organizationId = typeof body.organization_id === "string" ? body.organization_id.trim() : "";
  const clientChatId = typeof body.client_chat_id === "string" ? body.client_chat_id.trim() : "";
  const providerChatId = typeof body.provider_chat_id === "string" ? body.provider_chat_id.trim() : "";
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidPattern.test(bookingId) || !uuidPattern.test(organizationId) || !/^-?[0-9]{1,20}$/.test(clientChatId) || !/^-?[0-9]{1,20}$/.test(providerChatId)) {
    return json({ ok: false, error: "invalid_preview_targets" }, 400);
  }

  let context: BookingContext;
  try {
    const rows = await rpc<BookingContext[]>("get_booking_telegram_context", { p_token: null, p_booking: bookingId }, secretKey);
    context = rows?.[0];
  } catch (error) {
    return json({ ok: false, error: "booking_context_failed", detail: String((error as Error)?.message || "").slice(0, 240) }, 502);
  }
  if (!context?.manage_token || !context.performer_id) return json({ ok: false, error: "booking_context_missing" }, 409);
  const clientPhoneDigits = String(context.client_phone || "").replace(/[^0-9]/g, "");
  if (!context.booking_code || clientPhoneDigits !== SYNTHETIC_CLIENT_PHONE_DIGITS) {
    return json({ ok: false, error: "synthetic_booking_mismatch" }, 409);
  }

  let contactUsername = "";
  try {
    const baseUrl = requiredEnv("SUPABASE_URL").replace(/\/$/, "");
    const response = await fetch(`${baseUrl}/auth/v1/admin/users/${encodeURIComponent(context.performer_id)}`, {
      headers: restHeaders(secretKey),
    });
    if (response.ok) {
      const payload = await response.json() as { user?: { user_metadata?: Record<string, unknown> } };
      const raw = payload?.user?.user_metadata?.telegram_client_settings;
      const settings = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
      contactUsername = telegramContactUsername(settings.contact_username ?? settings.contactUsername);
    }
  } catch { /* the contact button is optional */ }

  const payload = {
    client_name: String(context.client_name || "Клиент"),
    client_phone: String(context.client_phone || ""),
    service_name: String(context.service_name || "Услуга"),
    booking_date: String(context.booking_date || ""),
    booking_time: String(context.booking_time || ""),
    performer_name: String(context.performer_name || "Специалист"),
    booking_code: String(context.booking_code || ""),
  };
  const baseJob = {
    outbox_id: "00000000-0000-4000-8000-000000000001",
    lock_token: "00000000-0000-4000-8000-000000000002",
    organization_id: organizationId,
    performer_id: context.performer_id,
    booking_id: bookingId,
    kind: "booking_reminder" as const,
    channel: "telegram" as const,
    attempt_no: 1,
    destination: null,
    message_payload: payload,
  };
  const clientJob: NotificationJob = { ...baseJob, event_key: "preview:telegram_widget:client", audience: "client" };
  const providerJob: NotificationJob = { ...baseJob, event_key: "preview:telegram_widget:provider", audience: "provider" };
  const links: TelegramLinks = {
    manageUrl: `https://aladushka9180-droid.github.io/anatomy-trainer/minuta-online-booking/booking.html#token=${encodeURIComponent(context.manage_token)}`,
    contactUrl: contactUsername ? `https://t.me/${contactUsername}` : undefined,
  };

  const sends: PreviewSend[] = [];
  const clientResult = await sendWidget(
    botToken, clientChatId, telegramWidgetHtml(clientJob, links), telegramWidgetCaption(clientJob),
  );
  sends.push({ ...clientResult, audience: "client" });
  const providerResult = await sendWidget(
    botToken, providerChatId, telegramWidgetHtml(providerJob), telegramWidgetCaption(providerJob),
  );
  sends.push({ ...providerResult, audience: "provider" });

  return json({
    ok: sends.every(item => item.ok),
    sent: sends.map(item => ({
      audience: item.audience,
      ok: item.ok,
      status: item.status,
      message_id: item.message_id,
      error_code: item.error_code,
      description: item.description,
    })),
    contact_button: Boolean(contactUsername),
  }, sends.every(item => item.ok) ? 200 : 502);
});
