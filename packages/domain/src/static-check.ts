// publish_game が受け取る HTML の静的解析（game-contract.md A.2, A.3, A.5, A.11）。
// 字句レベルの検査で、難読化は見抜かない。本当の防御線はサンドボックス（security.md）。
// 役割は、善意の作者が契約に合わないゲームを投稿するのを防ぎ、直し方を伝えること。

import { BGM_NAMES } from "./bgm.ts";
import { FORBIDDEN_IDENTIFIERS } from "./forbidden-identifiers.ts";
import type { GameMeta, InputKind } from "./session.ts";
import { SFX_NAMES } from "./sfx.ts";

/** コードの上限（gzip 前、UTF-8 バイト数）。gc#A.2 */
export const CODE_MAX_BYTES = 128 * 1024;
/** gf:duration の範囲（論理フレーム。60 フレーム = 1 秒）。gc#A.3 */
export const DURATION_MIN = 180;
export const DURATION_MAX = 600;
/** gf:verb の長さ（書記素クラスタ数）。gc#A.3 */
export const VERB_MAX_CHARS = 8;
/** 受理する入力種別。tilt は gc#A.3 により現在拒否 */
export const ACCEPTED_INPUTS: readonly InputKind[] = ["tap", "hold", "swipe", "drag", "stick"];
/** 使わない要素。gc#A.5 */
export const FORBIDDEN_ELEMENTS: readonly string[] = ["form", "iframe", "object", "embed"];

/** gc#A.11 の表 */
export type FindingCode =
  | "SIZE"
  | "META_TITLE"
  | "META_DURATION"
  | "META_VERB"
  | "META_INPUT"
  | "FORBIDDEN_API"
  | "FORBIDDEN_ELEMENT"
  | "EXTERNAL_REF"
  | "DIRECT_INPUT"
  | "NO_SCORE"
  | "VIEWPORT"
  | "UNKNOWN_SFX"
  | "UNKNOWN_BGM"
  | "SELF_AUDIO";

export interface Finding {
  code: FindingCode;
  /** 何が問題か。作者（と作者を使う AI）が読む日本語 */
  message: string;
  /** どう直せばよいか。空にしない（gc#A.11） */
  fix: string;
  /** 最初に見つかった行（1 始まり）。位置が特定できるものだけ */
  line?: number;
}

export type StaticCheckResult =
  | {
      ok: true;
      meta: GameMeta;
      /** `gf:deterministic`。省略時は true。`false` と宣言したゲームは点数の検証対象外（gc#A.3、A.9） */
      deterministic: boolean;
      warnings: Finding[];
    }
  | { ok: false; errors: Finding[]; warnings: Finding[] };

/** UTF-8 でのバイト数。TextEncoder に依存しない（domain は lib を持たない） */
export function utf8ByteLength(s: string): number {
  let n = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0) ?? 0;
    n += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return n;
}

export function staticCheck(html: string): StaticCheckResult {
  const errors: Finding[] = [];
  const warnings: Finding[] = [];

  checkSize(html, errors);
  const title = checkTitle(html, errors);
  const metas = readMetas(html);
  const duration = checkDuration(metas.get("gf:duration"), errors);
  const verb = checkVerb(metas.get("gf:verb"), errors);
  const input = checkInput(metas.get("gf:input"), errors);
  // gf:target は廃止（#254、gc#B.14）。要求せず、書いてあっても読まない
  checkForbiddenIdentifiers(html, errors);
  checkForbiddenElements(html, errors);
  checkExternalRefs(html, errors);
  checkDirectInput(html, warnings);
  checkNoScore(html, warnings);
  checkViewport(html, metas, warnings);
  checkUnknownSfx(html, warnings);
  checkUnknownBgm(html, metas, warnings);
  checkSelfAudio(html, warnings);

  if (
    errors.length > 0 ||
    title === undefined ||
    duration === undefined ||
    verb === undefined ||
    input === undefined
  ) {
    return { ok: false, errors, warnings };
  }
  const deterministic = metas.get("gf:deterministic")?.trim().toLowerCase() !== "false";
  return { ok: true, meta: { title, verb, input, duration }, deterministic, warnings };
}

