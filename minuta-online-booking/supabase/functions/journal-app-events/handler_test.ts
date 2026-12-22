import {
  createJournalAppEventHandler,
  MAX_EVENT_BODY_BYTES,
  type JournalEventDependencies,
} from "./handler.ts";

const USER = "11111111-1111-4111-8111-111111111111";
const APP = "22222222-2222-4222-8222-222222222222";
const EVENT = "33333333-3333-4333-8333-333333333333";
const OTHER_EVENT = "44444444-4444-4444-8444-444444444444";
const TOKEN = "header.payload.signature";
const SITE = "https://aladushka9180-droid.github.io";

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
function equal(actual: unknown, expected: unknown, message: string) {
  if (actual !== expected) throw new Error(`${message}: ${String(actual)} !== ${String(expected)}`);
}
async function body(response: Response) {
  return await response.json() as Record<string, unknown>;
}

const receipt = (appId: string, eventId: string, kind: string, recorded = true) => ({
  data: { ok: true, app_id: appId, event_id: eventId, kind, day: "2026-12-22", recorded },
});

function fixture(overrides: Partial<JournalEventDependencies> = {}) {
  const calls = { verify: 0, record: 0, actor: "", appId: "", eventId: "", kind: "", authorization: "" };
  const verifyUser: JournalEventDependencies["verifyUser"] = overrides.verifyUser ?? (async () => USER);
  const recordEvent: JournalEventDependencies["recordEvent"] = overrides.recordEvent ?? (async (_actor, appId, eventId, kind) => receipt(appId, eventId, kind));
  const dependencies: JournalEventDependencies = {
    ...overrides,
    timeoutMs: overrides.timeoutMs ?? 100,
    verifyUser: async (authorization, signal) => {
      calls.verify += 1;
      calls.authorization = authorization;
      return await verifyUser(authorization, signal);
    },
    recordEvent: async (actor, appId, eventId, kind, signal) => {
      calls.record += 1;
      calls.actor = actor;
      calls.appId = appId;
      calls.eventId = eventId;
      calls.kind = kind;
      return await recordEvent(actor, appId, eventId, kind, signal);
    },
  };
  return { calls, handler: createJournalAppEventHandler(dependencies) };
}

function request(
  payload: unknown,
  init: { method?: string; authorization?: string | null; origin?: string | null; raw?: string } = {},
): Request {
  const method = init.method ?? "POST";
  const headers: Record<string, string> = { "content-type": "application/json" };
  const origin = init.origin === undefined ? SITE : init.origin;
  if (origin !== null) headers.origin = origin;
  const authorization = init.authorization === undefined ? `Bearer ${TOKEN}` : init.authorization;
  if (authorization !== null) headers.authorization = authorization;
  const text = init.raw !== undefined ? init.raw : JSON.stringify(payload);
  return new Request("https://functions.invalid/journal-app-events", {
    method,
    headers,
    body: method === "POST" ? text : undefined,
  });
}

Deno.test("disabled handler is not configured and never verifies or records", async () => {
  const { calls, handler } = fixture({ enabled: false });
  const response = await handler(request({ appId: APP, eventId: EVENT, kind: "use" }));
  equal(response.status, 503, "status");
  equal((await body(response)).error, "not_configured", "error");
  equal(calls.verify, 0, "verify calls");
  equal(calls.record, 0, "record calls");
});

Deno.test("preflight, method and origin checks run before authentication", async () => {
  const { calls, handler } = fixture();
  const options = await handler(request({}, { method: "OPTIONS" }));
  equal(options.status, 204, "options status");
  equal(options.headers.get("access-control-allow-origin"), SITE, "allowed origin header");
  const wrongOrigin = await handler(request({ appId: APP, eventId: EVENT, kind: "use" }, { origin: "https://evil.invalid" }));
  equal(wrongOrigin.status, 403, "foreign origin status");
  equal(wrongOrigin.headers.get("access-control-allow-origin"), null, "foreign origin gets no CORS grant");
  equal((await body(wrongOrigin)).error, "origin_denied", "foreign origin error");
  const get = await handler(request({}, { method: "GET" }));
  equal(get.status, 405, "get status");
  equal(calls.verify, 0, "verify calls");
  equal(calls.record, 0, "record calls");
});

