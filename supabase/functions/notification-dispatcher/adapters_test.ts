import { assertEquals } from "jsr:@std/assert@1";
import { deflateSync } from "node:zlib";
import {
  deliverNotification,
  telegramWidgetCaption,
  telegramWidgetHtml,
  type AdapterConfiguration,
  type NotificationJob,
} from "./adapters.ts";

const job: NotificationJob = {
  outbox_id: "00000000-0000-4000-8000-000000000001",
  lock_token: "00000000-0000-4000-8000-000000000002",
  event_key: "booking:test:booking_confirmed:client:telegram",
  organization_id: "00000000-0000-4000-8000-000000000003",
  performer_id: "00000000-0000-4000-8000-000000000004",
  booking_id: "00000000-0000-4000-8000-000000000005",
  kind: "booking_confirmed",
  channel: "telegram",
  audience: "client",
  attempt_no: 1,
  destination: { chat_id:"12345" },
  message_payload: {
    client_name:"Тест", service_name:"Массаж",
    booking_date:"2026-09-10", booking_time:"14:00:00", performer_name:"Мастер",
  },
};

Deno.test("Telegram acceptance is sent, never delivered", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => Promise.resolve(new Response(JSON.stringify({ ok:true, result:{ message_id:42 } }), {
    status:200, headers:{ "content-type":"application/json" },
  }));
  try {
    const result = await deliverNotification(job, { telegram:{ token:"test-token" } });
    assertEquals(result, { ok:true, deliveryState:"sent", providerMessageId:"42" });
  } finally { globalThis.fetch = originalFetch; }
});

Deno.test("Gateway marks delivered only with explicit receipt evidence", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => Promise.resolve(new Response(JSON.stringify({
    id:"mail-42", delivery_status:"delivered", delivered_at:"2026-09-05T10:00:00Z", receipt_source:"gateway_webhook",
  }), { status:200, headers:{ "content-type":"application/json" } }));
  const emailJob = { ...job, channel:"email", destination:{ email:"test@example.invalid" } } as NotificationJob;
  const configuration: AdapterConfiguration = { email:{ url:"https://gateway.example.invalid/send", token:"test-token" } };
  try {
    const result = await deliverNotification(emailJob, configuration);
    assertEquals(result, {
      ok:true, providerMessageId:"mail-42", deliveryState:"delivered",
      deliveredAt:"2026-09-05T10:00:00.000Z", receiptSource:"gateway_webhook",
    });
  } finally { globalThis.fetch = originalFetch; }
});

Deno.test("Missing client endpoint fails without contacting a gateway", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = () => { calls += 1; return Promise.reject(new Error("must not fetch")); };
  try {
    const result = await deliverNotification({ ...job, destination:null }, { telegram:{ token:"test-token" } });
    assertEquals(result.errorCode, "recipient_not_configured");
    assertEquals(result.retryable, false);
    assertEquals(calls, 0);
  } finally { globalThis.fetch = originalFetch; }
});

Deno.test("Ambiguous Telegram network result is never retried automatically", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => Promise.reject(new TypeError("connection reset after write"));
  try {
    const result = await deliverNotification(job,{ telegram:{ token:"test-token" } });
    assertEquals(result.ok,false);
    assertEquals(result.errorCode,"telegram_delivery_unknown");
    assertEquals(result.retryable,false);
  } finally { globalThis.fetch = originalFetch; }
});

Deno.test("Telegram booking notification is sent as a pink HTML widget card", async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  globalThis.fetch = (input, init) => {
    calls.push({ url: String(input), body: JSON.parse(String(init?.body)) });
    return Promise.resolve(new Response(JSON.stringify({ ok:true, result:{ message_id:77 } }), {
      status:200, headers:{ "content-type":"application/json" },
    }));
  };
  try {
    const result = await deliverNotification(job, { telegram:{ token:"test-token" } }, {
      manageUrl:"https://aladushka9180-droid.github.io/anatomy-trainer/minuta-online-booking/booking.html#token=abc",
      contactUrl:"https://t.me/master_izh",
    });
    assertEquals(result, { ok:true, deliveryState:"sent", providerMessageId:"77" });
    assertEquals(calls.length, 1);
    assertEquals(calls[0].url, "https://api.telegram.org/bottest-token/sendWidget");
    assertEquals(calls[0].body.chat_id, "12345");
    assertEquals(calls[0].body.parse_mode, "HTML");
    const html = String(calls[0].body.html);
    assertEquals(html.includes("linear-gradient(180deg,#fff5f8 0%,#ffeef4 100%)"), true);
    assertEquals(html.includes("booking.html#token=abc"), true);
    assertEquals(html.includes("https://t.me/master_izh"), true);
    assertEquals(String(calls[0].body.caption).includes("<b>Запись подтверждена</b>"), true);
  } finally { globalThis.fetch = originalFetch; }
});