function checkSize(html: string, errors: Finding[]): void {
  const bytes = utf8ByteLength(html);
  if (bytes > CODE_MAX_BYTES) {
    errors.push({
      code: "SIZE",
      message: `index.html が ${bytes} バイトあり、上限の ${CODE_MAX_BYTES} バイト（128 KB）を超えています。`,
      fix: "画像・音声・フォントは data: URI にせずアセット（./assets/）に分けてください。コードはコメントや未使用の部分を削ると小さくなります。",
    });
  }
}

function checkTitle(html: string, errors: Finding[]): string | undefined {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(
    blankElementBodies(blankHtmlComments(html), ["script", "style"]),
  );
  const title = m?.[1]?.trim();
  if (!title) {
    errors.push({
      code: "META_TITLE",
      message: "<title> がありません（または空です）。",
      fix: "<head> に <title>ゲーム名</title> を入れてください。",
    });
    return undefined;
  }
  return title;
}

/** `<meta name=... content=...>` を name → content の表にする。属性の順序と引用符の有無を問わない */
function readMetas(html: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const { name: el, tag } of startTags(markupOnly(html))) {
    if (el !== "meta") continue;
    const attrs = readAttrs(tag);
    const name = attrs.get("name");
    const content = attrs.get("content");
    if (name !== undefined && content !== undefined && !out.has(name)) out.set(name, content);
  }
  return out;
}

