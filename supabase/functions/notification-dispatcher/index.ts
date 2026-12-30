import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  configuredChannels,
  deliverNotification,
  loadAdapterConfiguration,
  notificationChannels,
  type NotificationChannel,
  type NotificationJob,
  type TelegramLinks,
} from "./adapters.ts";

const jsonHeaders = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, x-worker-secret",
  "access-control-allow-methods": "GET, POST, OPTIONS",
};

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
  if (!response.ok) throw new Error(`rpc_${name}_${response.status}:${text.slice(0, 240)}`);
  return (text ? JSON.parse(text) : null) as T;
}

function telegramContactUsername(value: unknown): string {
  const username = String(value || "").trim()
    .replace(/^https?:\/\/(?:www\.)?t\.me\//i, "")
    .replace(/^@/, "")
    .split(/[/?#]/, 1)[0];
  return /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(username) ? username : "";
}

async function telegramClientLinks(job: NotificationJob, secretKey: string): Promise<TelegramLinks | undefined> {
  if (job.channel !== "telegram" || job.kind !== "booking_reminder" || job.audience !== "client" || !job.booking_id) return undefined;
  const links: TelegramLinks = {};
  try {
    const rows = await rpc<Array<{ manage_token?: unknown }>>(
      "get_booking_telegram_context", { p_token: null, p_booking: job.booking_id }, secretKey,
    );
    const token = String(rows?.[0]?.manage_token ?? "").trim();
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token)) {
      links.manageUrl = `https://aladushka9180-droid.github.io/anatomy-trainer/minuta-online-booking/booking.html#token=${encodeURIComponent(token)}`;
    }
  } catch { /* the card still renders without the management button */ }
  if (job.performer_id) {
    try {
      const baseUrl = requiredEnv("SUPABASE_URL").replace(/\/$/, "");
      const response = await fetch(`${baseUrl}/auth/v1/admin/users/${encodeURIComponent(job.performer_id)}`, {
        headers: restHeaders(secretKey),
      });
      if (response.ok) {
        const payload = await response.json() as { user?: { user_metadata?: Record<string, unknown> } };
        const raw = payload?.user?.user_metadata?.telegram_client_settings;
        const settings = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
        const username = telegramContactUsername(settings.contact_username ?? settings.contactUsername);
        if (username) links.contactUrl = `https://t.me/${username}`;
      }
    } catch { /* the contact button is optional */ }
  }
  return links.manageUrl || links.contactUrl ? links : undefined;
}

function requestedChannels(value: unknown, available: NotificationChannel[]): NotificationChannel[] {
  if (!Array.isArray(value)) return available;
  const requested = new Set(value.map(String));
  return available.filter(channel => requested.has(channel));
}

type ScopedTest = { organizationId: string; eventKey: string; channel: NotificationChannel };

function scopedTest(
  body: { limit?: unknown; channels?: unknown; skip_schedulers?: unknown; test_scope?: unknown },
  available: NotificationChannel[],
): ScopedTest | null {
  if (body.skip_schedulers !== true || !body.test_scope || typeof body.test_scope !== "object") return null;
  const scope = body.test_scope as Record<string, unknown>;
  const organizationId = typeof scope.organization_id === "string" ? scope.organization_id.trim() : "";
  const eventKey = typeof scope.event_key === "string" ? scope.event_key.trim() : "";
  const requested = Array.isArray(body.channels) ? body.channels : [];
  const channel = requested.length === 1 && typeof requested[0] === "string"
    ? requested[0] as NotificationChannel
    : null;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(organizationId)
    || !eventKey || eventKey.length > 240 || !channel || !available.includes(channel)
    || (body.limit !== undefined && Number(body.limit) !== 1)) return null;
  return { organizationId, eventKey, channel };
}

