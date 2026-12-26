import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createJournalAppEventHandler } from "./handler.ts";

const API_TIMEOUT_MS = 8000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function requiredEnv(name: string): string {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error(`missing_${name.toLowerCase()}`);
  return value;
}

function keyFromMap(name: string): string {
  const map = JSON.parse(requiredEnv(name)) as Record<string, unknown>;
  const value = typeof map?.["default"] === "string" ? (map["default"] as string).trim() : "";
  if (!value) throw new Error(`missing_${name.toLowerCase()}`);
  return value;
}

function serviceKey(): string {
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim();
  return legacy || keyFromMap("SUPABASE_SECRET_KEYS");
}

function publicKey(): string {
  const legacy = Deno.env.get("SUPABASE_ANON_KEY")?.trim();
  return legacy || keyFromMap("SUPABASE_PUBLISHABLE_KEYS");
}

function allowedOrigins(): string[] {
  return (Deno.env.get("JOURNAL_APP_EVENTS_ALLOWED_ORIGINS") || "")
    .split(",")
    .map(value => value.trim())
    .filter(Boolean);
}

function notConfigured(): Response {
  return new Response(JSON.stringify({ ok: false, error: "not_configured" }), {
    status: 503,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

async function serve(request: Request): Promise<Response> {
  let supabaseUrl: string;
  let service: string;
  let anon: string;
  try {
    supabaseUrl = requiredEnv("SUPABASE_URL").replace(/\/+$/, "");
    service = serviceKey();
    anon = publicKey();
  } catch {
    return notConfigured();
  }

  const handler = createJournalAppEventHandler({
    enabled: true,
    allowedOrigins: allowedOrigins(),
    timeoutMs: API_TIMEOUT_MS,
    verifyUser: async (authorization, signal) => {
      const response = await fetch(`${supabaseUrl}/auth/v1/user`, {
        method: "GET",
        headers: { apikey: anon, authorization },
        signal,
      });
      if (!response.ok) return null;
      const payload = await response.json().catch(() => null) as { id?: unknown } | null;
      const id = typeof payload?.id === "string" ? payload.id.toLowerCase() : "";
      return UUID_PATTERN.test(id) ? id : null;
    },
    recordEvent: async (actor, appId, eventId, kind, signal) => {
      const response = await fetch(`${supabaseUrl}/rest/v1/rpc/record_minuta_journal_app_provider_event_v234`, {
        method: "POST",
        headers: {
          apikey: service,
          authorization: `Bearer ${service}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ p_actor: actor, p_app: appId, p_event: eventId, p_kind: kind }),
        signal,
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        const error = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
        return { error: { code: String(error.code ?? response.status), message: String(error.message ?? "") } };
      }
      return { data: payload };
    },
  });
  return handler(request);
}

Deno.serve(serve);