const ATTR_RE = /([^\s"'<>\/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;

/** 開始タグ（引用符の中の `>` や `<form>` でタグは終わらないし始まらない） */
const START_TAG_RE = /<([a-zA-Z][\w:-]*)(?:[^>"']|"[^"]*"|'[^']*')*>/g;

function* startTags(text: string): Generator<{ name: string; tag: string; index: number }> {
  for (const m of text.matchAll(START_TAG_RE)) {
    yield { name: (m[1] ?? "").toLowerCase(), tag: m[0], index: m.index };
  }
}

function readAttrs(tag: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of tag.matchAll(ATTR_RE)) {
    const key = m[1]?.toLowerCase();
    if (key === undefined) continue;
    out.set(key, m[2] ?? m[3] ?? m[4] ?? "");
  }
  return out;
}

const DURATION_FIX = `<head> に <meta name="gf:duration" content="300"> のように、${DURATION_MIN}〜${DURATION_MAX} の整数（フレーム数。60 フレーム = 1 秒）を書いてください。`;

function checkDuration(raw: string | undefined, errors: Finding[]): number | undefined {
  const range = `${DURATION_MIN}〜${DURATION_MAX}`;
  if (raw === undefined) {
    errors.push({
      code: "META_DURATION",
      message: `gf:duration がありません。ゲームの長さは ${range} フレームの範囲で宣言が必要です。`,
      fix: DURATION_FIX,
    });
    return undefined;
  }
  const t = raw.trim();
  if (!/^\d+$/.test(t)) {
    errors.push({
      code: "META_DURATION",
      message: `gf:duration の値「${raw}」は整数ではありません。${range} の整数を指定してください。`,
      fix: DURATION_FIX,
    });
    return undefined;
  }
  const n = Number(t);
  if (n < DURATION_MIN || n > DURATION_MAX) {
    errors.push({
      code: "META_DURATION",
      message: `gf:duration の値 ${n} は範囲外です。${range} フレーム（3〜10 秒）にしてください。`,
      fix: DURATION_FIX,
    });
    return undefined;
  }
  return n;
}

/** 書記素クラスタ数。gf:verb の長さはこれで数える（SDK のスキーマも同じ関数を使う） */
export function graphemeCount(s: string): number {
  const seg = new Intl.Segmenter("ja", { granularity: "grapheme" });
  let n = 0;
  for (const _ of seg.segment(s)) n++;
  return n;
}

const VERB_FIX = `<head> に <meta name="gf:verb" content="押せ！"> のように、1〜${VERB_MAX_CHARS} 文字の命令形を書いてください。幕間に大きく表示されます。`;

function checkVerb(raw: string | undefined, errors: Finding[]): string | undefined {
  if (raw === undefined) {
    errors.push({ code: "META_VERB", message: "gf:verb がありません。", fix: VERB_FIX });
    return undefined;
  }
  const verb = raw.trim();
  const len = graphemeCount(verb);
  if (len === 0) {
    errors.push({ code: "META_VERB", message: "gf:verb が空です。", fix: VERB_FIX });
    return undefined;
  }
  if (len > VERB_MAX_CHARS) {
    errors.push({
      code: "META_VERB",
      message: `gf:verb「${verb}」は ${len} 文字で、上限の ${VERB_MAX_CHARS} 文字を超えています。`,
      fix: VERB_FIX,
    });
    return undefined;
  }
  return verb;
}

const INPUT_FIX = `<head> に <meta name="gf:input" content="tap"> のように、${ACCEPTED_INPUTS.join(" / ")} のいずれか 1 つを書いてください。`;

function checkInput(raw: string | undefined, errors: Finding[]): InputKind | undefined {
  if (raw === undefined) {
    errors.push({ code: "META_INPUT", message: "gf:input がありません。", fix: INPUT_FIX });
    return undefined;
  }
  const v = raw.trim();
  if (v === "tilt") {
    errors.push({
      code: "META_INPUT",
      message: "gf:input の tilt（傾き）は現在受け付けていません。",
      fix: INPUT_FIX,
    });
    return undefined;
  }
  const hit = ACCEPTED_INPUTS.find((k) => k === v);
  if (hit === undefined) {
    errors.push({
      code: "META_INPUT",
      message: `gf:input の値「${raw}」は使えません。`,
      fix: INPUT_FIX,
    });
    return undefined;
  }
  return hit;
}

/** 検査対象のコード片（script の中身と on* 属性の値）。行番号は HTML 全体での位置 */
interface CodeChunk {
  code: string;
  /** HTML 全体でのオフセット（行番号計算用） */
  offset: number;
}

function collectCode(html: string): CodeChunk[] {
  const chunks: CodeChunk[] = [];
  for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    if (m.index === undefined) continue;
    chunks.push({ code: m[1] ?? "", offset: m.index + m[0].indexOf(m[1] ?? "") });
  }
  // on* 属性（inline handler）
  for (const tag of html.matchAll(/<[a-zA-Z][^>]*>/g)) {
    if (tag.index === undefined || /^<script\b/i.test(tag[0])) continue;
    for (const a of tag[0].matchAll(/\son[a-z]+\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi)) {
      const v = a[1] ?? a[2] ?? a[3] ?? "";
      chunks.push({ code: v, offset: tag.index + (a.index ?? 0) });
    }
  }
  return chunks;
}

/**
 * コメントと文字列リテラルを同じ長さの空白に置き換える（行番号を保つ）。
 * テンプレートリテラルの ${} の中身は検査しない（割り切り。gc#A.11「字句レベル」）。
 */
export function blankCommentsAndStrings(code: string): string {
  let out = "";
  let i = 0;
  const n = code.length;
  const blank = (s: string) => s.replace(/[^\n]/g, " ");
  while (i < n) {
    const c = code[i] as string;
    const next = code[i + 1];
    if (c === "/" && next === "/") {
      const end = code.indexOf("\n", i);
      const stop = end === -1 ? n : end;
      out += blank(code.slice(i, stop));
      i = stop;
    } else if (c === "/" && next === "*") {
      const end = code.indexOf("*/", i + 2);
      const stop = end === -1 ? n : end + 2;
      out += blank(code.slice(i, stop));
      i = stop;
    } else if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < n && code[j] !== c) {
        if (code[j] === "\\") j++;
        else if (c !== "`" && code[j] === "\n") break;
        j++;
      }
      const stop = Math.min(j + 1, n);
      out += blank(code.slice(i, stop));
      i = stop;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

function lineAt(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) if (text[i] === "\n") line++;
  return line;
}

function checkForbiddenIdentifiers(html: string, errors: Finding[]): void {
  const seen = new Map<string, Finding>();
  for (const chunk of collectCode(html)) {
    const code = blankCommentsAndStrings(chunk.code);
    for (const f of FORBIDDEN_IDENTIFIERS) {
      if (seen.has(f.name)) continue;
      const m = f.pattern.exec(code);
      if (!m) continue;
      const line = lineAt(html, chunk.offset + m.index);
      seen.set(f.name, {
        code: "FORBIDDEN_API",
        message: `${f.name}: ${f.reason}`,
        fix: f.fix,
        line,
      });
    }
  }
  errors.push(...seen.values());
}

/** HTML のコメントを同じ長さの空白にする（要素検査で行番号を保つ） */
function blankHtmlComments(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, " "));
}

const ELEMENT_FIX =
  "ゲームは canvas や通常の要素で作ってください。フォーム送信や埋め込みは使えません。";