Deno.test("preflight allows the bundled Supabase SDK request headers and refuses a foreign origin", async () => {
  const { calls, handler } = fixture();
  // Captured from vendor/supabase-2.112.4.min.js functions.invoke with a user session.
  const sdkHeaders = "apikey, authorization, content-type, x-client-info";
  const allowed = await handler(new Request("https://functions.invalid/journal-app-events", {
    method: "OPTIONS",
    headers: { origin: SITE, "access-control-request-method": "POST", "access-control-request-headers": sdkHeaders },
  }));
  equal(allowed.status, 204, "sdk preflight status");
  equal(allowed.headers.get("access-control-allow-origin"), SITE, "sdk preflight origin");
  equal(allowed.headers.get("access-control-allow-methods"), "POST, OPTIONS", "sdk preflight methods");
  const granted = new Set((allowed.headers.get("access-control-allow-headers") || "").split(",").map(name => name.trim().toLowerCase()));
  for (const name of sdkHeaders.split(", ")) assert(granted.has(name), `preflight must allow ${name}`);
  const foreign = await handler(new Request("https://functions.invalid/journal-app-events", {
    method: "OPTIONS",
    headers: { origin: "https://evil.invalid", "access-control-request-method": "POST", "access-control-request-headers": sdkHeaders },
  }));
  equal(foreign.status, 403, "foreign preflight status");
  equal(foreign.headers.get("access-control-allow-origin"), null, "foreign preflight gets no origin grant");
  equal((await body(foreign)).error, "origin_denied", "foreign preflight error");
  equal(calls.verify, 0, "verify calls");
  equal(calls.record, 0, "record calls");
});

Deno.test("missing or rejected user token is unauthorized without recording", async () => {
  const missing = fixture();
  const noHeader = await missing.handler(request({ appId: APP, eventId: EVENT, kind: "use" }, { authorization: null }));
  equal(noHeader.status, 401, "missing header status");
  equal((await body(noHeader)).error, "unauthorized", "missing header error");
  equal(missing.calls.verify, 0, "no verification without header");
  const short = fixture();
  equal((await short.handler(request({ appId: APP, eventId: EVENT, kind: "use" }, { authorization: "Bearer x" }))).status, 401, "short token status");
  const rejected = fixture({ verifyUser: async () => null });
  const response = await rejected.handler(request({ appId: APP, eventId: EVENT, kind: "use" }));
  equal(response.status, 401, "rejected token status");
  equal((await body(response)).error, "unauthorized", "rejected token error");
  equal(rejected.calls.verify, 1, "verify calls");
  equal(rejected.calls.record, 0, "record calls");
});

