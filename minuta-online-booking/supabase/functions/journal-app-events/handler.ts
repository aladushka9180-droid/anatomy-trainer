export const DEFAULT_ALLOWED_ORIGINS = ["https://aladushka9180-droid.github.io"];
export const MAX_EVENT_BODY_BYTES = 2048;

export type JournalEventKind = "use" | "error";
export type JournalEventReceipt = { recorded: boolean; kind: JournalEventKind; day: string };
export type JournalEventRecordResult = { data?: unknown; error?: { code?: string; message?: string } };

export type JournalEventDependencies = {
  enabled?: boolean;
  allowedOrigins?: string[];
  timeoutMs?: number;
  verifyUser: (authorization: string, signal: AbortSignal) => Promise<string | null>;
  recordEvent: (
    actor: string,
    appId: string,
    eventId: string,
    kind: JournalEventKind,
    signal: AbortSignal,
  ) => Promise<JournalEventRecordResult>;
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const BODY_KEYS = ["appId", "eventId", "kind"];
const jsonHeaders = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };

function json(body: unknown, status: number, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...jsonHeaders, ...cors } });
}

async function bounded<T>(timeoutMs: number, operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new DOMException("Timed out", "TimeoutError");
      controller.abort(error);
      reject(error);
    }, timeoutMs);
  });
  try {
    return await Promise.race([operation(controller.signal), timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function timedOut(error: unknown): boolean {
  return error instanceof DOMException && error.name === "TimeoutError";
}

function parseEvent(value: unknown): { appId: string; eventId: string; kind: JournalEventKind } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const keys = Object.keys(body);
  if (keys.length !== BODY_KEYS.length || !BODY_KEYS.every(key => keys.includes(key))) return null;
  if (typeof body.appId !== "string" || !UUID_PATTERN.test(body.appId)) return null;
  if (typeof body.eventId !== "string" || !UUID_PATTERN.test(body.eventId)) return null;
  if (body.kind !== "use" && body.kind !== "error") return null;
  return { appId: body.appId, eventId: body.eventId, kind: body.kind };
}

function receipt(value: unknown, expectedKind: JournalEventKind): JournalEventReceipt | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  if (data.ok !== true || typeof data.recorded !== "boolean" || data.kind !== expectedKind) return null;
  if (typeof data.day !== "string" || !DAY_PATTERN.test(data.day)) return null;
  return { recorded: data.recorded, kind: expectedKind, day: data.day };
}

function upstreamFailure(error: { code?: string; message?: string }): { status: number; error: string } {
  const code = String(error.code || "");
  const message = String(error.message || "").toLowerCase();
  if (code === "42501" || message === "app_event_denied") return { status: 403, error: "event_denied" };
  if (code === "23505" || message === "journal_event_conflict") return { status: 409, error: "event_conflict" };
  if (code === "22023" || message === "invalid_journal_event" || message === "invalid_journal_app") {
    return { status: 400, error: "invalid_request" };
  }
  if (code === "PGRST202" || message.includes("could not find the function") || message.includes("record_minuta_journal_app_provider_event_v234")) {
    return { status: 503, error: "not_available" };
  }
  return { status: 502, error: "upstream_failed" };
}

export function createJournalAppEventHandler(dependencies: JournalEventDependencies) {
  const timeoutMs = Math.max(50, Math.min(dependencies.timeoutMs ?? 8000, 30_000));
  const allowedOrigins = new Set([...DEFAULT_ALLOWED_ORIGINS, ...(dependencies.allowedOrigins ?? [])]);
  const corsFor = (origin: string | null) => {
    const headers: Record<string, string> = {
      "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
      "access-control-allow-methods": "POST, OPTIONS",
      "vary": "Origin",
    };
    if (origin && allowedOrigins.has(origin)) headers["access-control-allow-origin"] = origin;
    return headers;
  };

  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get("origin");
    const cors = corsFor(origin);
    if (origin && !allowedOrigins.has(origin)) return json({ ok: false, error: "origin_denied" }, 403, cors);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, cors);
    if (dependencies.enabled === false) return json({ ok: false, error: "not_configured" }, 503, cors);

    const authorization = (request.headers.get("authorization") || "").trim();
    const token = authorization.match(/^Bearer\s+([A-Za-z0-9\-._~+/]+=*)$/i)?.[1] || "";
    if (token.length < 8 || token.length > 4096) return json({ ok: false, error: "unauthorized" }, 401, cors);

    let actor: string | null;
    try {
      actor = await bounded(timeoutMs, signal => dependencies.verifyUser(authorization, signal));
    } catch (error) {
      const timeout = timedOut(error);
      return json({ ok: false, error: timeout ? "auth_timeout" : "auth_failed" }, timeout ? 504 : 502, cors);
    }
    if (typeof actor !== "string" || !UUID_PATTERN.test(actor)) return json({ ok: false, error: "unauthorized" }, 401, cors);

    let parsed: { appId: string; eventId: string; kind: JournalEventKind } | null = null;
    try {
      const declaredLength = Number(request.headers.get("content-length") || 0);
      if (declaredLength > MAX_EVENT_BODY_BYTES) return json({ ok: false, error: "invalid_request" }, 400, cors);
      const text = await request.text();
      if (new TextEncoder().encode(text).byteLength > MAX_EVENT_BODY_BYTES) {
        return json({ ok: false, error: "invalid_request" }, 400, cors);
      }
      parsed = parseEvent(JSON.parse(text));
    } catch {
      parsed = null;
    }
    if (!parsed) return json({ ok: false, error: "invalid_request" }, 400, cors);
    const event = parsed;

    let result: JournalEventRecordResult;
    try {
      result = await bounded(timeoutMs, signal => dependencies.recordEvent(actor, event.appId, event.eventId, event.kind, signal));
    } catch (error) {
      const timeout = timedOut(error);
      return json({ ok: false, error: timeout ? "upstream_timeout" : "upstream_failed" }, timeout ? 504 : 502, cors);
    }
    if (result?.error) {
      const failure = upstreamFailure(result.error);
      return json({ ok: false, error: failure.error }, failure.status, cors);
    }
    const saved = receipt(result?.data, event.kind);
    if (!saved) return json({ ok: false, error: "invalid_upstream_response" }, 502, cors);
    return json({ ok: true, recorded: saved.recorded, kind: saved.kind, day: saved.day }, 200, cors);
  };
}