/** 中身が文書の要素にならない要素: raw text / escapable raw text（<title> を含む）と、不活性な <template> */
const INERT_ELEMENTS = [
  "script",
  "style",
  "textarea",
  "xmp",
  "noembed",
  "noframes",
  "noscript",
  "title",
  "template",
] as const;

function blankElementBodies(html: string, names: readonly string[]): string {
  return html.replace(
    new RegExp(`(<(${names.join("|")})\\b[^>]*>)([\\s\\S]*?)(<\\/\\2\\s*>)`, "gi"),
    (_, open: string, _n: string, body: string, close: string) =>
      `${open}${body.replace(/[^\n]/g, " ")}${close}`,
  );
}

/** 要素の検査用に、コメントと raw text / 不活性な要素（<script> / <style> / <textarea> / <title> / <template> など）の中身を空白にする（文字列中の "<form>" は要素ではない） */
function markupOnly(html: string): string {
  return blankElementBodies(blankHtmlComments(html), INERT_ELEMENTS);
}

function checkForbiddenElements(html: string, errors: Finding[]): void {
  const forbidden: readonly string[] = FORBIDDEN_ELEMENTS;
  const seen = new Map<string, number>();
  for (const { name, index } of startTags(markupOnly(html))) {
    if (forbidden.includes(name) && !seen.has(name)) seen.set(name, index);
  }
  if (seen.size === 0) return;
  const names = [...seen.keys()].map((n) => `<${n}>`).join("、");
  const first = Math.min(...seen.values());
  errors.push({
    code: "FORBIDDEN_ELEMENT",
    message: `使えない要素があります: ${names}。`,
    fix: ELEMENT_FIX,
    line: lineAt(html, first),
  });
}

// click / dblclick も含める: SDK が touch の既定の動作を止めるので、指のタップからは出ない（gc#A.5、#313）
const INPUT_EVENT = "(?:(?:pointer|touch|mouse|key)[a-z]*|(?:dbl)?click)";
const DIRECT_INPUT_RE = new RegExp(`addEventListener\\s*\\(\\s*['"\`]${INPUT_EVENT}['"\`]`, "i");
const ON_ATTR_RE = new RegExp(`\\son${INPUT_EVENT}\\s*=`, "i");

/** 入力イベントの直接購読（gc#A.5）。文字列中のイベント名を見るので blank 前のコードで探す */
function checkDirectInput(html: string, warnings: Finding[]): void {
  let offset: number | undefined;
  for (const chunk of collectCode(html)) {
    const code = blankComments(chunk.code);
    const m = DIRECT_INPUT_RE.exec(code);
    if (m) {
      offset = chunk.offset + m.index;
      break;
    }
  }
  if (offset === undefined) {
    for (const tag of blankHtmlComments(html).matchAll(/<[a-zA-Z][^>]*>/g)) {
      if (tag.index === undefined) continue;
      const m = ON_ATTR_RE.exec(tag[0]);
      if (m) {
        offset = tag.index + m.index;
        break;
      }
    }
  }
  if (offset === undefined) return;
  warnings.push({
    code: "DIRECT_INPUT",
    message:
      "入力イベントを直接購読しています。リプレイに記録されません。click は指のタップでは呼ばれません。",
    fix: "pointer / touch / mouse / key / click のイベントは GF.onInput((ev) => …) で受け取ってください。",
    line: lineAt(html, offset),
  });
}

