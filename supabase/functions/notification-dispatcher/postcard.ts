import { initWasm, Resvg } from "npm:@resvg/resvg-wasm@2.6.2";
import {
  INTER_BOLD_B64,
  INTER_EXTRABOLD_B64,
  INTER_REGULAR_B64,
  INTER_SEMIBOLD_B64,
} from "./postcard_fonts.ts";

export type PostcardRow = { label: string; value: string };
export type PostcardModel = {
  badge: string;
  title: string;
  service: string;
  rows: PostcardRow[];
  date: string;
  time: string;
  timeNote?: string;
};

export const POSTCARD_WIDTH = 360;
export const POSTCARD_SCALE = 3;

const PAD_X = 24;
const PAD_TOP = 36;
const PAD_BOTTOM = 48;
const CONTENT_WIDTH = POSTCARD_WIDTH - PAD_X * 2;
const EYEBROW = "ОНЛАЙН ЗАПИСЬ";

const RESVG_WASM_URL = "https://cdn.jsdelivr.net/npm/@resvg/resvg-wasm@2.6.2/index_bg.wasm";

type Weight = 400 | 600 | 700 | 800;

type FontMetrics = {
  unitsPerEm: number;
  ascent: number;
  descent: number;
  advances: Uint16Array;
  lastAdvance: number;
  cmap: Map<number, number>;
};

type LoadedFont = { bytes: Uint8Array; metrics: FontMetrics };

let fontCache: Record<Weight, LoadedFont> | null = null;

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function parseTtfFont(bytes: Uint8Array): FontMetrics {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const numTables = view.getUint16(4);
  const tables = new Map<string, { offset: number; length: number }>();
  for (let index = 0; index < numTables; index += 1) {
    const record = 12 + index * 16;
    const tag = String.fromCharCode(bytes[record], bytes[record + 1], bytes[record + 2], bytes[record + 3]);
    tables.set(tag, { offset: view.getUint32(record + 8), length: view.getUint32(record + 12) });
  }
  const head = tables.get("head");
  const hhea = tables.get("hhea");
  const hmtx = tables.get("hmtx");
  const cmapTable = tables.get("cmap");
  if (!head || !hhea || !hmtx || !cmapTable) throw new Error("postcard_font_invalid");
  const unitsPerEm = view.getUint16(head.offset + 18);
  const ascent = view.getInt16(hhea.offset + 4);
  const descent = view.getInt16(hhea.offset + 6);
  const numberOfHMetrics = view.getUint16(hhea.offset + 34);
  const advances = new Uint16Array(numberOfHMetrics);
  for (let glyph = 0; glyph < numberOfHMetrics; glyph += 1) {
    advances[glyph] = view.getUint16(hmtx.offset + glyph * 4);
  }
  const cmap = new Map<number, number>();
  const numSubtables = view.getUint16(cmapTable.offset + 2);
  let format12 = 0;
  let format4 = 0;
  for (let index = 0; index < numSubtables; index += 1) {
    const record = cmapTable.offset + 4 + index * 8;
    const platform = view.getUint16(record);
    const encoding = view.getUint16(record + 2);
    const subtable = cmapTable.offset + view.getUint32(record + 4);
    const format = view.getUint16(subtable);
    if (format === 12 && !format12 && ((platform === 3 && encoding === 10) || platform === 0)) format12 = subtable;
    if (format === 4 && !format4 && ((platform === 3 && encoding === 1) || platform === 0)) format4 = subtable;
  }
  if (format12) {
    const groups = view.getUint32(format12 + 12);
    for (let index = 0; index < groups; index += 1) {
      const offset = format12 + 16 + index * 12;
      const start = view.getUint32(offset);
      const end = view.getUint32(offset + 4);
      const startGlyph = view.getUint32(offset + 8);
      for (let code = start; code <= end; code += 1) cmap.set(code, startGlyph + (code - start));
    }
  } else if (format4) {
    const segCount = view.getUint16(format4 + 6) / 2;
    const endOffset = format4 + 14;
    const startOffset = endOffset + segCount * 2 + 2;
    const deltaOffset = startOffset + segCount * 2;
    const rangeOffset = deltaOffset + segCount * 2;
    for (let segment = 0; segment < segCount; segment += 1) {
      const end = view.getUint16(endOffset + segment * 2);
      const start = view.getUint16(startOffset + segment * 2);
      const delta = view.getInt16(deltaOffset + segment * 2);
      const range = view.getUint16(rangeOffset + segment * 2);
      for (let code = start; code <= end && code !== 0xffff; code += 1) {
        let glyph: number;
        if (range === 0) {
          glyph = (code + delta) & 0xffff;
        } else {
          const glyphIndex = view.getUint16(rangeOffset + segment * 2 + range + (code - start) * 2);
          glyph = glyphIndex === 0 ? 0 : (glyphIndex + delta) & 0xffff;
        }
        if (glyph) cmap.set(code, glyph);
      }
    }
  } else {
    throw new Error("postcard_font_cmap_missing");
  }
  return { unitsPerEm, ascent, descent, advances, lastAdvance: advances[numberOfHMetrics - 1], cmap };
}