Deno.test("strict body validation rejects non-events before the RPC", async () => {
  const { calls, handler } = fixture();
  const badBodies = [
    "{not-json",
    "[]",
    "null",
    JSON.stringify({ appId: APP, eventId: EVENT }),
    JSON.stringify({ appId: APP, eventId: EVENT, kind: "use", actor: USER }),
    JSON.stringify({ appId: APP, eventId: EVENT, kind: "install" }),
    JSON.stringify({ appId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa".toUpperCase(), eventId: EVENT, kind: "use" }),
    JSON.stringify({ appId: "not-a-uuid", eventId: EVENT, kind: "use" }),
    JSON.stringify({ appId: APP, eventId: "not-a-uuid", kind: "error" }),
    JSON.stringify({ appId: APP, eventId: EVENT, kind: "error", day: "2026-12-20" }),
    "x".repeat(MAX_EVENT_BODY_BYTES + 1),
  ];
  for (const raw of badBodies) {
    const response = await handler(request(null, { raw }));
    equal(response.status, 400, `status for ${raw.slice(0, 40)}`);
    equal((await body(response)).error, "invalid_request", `error for ${raw.slice(0, 40)}`);
  }
  equal(calls.record, 0, "record calls");
});

Deno.test("trusted use and error events pass the verified actor and server date back", async () => {
  const { calls, handler } = fixture();
  const use = await handler(request({ appId: APP, eventId: EVENT, kind: "use" }));
  const useData = await body(use);
  equal(use.status, 200, "use status");
  equal(useData.ok, true, "use ok");
  equal(useData.recorded, true, "use recorded");
  equal(useData.kind, "use", "use kind");
  equal(useData.day, "2026-12-22", "use day");
  equal(calls.authorization, `Bearer ${TOKEN}`, "authorization passed to verify");
  equal(calls.actor, USER, "actor");
  equal(calls.appId, APP, "app");
  equal(calls.eventId, EVENT, "event");
  equal(calls.kind, "use", "kind");

  const duplicate = fixture({ recordEvent: async (actor, appId, eventId, kind) => receipt(appId, eventId, kind, false) });
  const again = await duplicate.handler(request({ appId: APP, eventId: OTHER_EVENT, kind: "error" }));
  const againData = await body(again);
  equal(again.status, 200, "duplicate status");
  equal(againData.recorded, false, "duplicate recorded");
  equal(againData.kind, "error", "duplicate kind");
  equal(duplicate.calls.kind, "error", "error kind forwarded");

  const responseText = JSON.stringify(useData);
  assert(!responseText.includes(APP), "response leaked app id");
  assert(!responseText.includes(EVENT), "response leaked event id");
  assert(!responseText.includes(USER), "response leaked actor");
});

Deno.test("RPC refusals map to fixed statuses without leaking upstream text", async () => {
  const cases: Array<[Record<string, string>, number, string]> = [
    [{ code: "42501", message: "app_event_denied" }, 403, "event_denied"],
    [{ code: "23505", message: "journal_event_conflict" }, 409, "event_conflict"],
    [{ code: "22023", message: "invalid_journal_event" }, 400, "invalid_request"],
    [{ code: "PGRST202", message: "Could not find the function public.record_minuta_journal_app_provider_event_v234" }, 503, "not_available"],
    [{ code: "XX000", message: "internal detail" }, 502, "upstream_failed"],
  ];
  for (const [error, status, expected] of cases) {
    const { handler } = fixture({ recordEvent: async () => ({ error }) });
    const response = await handler(request({ appId: APP, eventId: EVENT, kind: "use" }));
    const data = await body(response);
    equal(response.status, status, `status for ${error.code}`);
    equal(data.error, expected, `error for ${error.code}`);
    assert(!JSON.stringify(data).includes("internal detail"), "upstream message leaked");
  }
});

Deno.test("invalid upstream payload is rejected and hung calls are bounded", async () => {
  const malformed = fixture({ recordEvent: async () => ({ data: { ok: true, recorded: true, kind: "error", day: "2026-12-22" } }) });
  const invalid = await malformed.handler(request({ appId: APP, eventId: EVENT, kind: "use" }));
  equal(invalid.status, 502, "kind mismatch status");
  equal((await body(invalid)).error, "invalid_upstream_response", "kind mismatch error");
  const noDay = fixture({ recordEvent: async () => ({ data: { ok: true, recorded: true, kind: "use", day: "today" } }) });
  equal((await noDay.handler(request({ appId: APP, eventId: EVENT, kind: "use" }))).status, 502, "bad day status");

  let recordAborted = false;
  const slowRecord = fixture({
    timeoutMs: 50,
    recordEvent: (_actor, _app, _event, _kind, signal) =>
      new Promise((_resolve, reject) => signal.addEventListener("abort", () => {
        recordAborted = true;
        reject(signal.reason);
      }, { once: true })),
  });
  const started = Date.now();
  const timedOut = await slowRecord.handler(request({ appId: APP, eventId: EVENT, kind: "use" }));
  equal(timedOut.status, 504, "record timeout status");
  equal((await body(timedOut)).error, "upstream_timeout", "record timeout error");
  assert(recordAborted, "record signal not aborted");
  assert(Date.now() - started < 1000, "record timeout was not bounded");

  const slowAuth = fixture({
    timeoutMs: 50,
    verifyUser: (_authorization, signal) =>
      new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true })),
  });
  const authTimedOut = await slowAuth.handler(request({ appId: APP, eventId: EVENT, kind: "use" }));
  equal(authTimedOut.status, 504, "auth timeout status");
  equal((await body(authTimedOut)).error, "auth_timeout", "auth timeout error");
  equal(slowAuth.calls.record, 0, "no record after auth timeout");

  const authFailed = fixture({ verifyUser: async () => { throw new Error("gotrue down"); } });
  const authError = await authFailed.handler(request({ appId: APP, eventId: EVENT, kind: "use" }));
  equal(authError.status, 502, "auth failure status");
  equal((await body(authError)).error, "auth_failed", "auth failure error");
  equal(authFailed.calls.record, 0, "no record after auth failure");
});
