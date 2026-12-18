import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import {
  DEFAULT_VISIT_ADDRESS,
  deliverNotification,
  reminderCaption,
  reminderPostcard,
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

const reminderJob: NotificationJob = {
  ...job,
  event_key: "booking:test:booking_reminder:client:telegram",
  kind: "booking_reminder",
  message_payload: {
    client_name: "Тестовый клиент",
    client_phone: "+7 999 000-00-01",
    service_name: "Массаж спины, рук и головы",
    booking_date: "2026-12-18",
    booking_time: "10:00:00",
    performer_name: "Рамиль",
    booking_code: "MIN-2B78AB00",
  },
};

const manageUrl = "https://aladushka9180-droid.github.io/anatomy-trainer/minuta-online-booking/booking.html#token=00000000-0000-4000-8000-000000000003";
const providerCabinetUrl = "https://aladushka9180-droid.github.io/anatomy-trainer/minuta-online-booking/provider.html";
const beforeVisit = new Date("2026-12-17T09:00:00Z");
const clientCaption = [
  "Тестовый клиент, добрый день! Будем ждать вас завтра, 18 декабря (пятница), в 10:00.",
  "Если планы изменились, перенести запись можно кнопкой ниже.",
].join("\n");

function telegramFetchMock(handler: (url: string) => Response | Promise<Response>) {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith("https://api.telegram.org/")) {
      calls.push({ url, init });
      return await handler(url);
    }
    return await originalFetch(input, init);
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = originalFetch; } };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

Deno.test("Telegram acceptance is sent, never delivered", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => Promise.resolve(jsonResponse({ ok:true, result:{ message_id:42 } }));
  try {
    const result = await deliverNotification(job, { telegram:{ token:"test-token" } });
    assertEquals(result, { ok:true, deliveryState:"sent", providerMessageId:"42" });
  } finally { globalThis.fetch = originalFetch; }
});