function loadFonts(): Record<Weight, LoadedFont> {
  if (!fontCache) {
    const decode = (value: string): LoadedFont => {
      const bytes = decodeBase64(value);
      return { bytes, metrics: parseTtfFont(bytes) };
    };
    fontCache = {
      400: decode(INTER_REGULAR_B64),
      600: decode(INTER_SEMIBOLD_B64),
      700: decode(INTER_BOLD_B64),
      800: decode(INTER_EXTRABOLD_B64),
    };
  }
  return fontCache;
}

type FontStyle = { weight: Weight; size: number; color: string; letterSpacing: number; metrics: FontMetrics };

function fontStyle(weight: Weight, size: number, color: string, letterSpacing = 0): FontStyle {
  return { weight, size, color, letterSpacing, metrics: loadFonts()[weight].metrics };
}

function glyphAdvance(metrics: FontMetrics, codePoint: number): number {
  const glyph = metrics.cmap.get(codePoint) ?? 0;
  return glyph < metrics.advances.length ? metrics.advances[glyph] : metrics.lastAdvance;
}

function textWidth(text: string, style: FontStyle): number {
  const scale = style.size / style.metrics.unitsPerEm;
  let width = 0;
  let count = 0;
  for (const character of text) {
    width += glyphAdvance(style.metrics, character.codePointAt(0) ?? 0) * scale;
    count += 1;
  }
  return width + (count > 1 ? style.letterSpacing * (count - 1) : 0);
}

function baselineFromLineTop(style: FontStyle, lineHeight: number): number {
  const metrics = style.metrics;
  const scale = style.size / metrics.unitsPerEm;
  const contentHeight = (metrics.ascent - metrics.descent) * scale;
  return (lineHeight - contentHeight) / 2 + metrics.ascent * scale;
}

function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;",
  } as Record<string, string>)[character] ?? character);
}