Deno.serve(async request => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: jsonHeaders });

  const configuration = loadAdapterConfiguration();
  const available = configuredChannels(configuration);
  if (request.method === "GET") {
    const requestedPerformer = new URL(request.url).searchParams.get("performer_id") || "";
    const providerTelegramFallback = Boolean(
      configuration.telegram?.fallbackChatId
      && configuration.telegram?.fallbackPerformerId
      && requestedPerformer
      && configuration.telegram.fallbackPerformerId === requestedPerformer
    );
    return json({
      ok: true,
      configured_channels: available,
      provider_telegram_fallback: providerTelegramFallback,
    });
  }
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);

  const workerSecret = Deno.env.get("NOTIFICATION_DISPATCHER_SECRET")?.trim() || "";
  if (!workerSecret) return json({ ok: false, error: "not_configured", component: "dispatcher_secret" }, 503);
  if (!await sameSecret(request.headers.get("x-worker-secret") || "", workerSecret)) {
    return json({ ok: false, error: "unauthorized" }, 401);
  }

  let secretKey: string;
  try { secretKey = supabaseSecretKey(); }
  catch { return json({ ok: false, error: "not_configured", component: "supabase" }, 503); }

  if (!available.length) return json({
    ok: false, error: "not_configured", component: "delivery_channels",
    missing_channels: notificationChannels,
  }, 503);

  let body: {
    limit?: unknown;
    channels?: unknown;
    dry_run?: unknown;
    activate_organization?: unknown;
    skip_schedulers?: unknown;
    test_scope?: unknown;
  } = {};
  try { body = await request.json(); } catch { /* safe defaults */ }
  const scopedTestRequested = body.test_scope !== undefined || body.skip_schedulers !== undefined;
  const test = scopedTestRequested ? scopedTest(body, available) : null;
  if (scopedTestRequested && (!test || body.dry_run === true || body.activate_organization !== undefined)) {
    return json({ ok: false, error: "invalid_test_scope" }, 400);
  }
  const channels = requestedChannels(body.channels, available);
  if (!channels.length) return json({
    ok: false, error: "not_configured", component: "requested_channels",
    configured_channels: available,
  }, 503);
  if (body.dry_run === true) {
    const organization = typeof body.activate_organization === "string" ? body.activate_organization.trim() : "";
    if (organization && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(organization)) {
      return json({ ok:false,error:"invalid_organization" },400);
    }
    let cutover = null;
    if (organization) {
      try {
        cutover = await rpc("activate_minuta_notification_v114_cutover",{
          p_organization:organization,p_worker_version:"v114",p_configured_channels:channels,
        },secretKey);
      } catch {
        return json({ ok:false,error:"organization_cutover_rejected" },409);
      }
    }
    return json({
      ok:true,dry_run:true,worker_version:"v114",configured_channels:channels,
      reminders_queued:0,claimed:0,sent:0,retried:0,failed:0,cutover,
      confirmation_requests_queued:0,
    });
  }
  const parsedLimit = Number(body.limit);
  const limit = Number.isInteger(parsedLimit) ? Math.max(1, Math.min(parsedLimit, 100)) : 20;

  let remindersQueued = 0;
  let confirmationRequestsQueued = 0;
  if (!test) {
    try {
      remindersQueued = Number(await rpc<number>("enqueue_due_minuta_booking_reminders", { p_limit: 500 }, secretKey) || 0);
      confirmationRequestsQueued = Number(await rpc<number>(
        "enqueue_due_minuta_booking_confirmation_requests_v126", { p_limit: 500 }, secretKey,
      ) || 0);
    } catch {
      return json({ ok: false, error: "notification_enqueue_failed" }, 502);
    }
  }

  let jobs: NotificationJob[];
  try {
    jobs = test
      ? await rpc<NotificationJob[]>("claim_minuta_notification_test_outbox_v128", {
        p_organization: test.organizationId,
        p_event_key: test.eventKey,
        p_channel: test.channel,
      }, secretKey)
      : await rpc<NotificationJob[]>("claim_minuta_notification_outbox", {
        p_channels: channels, p_limit: limit,
      }, secretKey);
    if (!Array.isArray(jobs) || jobs.some(job => !channels.includes(job.channel))
      || (test && (jobs.length !== 1 || jobs[0].organization_id !== test.organizationId
        || jobs[0].event_key !== test.eventKey || jobs[0].channel !== test.channel))) {
      throw new Error("invalid_claim_scope");
    }
    // Validate the entire batch before the first external send. Only an exact
    // replay of one lease may collapse. Never combine two visits by phone.
    if (jobs.length > limit) throw new Error("claim_overflow");
    const leases = new Map<string, NotificationJob>();
    const events = new Set<string>();
    for (const job of jobs) {
      if (!job.outbox_id || !job.lock_token || !job.event_key || !job.organization_id) {
        throw new Error("missing_claim_identity");
      }
      const prior = leases.get(job.outbox_id);
      if (prior) {
        if (JSON.stringify(prior) !== JSON.stringify(job)) throw new Error("conflicting_lease");
        continue;
      }
      const key = JSON.stringify([job.organization_id, job.channel, job.audience, job.event_key]);
      if (events.has(key)) throw new Error("conflicting_event");
      leases.set(job.outbox_id, job);
      events.add(key);
    }
    jobs = Array.from(leases.values());
  } catch {
    return json({ ok: false, error: "claim_failed" }, 502);
  }

  let sent = 0;
  let retried = 0;
  let failed = 0;
  for (const job of jobs) {
    const links = await telegramClientLinks(job, secretKey);
    const result = await deliverNotification(job, configuration, links);
    if (result.ok) {
      try {
        await rpc("ack_minuta_notification_outbox_v114", {
          p_outbox: job.outbox_id,
          p_lock_token: job.lock_token,
          p_provider_message_id: result.providerMessageId || null,
          p_delivery_state: result.deliveryState || "sent",
          p_delivered_at: result.deliveredAt || null,
          p_receipt_source: result.receiptSource || null,
        }, secretKey);
        sent += 1;
      } catch {
        // The provider may already have accepted the message. Leave the lease
        // intact; stale-lease recovery keeps at-least-once semantics explicit.
        failed += 1;
      }
      continue;
    }
    try {
      const state = test
        ? await rpc<string>("fail_minuta_notification_test_outbox_v128", {
          p_outbox: job.outbox_id,
          p_lock_token: job.lock_token,
          p_event_key: test.eventKey,
          p_organization: test.organizationId,
          p_channel: test.channel,
          p_error_code: result.errorCode || "delivery_failed",
          p_error: result.errorMessage || "Ошибка доставки",
        }, secretKey)
        : await rpc<string>("fail_notification_outbox", {
          p_outbox: job.outbox_id,
          p_lock_token: job.lock_token,
          p_error_code: result.errorCode || "delivery_failed",
          p_error: result.errorMessage || "Ошибка доставки",
          p_retryable: result.retryable === true,
          p_retry_after_seconds: result.retryAfterSeconds || null,
        }, secretKey);
      if (!test && result.errorCode === "telegram_403") {
        await rpc("deactivate_minuta_notification_endpoint_v114", {
          p_outbox: job.outbox_id,
          p_reason: "telegram_recipient_blocked_bot",
        }, secretKey);
      }
      if (state === "pending") retried += 1;
      else failed += 1;
    } catch {
      failed += 1;
    }
  }

  return json({
    ok: failed === 0,
    test_mode: Boolean(test),
    schedulers_skipped: Boolean(test),
    configured_channels: available,
    reminders_queued: remindersQueued,
    confirmation_requests_queued: confirmationRequestsQueued,
    claimed: jobs.length,
    sent, retried, failed,
  }, failed ? 207 : 200);
});