Deno.test("Gateway marks delivered only with explicit receipt evidence", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => Promise.resolve(jsonResponse({
    id:"mail-42", delivery_status:"delivered", delivered_at:"2026-09-05T10:00:00Z", receipt_source:"gateway_webhook",
  }));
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

Deno.test("Client booking reminder sends the pink photo postcard with caption and buttons", async () => {
  const mock = telegramFetchMock(() => jsonResponse({ ok: true, result: { message_id: 501 } }));
  try {
    const result = await deliverNotification(reminderJob, { telegram: { token: "test-token" } }, {
      manageUrl,
      contactUrl: "https://t.me/master_example",
    }, beforeVisit);
    assertEquals(result, { ok: true, deliveryState: "sent", providerMessageId: "501", transport: "photo" });
    assertEquals(mock.calls.length, 1);
    assert(mock.calls[0].url.endsWith("/sendPhoto"));
    const form = mock.calls[0].init?.body as FormData;
    assertEquals(form.get("chat_id"), "12345");
    assertEquals(form.get("caption"), clientCaption);
    assertEquals(JSON.parse(String(form.get("reply_markup"))), {
      inline_keyboard: [
        [{ text: "Управлять записью", url: manageUrl }],
        [{ text: "Написать мастеру", url: "https://t.me/master_example" }],
      ],
    });
    const photo = form.get("photo") as File;
    assertEquals(photo.type, "image/png");
    const bytes = new Uint8Array(await photo.arrayBuffer());
    assertEquals(Array.from(bytes.slice(0, 8)), [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    assertEquals(view.getUint32(16), 1080);
    assertEquals(view.getUint32(20), 885);
  } finally { mock.restore(); }
});

Deno.test("Provider booking reminder uses the provider caption and cabinet button", async () => {
  const mock = telegramFetchMock(() => jsonResponse({ ok: true, result: { message_id: 502 } }));
  try {
    const result = await deliverNotification(
      { ...reminderJob, audience: "provider", event_key: "booking:test:booking_reminder:provider:telegram" },
      { telegram: { token: "test-token" } },
    );
    assertEquals(result, { ok: true, deliveryState: "sent", providerMessageId: "502", transport: "photo" });
    assertEquals(mock.calls.length, 1);
    assert(mock.calls[0].url.endsWith("/sendPhoto"));
    const form = mock.calls[0].init?.body as FormData;
    assertEquals(form.get("caption"), "Напоминание: Тестовый клиент · 18.12, 10:00");
    assertEquals(JSON.parse(String(form.get("reply_markup"))), {
      inline_keyboard: [[{ text: "Управлять записью", url: providerCabinetUrl }]],
    });
  } finally { mock.restore(); }
});

Deno.test("Reminder address prefers the payload address over the default", () => {
  const customJob: NotificationJob = {
    ...reminderJob,
    message_payload: { ...reminderJob.message_payload, address: "  Воткинск, ул. Ленина, 1  " },
  };
  const model = reminderPostcard(customJob);
  assertEquals(model.rows.find(row => row.label === "Адрес")?.value, "Воткинск, ул. Ленина, 1");
  assertEquals(model.date, "18.12.2026");
  assertEquals(model.time, "10:00");
  assert(!JSON.stringify(model).includes("Ижевску"));
  const providerModel = reminderPostcard({ ...reminderJob, audience: "provider" });
  assertEquals(providerModel.date, "18.12.2026");
  assertEquals(providerModel.time, "10:00");
  assertEquals(reminderCaption(customJob, { now: beforeVisit }), [
    "Тестовый клиент, добрый день! Будем ждать вас завтра, 18 декабря (пятница), в 10:00.",
  ].join("\n"));
});

Deno.test("Client reminder caption leaves master, address and service to the postcard", () => {
  const caption = reminderCaption(reminderJob, { now: beforeVisit, links: { manageUrl } });
  assert(!caption.includes("Мастер"));
  assert(!caption.includes("Рамиль"));
  assert(!caption.includes("Адрес"));
  assert(!caption.includes(DEFAULT_VISIT_ADDRESS));
  assert(!caption.includes("Массаж"));
});

Deno.test("Client reminder caption uses the explicit date when the visit is not tomorrow", () => {
  const caption = reminderCaption(reminderJob, { now: new Date("2026-12-16T09:00:00Z") });
  assertEquals(caption.split("\n")[0],
    "Тестовый клиент, добрый день! Будем ждать вас 18 декабря (пятница), в 10:00.");
});

Deno.test("Client reminder caption says сегодня on the visit day in Samara time", () => {
  const caption = reminderCaption(reminderJob, { now: new Date("2026-12-17T21:30:00Z") });
  assertEquals(caption.split("\n")[0],
    "Тестовый клиент, добрый день! Будем ждать вас сегодня, 18 декабря (пятница), в 10:00.");
});

Deno.test("Client reminder caption greets politely without a name or performer", () => {
  const bareJob: NotificationJob = {
    ...reminderJob,
    message_payload: {
      service_name: "Консультация",
      booking_date: "2026-12-18",
      booking_time: "10:00:00",
    },
  };
  assertEquals(reminderCaption(bareJob, { now: beforeVisit }),
    "Здравствуйте! Будем ждать вас завтра, 18 декабря (пятница), в 10:00.");
});

Deno.test("Client reminder caption shows only the client's local time in another time zone", () => {
  const vladivostok: NotificationJob = {
    ...reminderJob,
    message_payload: { ...reminderJob.message_payload, client_timezone: "Asia/Vladivostok" },
  };
  const vladivostokCaption = reminderCaption(vladivostok, { now: beforeVisit });
  assertEquals(vladivostokCaption.split("\n")[0],
    "Тестовый клиент, добрый день! Будем ждать вас завтра, 18 декабря (пятница), в 16:00.");
  assert(!vladivostokCaption.includes("Ижевск"));
  assert(!vladivostokCaption.includes("вашему времени"));
  const moscow: NotificationJob = {
    ...reminderJob,
    message_payload: { ...reminderJob.message_payload, client_timezone: "Europe/Moscow" },
  };
  assertEquals(reminderCaption(moscow, { now: beforeVisit }).split("\n")[0],
    "Тестовый клиент, добрый день! Будем ждать вас завтра, 18 декабря (пятница), в 09:00.");
  const dubai: NotificationJob = {
    ...reminderJob,
    message_payload: { ...reminderJob.message_payload, client_timezone: "Asia/Dubai" },
  };
  assertEquals(reminderCaption(dubai, { now: beforeVisit }).split("\n")[0],
    "Тестовый клиент, добрый день! Будем ждать вас завтра, 18 декабря (пятница), в 10:00.");
});

Deno.test("Client reminder caption switches the day wording and date for a far time zone", () => {
  const losAngeles: NotificationJob = {
    ...reminderJob,
    message_payload: { ...reminderJob.message_payload, client_timezone: "America/Los_Angeles" },
  };
  const caption = reminderCaption(losAngeles, { now: beforeVisit });
  assertEquals(caption.split("\n")[0],
    "Тестовый клиент, добрый день! Будем ждать вас сегодня, 17 декабря (четверг), в 22:00.");
  assert(!caption.includes("Ижевск"));
});

Deno.test("Client reminder caption follows the client's calendar for сегодня/завтра", () => {
  const kamchatka: NotificationJob = {
    ...reminderJob,
    message_payload: { ...reminderJob.message_payload, client_timezone: "Asia/Kamchatka" },
  };
  const caption = reminderCaption(kamchatka, { now: new Date("2026-12-17T13:00:00Z") });
  assertEquals(caption.split("\n")[0],
    "Тестовый клиент, добрый день! Будем ждать вас сегодня, 18 декабря (пятница), в 18:00.");
});

Deno.test("Client reminder caption ignores missing, local or invalid time zones", () => {
  const expected = "Тестовый клиент, добрый день! Будем ждать вас завтра, 18 декабря (пятница), в 10:00.";
  for (const zone of ["Europe/Samara", "Not/A_Zone", "Europe/Samara;", "", "x".repeat(80)]) {
    const zoned: NotificationJob = {
      ...reminderJob,
      message_payload: { ...reminderJob.message_payload, client_timezone: zone },
    };
    assertEquals(reminderCaption(zoned, { now: beforeVisit }).split("\n")[0], expected, zone);
  }
});

Deno.test("Client postcard shows the client's local date and time without zone labels", () => {
  const vladivostok = reminderPostcard({
    ...reminderJob,
    message_payload: { ...reminderJob.message_payload, client_timezone: "Asia/Vladivostok" },
  });
  assertEquals(vladivostok.date, "18.12.2026");
  assertEquals(vladivostok.time, "16:00");
  assert(!JSON.stringify(vladivostok).includes("UTC"));
  assert(!JSON.stringify(vladivostok).includes("по Ижевску"));

  const losAngeles = reminderPostcard({
    ...reminderJob,
    message_payload: { ...reminderJob.message_payload, client_timezone: "America/Los_Angeles" },
  });
  assertEquals(losAngeles.date, "17.12.2026");
  assertEquals(losAngeles.time, "22:00");

  const provider = reminderPostcard({
    ...reminderJob,
    audience: "provider",
    message_payload: { ...reminderJob.message_payload, client_timezone: "Asia/Vladivostok" },
  });
  assertEquals(provider.date, "18.12.2026");
  assertEquals(provider.time, "10:00");
});

Deno.test("Client postcard keeps the salon time for missing, local or invalid time zones", () => {
  for (const zone of ["Europe/Samara", "Not/A_Zone", "Europe/Samara;", "", "x".repeat(80)]) {
    const model = reminderPostcard({
      ...reminderJob,
      message_payload: { ...reminderJob.message_payload, client_timezone: zone },
    });
    assertEquals(model.date, "18.12.2026", zone);
    assertEquals(model.time, "10:00", zone);
  }
});

Deno.test("Reminder falls back to text when Telegram rejects the photo", async () => {
  let call = 0;
  const mock = telegramFetchMock(() => {
    call += 1;
    if (call === 1) return jsonResponse({ ok: false, error_code: 400, description: "Bad Request: wrong file identifier" }, 400);
    return jsonResponse({ ok: true, result: { message_id: 503 } });
  });
  try {
    const result = await deliverNotification(reminderJob, { telegram: { token: "test-token" } }, undefined, beforeVisit);
    assertEquals(result, { ok: true, deliveryState: "sent", providerMessageId: "503", transport: "text" });
    assertEquals(mock.calls.length, 2);
    assert(mock.calls[0].url.endsWith("/sendPhoto"));
    assert(mock.calls[1].url.endsWith("/sendMessage"));
    const textBody = JSON.parse(String(mock.calls[1].init?.body));
    assertEquals(textBody.chat_id, "12345");
    assertEquals(textBody.text, `<b>Напоминание о записи</b>\n\n${[
      "Тестовый клиент, добрый день! Будем ждать вас завтра, 18 декабря (пятница), в 10:00.",
    ].join("\n")}`);
    assertEquals(textBody.reply_markup, undefined);
  } finally { mock.restore(); }
});

Deno.test("Client reminder text fallback repeats the warm wording with the same buttons", async () => {
  let call = 0;
  const mock = telegramFetchMock(() => {
    call += 1;
    if (call === 1) return jsonResponse({ ok: false, error_code: 400, description: "Bad Request: wrong file identifier" }, 400);
    return jsonResponse({ ok: true, result: { message_id: 504 } });
  });
  try {
    const result = await deliverNotification(reminderJob, { telegram: { token: "test-token" } }, {
      manageUrl,
      contactUrl: "https://t.me/master_example",
    }, beforeVisit);
    assertEquals(result, { ok: true, deliveryState: "sent", providerMessageId: "504", transport: "text" });
    const textBody = JSON.parse(String(mock.calls[1].init?.body));
    assertEquals(textBody.text, `<b>Напоминание о записи</b>\n\n${clientCaption}`);
    assertEquals(textBody.reply_markup, {
      inline_keyboard: [
        [{ text: "Управлять записью", url: manageUrl }],
        [{ text: "Написать мастеру", url: "https://t.me/master_example" }],
      ],
    });
  } finally { mock.restore(); }
});

Deno.test("Client reminder text fallback escapes client-supplied fields", async () => {
  let call = 0;
  const mock = telegramFetchMock(() => {
    call += 1;
    if (call === 1) return jsonResponse({ ok: false, error_code: 400, description: "Bad Request" }, 400);
    return jsonResponse({ ok: true, result: { message_id: 505 } });
  });
  try {
    const htmlJob: NotificationJob = {
      ...reminderJob,
      message_payload: { ...reminderJob.message_payload, client_name: "Аня <3 & Ко" },
    };
    await deliverNotification(htmlJob, { telegram: { token: "test-token" } }, undefined, beforeVisit);
    const textBody = JSON.parse(String(mock.calls[1].init?.body));
    assertStringIncludes(String(textBody.text), "Аня &lt;3 &amp; Ко, добрый день!");
  } finally { mock.restore(); }
});

Deno.test("Ambiguous photo send is quarantined and never falls back to text", async () => {
  const mock = telegramFetchMock(() => Promise.reject(new TypeError("connection reset after write")));
  try {
    const result = await deliverNotification(reminderJob, { telegram: { token: "test-token" } });
    assertEquals(result.ok, false);
    assertEquals(result.errorCode, "telegram_delivery_unknown");
    assertEquals(result.retryable, false);
    assertEquals(mock.calls.length, 1);
    assert(mock.calls[0].url.endsWith("/sendPhoto"));
  } finally { mock.restore(); }
});

Deno.test("Blocked recipient on a photo reminder reports telegram_403 without a text fallback", async () => {
  const mock = telegramFetchMock(() =>
    jsonResponse({ ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" }, 403));
  try {
    const result = await deliverNotification(reminderJob, { telegram: { token: "test-token" } });
    assertEquals(result.ok, false);
    assertEquals(result.errorCode, "telegram_403");
    assertEquals(mock.calls.length, 1);
    assert(mock.calls[0].url.endsWith("/sendPhoto"));
  } finally { mock.restore(); }
});