function round(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

function breakLongWord(word: string, maxWidth: number, measure: (text: string) => number): string[] {
  if (measure(word) <= maxWidth) return [word];
  const parts: string[] = [];
  let piece = "";
  for (const character of word) {
    if (piece && measure(piece + character) > maxWidth) {
      parts.push(piece);
      piece = character;
    } else {
      piece += character;
    }
  }
  if (piece) parts.push(piece);
  return parts;
}

function wrapWords(words: string[], maxWidth: number, measure: (text: string) => number): string[] {
  if (!words.length) return [];
  const spaceWidth = measure(" ");
  const lines: string[] = [];
  let current = "";
  let currentWidth = 0;
  for (const word of words) {
    const wordWidth = measure(word);
    if (!current) {
      current = word;
      currentWidth = wordWidth;
    } else if (currentWidth + spaceWidth + wordWidth <= maxWidth + 0.01) {
      current += ` ${word}`;
      currentWidth += spaceWidth + wordWidth;
    } else {
      lines.push(current);
      current = word;
      currentWidth = wordWidth;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function ellipsize(line: string, maxWidth: number, measure: (text: string) => number): string {
  if (measure(`${line}…`) <= maxWidth) return `${line}…`;
  const words = line.split(" ");
  while (words.length > 1 && measure(`${words.join(" ")}…`) > maxWidth) words.pop();
  let result = words.join(" ");
  while (result.length > 1 && measure(`${result}…`) > maxWidth) result = result.slice(0, -1).trimEnd();
  return `${result}…`;
}

function layoutLines(words: string[], maxWidth: number, measure: (text: string) => number, maxLines: number): string[] {
  const broken = words.flatMap(word => breakLongWord(word, maxWidth, measure));
  const lines = wrapWords(broken, maxWidth, measure);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = ellipsize(kept[maxLines - 1], maxWidth, measure);
  return kept;
}

function splitWords(value: string): string[] {
  const normalized = value.replace(/\s+/g, " ").trim();
  return normalized ? normalized.split(" ") : [];
}

function wrapValue(
  words: string[],
  firstWidth: number,
  restWidth: number,
  measure: (text: string) => number,
  maxLines: number,
): string[] {
  const broken = words.flatMap(word => breakLongWord(word, Math.min(firstWidth, restWidth), measure));
  const lines: string[] = [];
  let current = "";
  let currentLimit = firstWidth;
  let currentWidth = 0;
  const spaceWidth = measure(" ");
  const push = () => {
    if (current) {
      lines.push(current);
      current = "";
      currentWidth = 0;
      currentLimit = restWidth;
    }
  };
  for (const word of broken) {
    const wordWidth = measure(word);
    if (!current) {
      current = word;
      currentWidth = wordWidth;
    } else if (currentWidth + spaceWidth + wordWidth <= currentLimit + 0.01) {
      current += ` ${word}`;
      currentWidth += spaceWidth + wordWidth;
    } else {
      push();
      current = word;
      currentWidth = wordWidth;
    }
  }
  push();
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = ellipsize(kept[maxLines - 1], restWidth, measure);
  return kept;
}

type TextElement = {
  x: number;
  y: number; // baseline
  text: string;
  style: FontStyle;
  anchor?: "middle";
};

function textSvg(element: TextElement): string {
  const { style } = element;
  const attributes = [
    `x="${round(element.x)}"`,
    `y="${round(element.y)}"`,
    `font-size="${round(style.size)}"`,
    `font-weight="${style.weight}"`,
    `fill="${style.color}"`,
  ];
  if (style.letterSpacing) attributes.push(`letter-spacing="${round(style.letterSpacing)}"`);
  if (element.anchor) attributes.push(`text-anchor="${element.anchor}"`);
  return `<text ${attributes.join(" ")}>${escapeXml(element.text)}</text>`;
}

export function buildPostcardSvg(model: PostcardModel): { svg: string; width: number; height: number } {
  const elements: string[] = [];
  let cursorY = PAD_TOP;

  // Header: eyebrow with dot on the left, white porcelain pill on the right.
  const headerHeight = 24;
  const eyebrowStyle = fontStyle(700, 12, "#a8255c", 1.2);
  const badgeStyle = fontStyle(700, 12, "#a32a60");
  const headerCenterY = cursorY + headerHeight / 2;
  elements.push(`<circle cx="${round(PAD_X + 3.75)}" cy="${round(headerCenterY)}" r="3.75" fill="#bf2f68"/>`);
  const eyebrowLineHeight = 15.6;
  const eyebrowLineTop = cursorY + (headerHeight - eyebrowLineHeight) / 2;
  elements.push(textSvg({
    x: PAD_X + 7.5 + 7,
    y: eyebrowLineTop + baselineFromLineTop(eyebrowStyle, eyebrowLineHeight),
    text: EYEBROW,
    style: eyebrowStyle,
  }));
  const badgeText = model.badge.replace(/\s+/g, " ").trim() || "Напоминание";
  const badgeWidth = textWidth(badgeText, badgeStyle) + 11 * 2 + 2;
  const badgeX = POSTCARD_WIDTH - PAD_X - badgeWidth;
  const badgeTextLineHeight = 15;
  elements.push(
    `<rect x="${round(badgeX)}" y="${round(cursorY)}" width="${round(badgeWidth)}" height="${headerHeight}" rx="12" fill="#ffffff" stroke="#f1b5cb" stroke-width="1"/>`,
  );
  elements.push(textSvg({
    x: badgeX + badgeWidth / 2,
    y: cursorY + 1 + 3 + baselineFromLineTop(badgeStyle, badgeTextLineHeight),
    text: badgeText,
    style: badgeStyle,
    anchor: "middle",
  }));
  cursorY += headerHeight + 10;

  // Title.
  const titleStyle = fontStyle(700, 24, "#2b2629", -0.48);
  const titleLineHeight = 24 * 1.15;
  for (const line of layoutLines(splitWords(model.title), CONTENT_WIDTH, text => textWidth(text, titleStyle), 2)) {
    elements.push(textSvg({
      x: PAD_X,
      y: cursorY + baselineFromLineTop(titleStyle, titleLineHeight),
      text: line,
      style: titleStyle,
    }));
    cursorY += titleLineHeight;
  }

  // Service.
  cursorY += 13;
  const serviceStyle = fontStyle(600, 18, "#302c30");
  const serviceLineHeight = 18 * 1.27;
  for (const line of layoutLines(splitWords(model.service), CONTENT_WIDTH, text => textWidth(text, serviceStyle), 3)) {
    elements.push(textSvg({
      x: PAD_X,
      y: cursorY + baselineFromLineTop(serviceStyle, serviceLineHeight),
      text: line,
      style: serviceStyle,
    }));
    cursorY += serviceLineHeight;
  }

  // Meta rows: muted label, pink separator dot, dark value.
  const metaLabelStyle = fontStyle(400, 15, "#6b5a63");
  const metaValueStyle = fontStyle(600, 15, "#302c30");
  const metaDotStyle = fontStyle(400, 15, "#c78fa5");
  const metaLineHeight = 15 * 1.4;
  const sepGap = 5;
  const dotWidth = textWidth("·", metaDotStyle);
  model.rows.forEach((row, index) => {
    cursorY += index === 0 ? 10 : 3;
    const label = row.label.replace(/\s+/g, " ").trim();
    const labelWidth = textWidth(label, metaLabelStyle);
    const valueX = PAD_X + labelWidth + sepGap + dotWidth + sepGap;
    const baseline = cursorY + baselineFromLineTop(metaLabelStyle, metaLineHeight);
    elements.push(textSvg({ x: PAD_X, y: baseline, text: label, style: metaLabelStyle }));
    elements.push(textSvg({ x: PAD_X + labelWidth + sepGap, y: baseline, text: "·", style: metaDotStyle }));
    const valueLines = wrapValue(
      splitWords(row.value),
      PAD_X + CONTENT_WIDTH - valueX,
      CONTENT_WIDTH,
      text => textWidth(text, metaValueStyle),
      2,
    );
    valueLines.forEach((line, lineIndex) => {
      const x = lineIndex === 0 ? valueX : PAD_X;
      const y = cursorY + lineIndex * metaLineHeight + baselineFromLineTop(metaValueStyle, metaLineHeight);
      elements.push(textSvg({ x, y, text: line, style: metaValueStyle }));
    });
    cursorY += Math.max(1, valueLines.length) * metaLineHeight;
  });

  // Hero date and time.
  cursorY += 26;
  const heroHeight = 32;
  const heroTop = cursorY;
  const dateStyle = fontStyle(800, 26, "#a32a60", -0.26);
  const timeStyle = fontStyle(800, 32, "#a32a60", -0.32);
  const heroBaseline = heroTop + baselineFromLineTop(timeStyle, 32);
  const date = model.date.replace(/\s+/g, " ").trim();
  const time = model.time.replace(/\s+/g, " ").trim();
  const dateWidth = textWidth(date, dateStyle);
  elements.push(textSvg({ x: PAD_X, y: heroBaseline, text: date, style: dateStyle }));
  const heroDotX = PAD_X + dateWidth + 14 + 3;
  elements.push(`<circle cx="${round(heroDotX)}" cy="${round(heroTop + heroHeight / 2)}" r="3" fill="#cf7a9c"/>`);
  elements.push(textSvg({ x: PAD_X + dateWidth + 14 + 6 + 14, y: heroBaseline, text: time, style: timeStyle }));
  cursorY += heroHeight;

  const timeNote = (model.timeNote || "").replace(/\s+/g, " ").trim();
  if (timeNote) {
    cursorY += 5;
    const noteStyle = fontStyle(600, 12, "#a8255c");
    const noteLineHeight = 16;
    for (const line of layoutLines(splitWords(timeNote), CONTENT_WIDTH, text => textWidth(text, noteStyle), 1)) {
      elements.push(textSvg({
        x: PAD_X,
        y: cursorY + baselineFromLineTop(noteStyle, noteLineHeight),
        text: line,
        style: noteStyle,
      }));
      cursorY += noteLineHeight;
    }
  }

  const height = Math.ceil(cursorY + PAD_BOTTOM);
  const width = POSTCARD_WIDTH;

  const angle = (165 * Math.PI) / 180;
  const dirX = Math.sin(angle);
  const dirY = -Math.cos(angle);
  const lineLength = Math.abs(width * dirX) + Math.abs(height * dirY);
  const x1 = width / 2 - (dirX * lineLength) / 2;
  const y1 = height / 2 - (dirY * lineLength) / 2;
  const x2 = width / 2 + (dirX * lineLength) / 2;
  const y2 = height / 2 + (dirY * lineLength) / 2;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Inter">`
    + `<defs>`
    + `<linearGradient id="bg" gradientUnits="userSpaceOnUse" x1="${round(x1)}" y1="${round(y1)}" x2="${round(x2)}" y2="${round(y2)}">`
    + `<stop offset="0" stop-color="#ffe9f1"/><stop offset="0.48" stop-color="#fff5f8"/><stop offset="1" stop-color="#ffe8f0"/>`
    + `</linearGradient>`
    + `<radialGradient id="glowTop" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="translate(${width} 0) scale(${round(width * 0.95)} ${round(height * 0.85)})">`
    + `<stop offset="0" stop-color="#ffd2e2"/><stop offset="0.62" stop-color="#ffd2e2" stop-opacity="0"/>`
    + `</radialGradient>`
    + `<radialGradient id="glowBottom" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="translate(0 ${height}) scale(${round(width * 0.85)} ${round(height * 0.8)})">`
    + `<stop offset="0" stop-color="#ffd7e6"/><stop offset="0.64" stop-color="#ffd7e6" stop-opacity="0"/>`
    + `</radialGradient>`
    + `</defs>`
    + `<rect width="${width}" height="${height}" fill="url(#bg)"/>`
    + `<rect width="${width}" height="${height}" fill="url(#glowTop)"/>`
    + `<rect width="${width}" height="${height}" fill="url(#glowBottom)"/>`
    + elements.join("")
    + `</svg>`;
  return { svg, width, height };
}

let wasmReady: Promise<void> | null = null;

function ensureWasm(): Promise<void> {
  if (!wasmReady) {
    wasmReady = initWasm(RESVG_WASM_URL).catch(error => {
      wasmReady = null;
      throw error;
    });
  }
  return wasmReady;
}

export async function renderPostcardPng(model: PostcardModel): Promise<Uint8Array> {
  await ensureWasm();
  const { svg } = buildPostcardSvg(model);
  const fonts = loadFonts();
  const resvg = new Resvg(svg, {
    font: {
      fontBuffers: [fonts[400].bytes, fonts[600].bytes, fonts[700].bytes, fonts[800].bytes],
      loadSystemFonts: false,
      defaultFontFamily: "Inter",
    },
    fitTo: { mode: "width", value: POSTCARD_WIDTH * POSTCARD_SCALE },
  });
  return resvg.render().asPng();
}