/** コメントだけを同じ長さの空白にする（文字列リテラルは残す。イベント名は文字列なので） */
export function blankComments(code: string): string {
  let out = "";
  let i = 0;
  const n = code.length;
  const blank = (t: string) => t.replace(/[^\n]/g, " ");
  while (i < n) {
    const c = code[i] as string;
    const next = code[i + 1];
    if (c === "/" && next === "/") {
      const end = code.indexOf("\n", i);
      const stop = end === -1 ? n : end;
      out += blank(code.slice(i, stop));
      i = stop;
    } else if (c === "/" && next === "*") {
      const end = code.indexOf("*/", i + 2);
      const stop = end === -1 ? n : end + 2;
      out += blank(code.slice(i, stop));
      i = stop;
    } else if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < n && code[j] !== c) {
        if (code[j] === "\\") j++;
        else if (c !== "`" && code[j] === "\n") break;
        j++;
      }
      const stop = Math.min(j + 1, n);
      out += code.slice(i, stop);
      i = stop;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

const SCORE_RE =
  /(?<![\w$.])GF\s*\.\s*score\s*(?:[-+*/%|&^]|\*\*|<<|>>>?|\|\||&&|\?\?)?=(?!=)|(?<![\w$.])GF\s*\.\s*score\s*(?:\+\+|--)|(?:\+\+|--)\s*GF\s*\.\s*score(?![\w$])|(?<![\w$.])GF\s*\.\s*end\s*\(/;

/** 点が動かない（gc#A.5）。GF.score への代入（複合代入・論理代入・インクリメント含む）も GF.end( もない */
function checkNoScore(html: string, warnings: Finding[]): void {
  for (const chunk of collectCode(html)) {
    if (SCORE_RE.test(blankCommentsAndStrings(chunk.code))) return;
  }
  warnings.push({
    code: "NO_SCORE",
    message:
      "GF.score への代入も GF.end() の呼び出しもありません。点数ゲームとして成立しない可能性が高いです。",
    fix: "onTick や onInput の中で GF.score を更新し、早く終わるなら GF.end() を呼んでください。",
  });
}

/** viewport（gc#A.2, A.5）。SDK が注入するので自分で書いたものは置き換えられる */
function checkViewport(html: string, metas: Map<string, string>, warnings: Finding[]): void {
  if (!metas.has("viewport")) return;
  const m = /<meta\b[^>]*\bname\s*=\s*["']?viewport["']?[^>]*>/i.exec(blankHtmlComments(html));
  const finding: Finding = {
    code: "VIEWPORT",
    message: '<meta name="viewport"> を自分で書いています。SDK のものに置き換えられます。',
    fix: '<meta name="viewport"> は書かないでください。画面は 100vw × 100vh に収めれば足ります。',
  };
  if (m?.index !== undefined) finding.line = lineAt(html, m.index);
  warnings.push(finding);
}

/** 用意した曲に無い種類（gc#A.8）。宣言が無いのと同じになるだけなので拒否しない */
function checkUnknownBgm(html: string, metas: Map<string, string>, warnings: Finding[]): void {
  const value = metas.get("gf:bgm")?.trim();
  if (value === undefined || (BGM_NAMES as readonly string[]).includes(value)) return;
  const m = /<meta\b[^>]*\bname\s*=\s*["']?gf:bgm["']?[^>]*>/i.exec(blankHtmlComments(html));
  const finding: Finding = {
    code: "UNKNOWN_BGM",
    message: `gf:bgm の値「${value}」は、用意した曲の種類にありません。宣言が無いのと同じ扱いになります。`,
    fix: `<meta name="gf:bgm" content="rush"> のように、${BGM_NAMES.join(" / ")} のどれか 1 つを書くか、この行を消してください。`,
  };
  if (m) finding.line = lineAt(html, m.index);
  warnings.push(finding);
}

/** `GF.sfx("名前"` の呼び出し。名前を文字列で直接書いたものだけ（変数や `${}` は見ない） */
const SFX_CALL_RE = /(?<![\w$.])GF\s*\.\s*sfx\s*\(\s*(?:"([^"\\\n]*)"|'([^'\\\n]*)'|`([^`\\$]*)`)/g;

/** 用意した効果音に無い名前（gc#A.8）。鳴らないだけなので拒否しない */
function checkUnknownSfx(html: string, warnings: Finding[]): void {
  const known: readonly string[] = SFX_NAMES;
  const names = new Set<string>();
  let offset: number | undefined;
  for (const chunk of collectCode(html)) {
    // 名前は文字列の中にあるので、文字列を残して探す。呼び出しそのものが文字列の中なら数えない
    const bare = blankCommentsAndStrings(chunk.code);
    for (const m of blankComments(chunk.code).matchAll(SFX_CALL_RE)) {
      if (!bare.startsWith("GF", m.index)) continue;
      const name = m[1] ?? m[2] ?? m[3] ?? "";
      if (known.includes(name)) continue;
      names.add(name);
      offset ??= chunk.offset + m.index;
    }
  }
  if (offset === undefined) return;
  warnings.push({
    code: "UNKNOWN_SFX",
    message: `用意した効果音に無い名前です: ${[...names].map((n) => `「${n}」`).join("、")}。鳴りません。`,
    fix: `GF.sfx の名前は ${SFX_NAMES.join(" / ")} のどれかにしてください。`,
    line: lineAt(html, offset),
  });
}

const OWN_AUDIO_RE =
  /(?<![\w$])(?:webkit)?AudioContext(?![\w$])|(?<![\w$.])new\s+(?:(?:window|globalThis|self)\s*\.\s*)?Audio(?![\w$])/;

/** 自分で鳴らす音（gc#A.8）。遊ぶ側の音の入り切りが効かないので、SDK が `AudioContext` を止めている */
function checkSelfAudio(html: string, warnings: Finding[]): void {
  let offset: number | undefined;
  for (const chunk of collectCode(html)) {
    const m = OWN_AUDIO_RE.exec(blankCommentsAndStrings(chunk.code));
    if (!m) continue;
    offset = chunk.offset + m.index;
    break;
  }
  if (offset === undefined) {
    for (const { name, index } of startTags(markupOnly(html))) {
      if (name !== "audio") continue;
      offset = index;
      break;
    }
  }
  if (offset === undefined) return;
  warnings.push({
    code: "SELF_AUDIO",
    message:
      "自分で音を鳴らすコードがあります。AudioContext は SDK が止めるので鳴りません。ほかの方法も、遊ぶ側の音の入り切りが効きません。",
    fix: `GF.sfx('get') のように、用意した効果音を名前で呼んでください。名前は ${SFX_NAMES.join(" / ")}。`,
    line: lineAt(html, offset),
  });
}

const ASSET_RE = /^\.\/assets\/[A-Za-z0-9][A-Za-z0-9._-]*$/;
const LIB_RE = /^\/lib\/[A-Za-z0-9][A-Za-z0-9._-]*@[0-9][A-Za-z0-9.+-]*\.min\.js$/;

function isAllowedRef(value: string): boolean {
  const v = value.trim();
  if (v === "" || v.startsWith("#")) return true;
  return ASSET_RE.test(v) || LIB_RE.test(v);
}

const EXTERNAL_FIX =
  "画像・音声・フォントは投稿のアセットに入れて ./assets/<name> で参照し、ライブラリは /lib/<name>@<version>.min.js（ホワイトリスト）から読み込んでください。外部 URL と data: URI は使えません。";

function checkExternalRefs(html: string, errors: Finding[]): void {
  const bad: { value: string; where: string; offset: number }[] = [];
  // 要素の src / href / xlink:href 属性
  for (const tag of html.matchAll(/<[a-zA-Z][^>]*>/g)) {
    if (tag.index === undefined) continue;
    for (const a of tag[0].matchAll(ATTR_RE)) {
      const key = a[1]?.toLowerCase();
      if (key !== "src" && key !== "href" && key !== "xlink:href") continue;
      const v = a[2] ?? a[3] ?? a[4] ?? "";
      if (!isAllowedRef(v))
        bad.push({ value: v, where: `${key} 属性`, offset: tag.index + (a.index ?? 0) });
    }
  }
  // CSS の url() と @import（<style> と style 属性）
  const cssSources: { css: string; offset: number }[] = [];
  for (const m of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    if (m.index !== undefined) cssSources.push({ css: m[1] ?? "", offset: m.index });
  }
  for (const m of html.matchAll(/\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    if (m.index !== undefined) cssSources.push({ css: m[1] ?? m[2] ?? "", offset: m.index });
  }
  for (const { css, offset } of cssSources) {
    for (const m of css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"']*))\s*\)/gi)) {
      const v = m[1] ?? m[2] ?? m[3] ?? "";
      if (!isAllowedRef(v))
        bad.push({ value: v, where: "CSS の url()", offset: offset + (m.index ?? 0) });
    }
    for (const m of css.matchAll(/@import\s+(?:url\(\s*)?(?:"([^"]*)"|'([^']*)')/gi)) {
      const v = m[1] ?? m[2] ?? "";
      if (!isAllowedRef(v))
        bad.push({ value: v, where: "CSS の @import", offset: offset + (m.index ?? 0) });
    }
  }
  if (bad.length === 0) return;
  const first = bad[0] as (typeof bad)[number];
  const list = bad
    .slice(0, 5)
    .map((b) => `${b.where} の「${b.value.length > 60 ? `${b.value.slice(0, 60)}…` : b.value}」`)
    .join("、");
  errors.push({
    code: "EXTERNAL_REF",
    message: `許可されていない読み込み先があります: ${list}${bad.length > 5 ? ` ほか ${bad.length - 5} 件` : ""}。`,
    fix: EXTERNAL_FIX,
    line: lineAt(html, first.offset),
  });
}
