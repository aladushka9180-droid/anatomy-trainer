import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { buildPostcardSvg, POSTCARD_SCALE, POSTCARD_WIDTH, renderPostcardPng, type PostcardModel } from "./postcard.ts";

const clientModel: PostcardModel = {
  badge: "Ждём вас",
  title: "Напоминание о записи",
  service: "Массаж спины, рук и головы",
  rows: [
    { label: "Мастер", value: "Рамиль" },
    { label: "Адрес", value: "Ижевск, ул. Карла Маркса, 304б" },
  ],
  date: "18.12.2026",
  time: "10:00",
  timeNote: "по Ижевску (UTC+4)",
};

const providerModel: PostcardModel = {
  badge: "Скоро визит",
  title: "Напоминание о записи",
  service: "Массаж спины, рук и головы",
  rows: [
    { label: "Клиент", value: "Тестовый клиент" },
    { label: "Телефон", value: "+7 999 000-00-01" },
  ],
  date: "18.12.2026",
  time: "10:00",
};

Deno.test("Client postcard matches the approved 360x316 geometry with the Izhevsk note", () => {
  const built = buildPostcardSvg(clientModel);
  assertEquals(built.width, 360);
  assertEquals(built.height, 316);
  assertStringIncludes(built.svg, "ОНЛАЙН ЗАПИСЬ");
  assertStringIncludes(built.svg, "Ждём вас");
  assertStringIncludes(built.svg, "18.12.2026");
  assertStringIncludes(built.svg, "10:00");
  assertStringIncludes(built.svg, "по Ижевску (UTC+4)");
  assertStringIncludes(built.svg, "Ижевск, ул. Карла Маркса, 304б");
  assertStringIncludes(built.svg, 'font-weight="800"');
});

Deno.test("Provider postcard keeps its 360x295 height without the time note", () => {
  const built = buildPostcardSvg(providerModel);
  assertEquals(built.height, 295);
  assertStringIncludes(built.svg, "Скоро визит");
  assertStringIncludes(built.svg, "Тестовый клиент");
  assertStringIncludes(built.svg, "+7 999 000-00-01");
  assert(!built.svg.includes("Адрес"));
  assert(!built.svg.includes("по Ижевску"));
});

Deno.test("Long service and address wrap inside the card and end with ellipsis", () => {
  const built = buildPostcardSvg({
    ...clientModel,
    service: "Глубокий восстанавливающий массаж спины, шейно-воротниковой зоны, рук и головы с элементами лимфодренажа и миофасциальной терапии",
    rows: [
      { label: "Мастер", value: "Рамиль" },
      { label: "Адрес", value: "Ижевск, ул. Карла Маркса, 304б, второй этаж, кабинет 12, вход со двора" },
    ],
  });
  assert(built.height > 316 && built.height <= 480, `unexpected height ${built.height}`);
  assertStringIncludes(built.svg, "…");
});

Deno.test("Markup characters are escaped in the SVG text", () => {
  const built = buildPostcardSvg({ ...clientModel, service: 'Массаж <VIP> & "подарок"' });
  assertStringIncludes(built.svg, "Массаж &lt;VIP&gt; &amp; &quot;подарок&quot;");
  assert(!built.svg.includes("<VIP>"));
});

Deno.test("Rendered postcard PNG is 1080 px wide at 3x and keeps both heights equal", async () => {
  const clientPng = await renderPostcardPng(clientModel);
  const clientView = new DataView(clientPng.buffer, clientPng.byteOffset, clientPng.byteLength);
  assertEquals(Array.from(clientPng.slice(0, 8)), [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assertEquals(clientView.getUint32(16), POSTCARD_WIDTH * POSTCARD_SCALE);
  assertEquals(clientView.getUint32(20), 316 * POSTCARD_SCALE);
  assert(clientPng.length > 50_000, `png too small: ${clientPng.length}`);

  const providerPng = await renderPostcardPng(providerModel);
  const providerView = new DataView(providerPng.buffer, providerPng.byteOffset, providerPng.byteLength);
  assertEquals(providerView.getUint32(16), POSTCARD_WIDTH * POSTCARD_SCALE);
  assertEquals(providerView.getUint32(20), 295 * POSTCARD_SCALE);
});