Deno.test("Old Telegram without widgets falls back to plain sendMessage", async () => {
  const originalFetch = globalThis.fetch;
  const methods: string[] = [];
  globalThis.fetch = input => {
    const url = String(input);
    methods.push(url.split("/").pop() || "");
    if (url.endsWith("/sendWidget")) {
      return Promise.resolve(new Response(JSON.stringify({ ok:false, error_code:404, description:"Not Found" }), {
        status:404, headers:{ "content-type":"application/json" },
      }));
    }
    return Promise.resolve(new Response(JSON.stringify({ ok:true, result:{ message_id:43 } }), {
      status:200, headers:{ "content-type":"application/json" },
    }));
  };
  try {
    const result = await deliverNotification(job, { telegram:{ token:"test-token" } });
    assertEquals(result, { ok:true, deliveryState:"sent", providerMessageId:"43" });
    assertEquals(methods, ["sendWidget", "sendMessage"]);
  } finally { globalThis.fetch = originalFetch; }
});

Deno.test("Rejected widget falls back once, but unknown widget outcome never falls back", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = () => {
    calls += 1;
    return Promise.resolve(new Response(JSON.stringify({ ok:false, error_code:400, description:"Bad Request: can't parse widget" }), {
      status:400, headers:{ "content-type":"application/json" },
    }));
  };
  try {
    const rejected = await deliverNotification(job, { telegram:{ token:"test-token" } });
    assertEquals(rejected.ok, false);
    assertEquals(rejected.errorCode, "telegram_400");
    assertEquals(calls, 2);
  } finally { globalThis.fetch = originalFetch; }
  calls = 0;
  globalThis.fetch = () => {
    calls += 1;
    return Promise.resolve(new Response("<html>gateway timeout</html>", { status:504 }));
  };
  try {
    const ambiguous = await deliverNotification(job, { telegram:{ token:"test-token" } });
    assertEquals(ambiguous.errorCode, "telegram_504");
    assertEquals(ambiguous.retryable, true);
    assertEquals(calls, 1);
  } finally { globalThis.fetch = originalFetch; }
});

Deno.test("Telegram widget escapes content and keeps only safe links", () => {
  const hostile: NotificationJob = {
    ...job,
    kind: "booking_confirmation_request",
    message_payload: {
      client_name: "<img src=x onerror=1>",
      service_name: "Массаж & <script>",
      booking_date: "2026-09-10",
      booking_time: "14:00:00",
      performer_name: "Мастер",
      booking_code: "MIN-1",
    },
  };
  const html = telegramWidgetHtml(hostile, {
    manageUrl: "http://insecure.example/booking",
    contactUrl: "https://user:pass@t.me/master",
  });
  assertEquals(html.includes("<script>"), false);
  assertEquals(html.includes("<img"), false);
  assertEquals(html.includes("Массаж &amp; &lt;script&gt;"), true);
  assertEquals(html.includes("insecure.example"), false);
  assertEquals(html.includes("user:pass"), false);
  const caption = telegramWidgetCaption(hostile);
  assertEquals(caption.includes("<b>Подтвердите посещение</b>"), true);
  assertEquals(caption.includes("<script>"), false);
  assertEquals(caption.includes("&lt;script&gt;"), true);
  assertEquals(caption.length <= 1024, true);
});

Deno.test("Provider card opens the cabinet and worst-case card fits Telegram's compressed limit", () => {
  const long = "Очень длинное название услуги и прочие подробности ".repeat(20);
  const providerJob: NotificationJob = {
    ...job,
    kind: "booking_reminder",
    audience: "provider",
    message_payload: {
      client_name: long, client_phone: "+7 999 000-00-01", service_name: long,
      booking_date: "2026-12-18", booking_time: "10:00:00", performer_name: long, booking_code: "MIN-2B78AB00",
    },
  };
  const html = telegramWidgetHtml(providerJob);
  assertEquals(html.includes("https://aladushka9180-droid.github.io/anatomy-trainer/minuta-online-booking/provider.html"), true);
  assertEquals(html.includes("Скоро визит"), true);
  assertEquals(html.includes("Онлайн запись · мастеру"), true);
  const compressed = deflateSync(new TextEncoder().encode(html), { level: 9 }).length;
  assertEquals(compressed <= 4096, true);
  assertEquals(new TextEncoder().encode(html).length <= 32768, true);
});
