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

const ORGANIZATION_ID = "d03a8d1f-59e5-41e3-804a-ce64818c7ae6";
const CLIENT_SUBJECT_KEY = "79990000001";
const BOOKING_CODE = "MIN-2B78AB00";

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

async function rest<T>(path: string, secretKey: string): Promise<T> {
  const baseUrl = requiredEnv("SUPABASE_URL").replace(/\/$/, "");
  const response = await fetch(`${baseUrl}/rest/v1/${path}`, { headers: restHeaders(secretKey) });
  const text = await response.text();
  if (!response.ok) throw new Error(`rest_${response.status}:${text.slice(0, 180)}`);
  return (text ? JSON.parse(text) : null) as T;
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

type Endpoint = { audience: string; subject_key: string; destination: Record<string, unknown> | null };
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

  let bookingId = "";
  try {
    const rows = await rest<Array<{ id?: string }>>(
      `bookings?select=id&booking_code=eq.${encodeURIComponent(BOOKING_CODE)}&limit=1`, secretKey,
    );
    bookingId = String(rows?.[0]?.id || "");
  } catch (error) {
    return json({ ok: false, error: "booking_lookup_failed", detail: String((error as Error)?.message || "").slice(0, 240) }, 502);
  }
  if (!bookingId) return json({ ok: false, error: "synthetic_booking_missing" }, 409);

  let context: BookingContext;
  try {
    const rows = await rpc<BookingContext[]>("get_booking_telegram_context", { p_token: null, p_booking: bookingId }, secretKey);
    context = rows?.[0];
  } catch (error) {
    return json({ ok: false, error: "booking_context_failed", detail: String((error as Error)?.message || "").slice(0, 240) }, 502);
  }
  if (!context?.manage_token || !context.performer_id) return json({ ok: false, error: "booking_context_missing" }, 409);

  let endpoints: Endpoint[];
  try {
    endpoints = await rest<Endpoint[]>(
      `notification_recipient_endpoints?select=audience,subject_key,destination&organization_id=eq.${ORGANIZATION_ID}`
      + `&channel=eq.telegram&active=eq.true&audience=in.(client,provider)`,
      secretKey,
    );
  } catch {
    return json({ ok: false, error: "endpoint_lookup_failed" }, 502);
  }
  const providerEndpoint = endpoints.filter(item => item.audience === "provider" && item.subject_key === context.performer_id);
  const clientEndpoint = endpoints.filter(item => item.audience === "client" && item.subject_key === CLIENT_SUBJECT_KEY);
  if (providerEndpoint.length !== 1 || clientEndpoint.length !== 1) {
    return json({
      ok: false, error: "preview_endpoint_scope_mismatch",
      provider_count: providerEndpoint.length, client_count: clientEndpoint.length,
    }, 409);
  }
  const providerChatId = String(providerEndpoint[0].destination?.chat_id ?? "").trim();
  const clientChatId = String(clientEndpoint[0].destination?.chat_id ?? "").trim();
  if (!providerChatId || !clientChatId) return json({ ok: false, error: "preview_chat_missing" }, 409);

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
    organization_id: ORGANIZATION_ID,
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
