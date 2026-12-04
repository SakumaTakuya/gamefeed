// ドリルの絵の計算（host-design#A.6 の印、A.7 のめくりの形）。DOM に触らない。描くのは `RunPage.tsx`。

/** 採点の印（hd#A.6）。✕・△・○・花丸 */
export type Mark = "batsu" | "sankaku" | "maru" | "hanamaru";

/**
 * 印を決める。Host は偏差値を推測しない。
 * - ミスは、応答が届く前でも、応答の偏差値が何であっても ✕（凍結した `miss_below` が正。run#A.7）
 * - ミスでなければ、応答が届いてから。偏差値があれば 花丸（60 以上）・○（50 以上）・△（それ未満）
 * - 応答に偏差値が無い（未校正のゲームの遊んだ結果）は ○。「校正中」とは知らせない（run#A.10、#254）
 * - 応答がまだ、は印なし（null）。skip は呼ぶ側が印なしにする
 */
export function markOf(r: {
  miss: boolean;
  /** サーバの応答（または `finish` の凍結値）が手元にあるか */
  replied: boolean;
  deviation: number | null;
}): Mark | null {
  if (r.miss) return "batsu";
  if (!r.replied) return null;
  if (r.deviation === null) return "maru";
  if (r.deviation >= 60) return "hanamaru";
  if (r.deviation >= 50) return "maru";
  return "sankaku";
}

/** めくりの長さ（ms。暫定）。幕間 1.0 秒の内側で終わる（hd#A.7） */
export const FLIP_MS = 620;
/** 動きを減らす設定のとき、めくる代わりに重ねて入れ替える長さ（ms。暫定） */
export const REDUCED_SWAP_MS = 150;
/** 印を一筆で描く長さ（ms。暫定） */
export const MARK_MS = 380;

export type Point = readonly [number, number];
/** CSS の `matrix(a, b, c, d, e, f)` の 6 値 */
export type Matrix = readonly [number, number, number, number, number, number];

export interface Fold {
  /** 表: めくられる紙のうち、そのまま見せる部分（舞台の座標、px）。無ければ空 */
  front: Point[];
  /** 裏: 折り返される部分の、折り返す前の形。`mirror` を掛けた先に紙の裏を描く。無ければ空 */
  back: Point[];
  /** 折り目での鏡映し */
  mirror: Matrix;
  /** 折り目。`point` は折り目の上の 1 点、`normal` は折り返される側（角の側）を向く単位ベクトル */
  crease: { point: Point; normal: Point };
}

/** めくりの進み方。2 次の ease-in-out */
export function flipEase(t: number): number {
  const u = Math.max(0, Math.min(1, t));
  return u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2;
}

export function polygonArea(pts: readonly Point[]): number {
  let twice = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i] as Point;
    const b = pts[(i + 1) % pts.length] as Point;
    twice += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(twice) / 2;
}

export function mirrorPoint(m: Matrix, p: Point): Point {
  return [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
}

/** 凸多角形を、`side(p) >= 0` の側だけに切る */
function clip(pts: readonly Point[], side: (p: Point) => number): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i] as Point;
    const b = pts[(i + 1) % pts.length] as Point;
    const sa = side(a);
    const sb = side(b);
    if (sa >= 0) out.push(a);
    if (sa >= 0 !== sb >= 0) {
      const k = sa / (sa - sb);
      out.push([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]);
    }
  }
  return out;
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/**
 * めくりの途中 `t`（0〜1）の形。舞台は幅 `w`・高さ `h`、左上が原点、上の辺が綴じ目。
 *
 * 右下の角 C = (w, h) を P(θ) = (w − 0.5·h·sin θ, h·cos θ)、θ = π·flipEase(t) に運ぶ。
 * 折り目は C と P の垂直二等分線。P は右上の角から h 以内、左上の角から対角線の長さ以内にあるので、
 * 上の辺は最後まで折れない（hd#A.7、H2）。
 */
export function pageFold(t: number, w: number, h: number): Fold {
  const rect: Point[] = [
    [0, 0],
    [w, 0],
    [w, h],
    [0, h],
  ];
  const e = flipEase(t);
  if (e <= 0) {
    return { front: rect, back: [], mirror: IDENTITY, crease: { point: [w, h], normal: [0, 1] } };
  }
  const th = Math.PI * e;
  // e = 1 のとき sin π が 0 にならない誤差を消す
  const px = w - 0.5 * h * (e >= 1 ? 0 : Math.sin(th));
  const py = h * (e >= 1 ? -1 : Math.cos(th));
  const dx = w - px;
  const dy = h - py;
  const len = Math.hypot(dx, dy);
  const nx = dx / len;
  const ny = dy / len;
  // 折り目の位置: 中点を法線に射影した値
  const mn = ((w + px) / 2) * nx + ((h + py) / 2) * ny;
  const side = (p: Point) => p[0] * nx + p[1] * ny - mn;
  const mirror: Matrix = [
    1 - 2 * nx * nx,
    -2 * nx * ny,
    -2 * nx * ny,
    1 - 2 * ny * ny,
    2 * mn * nx,
    2 * mn * ny,
  ];
  const crease = { point: [mn * nx, mn * ny] as Point, normal: [nx, ny] as Point };
  if (e >= 1) return { front: [], back: rect, mirror, crease };
  const front = clip(rect, (p) => -side(p));
  const back = clip(rect, side);
  return {
    front: polygonArea(front) > 1e-9 ? front : [],
    back: polygonArea(back) > 1e-9 ? back : [],
    mirror,
    crease,
  };
}

/* ---------- どの紙が出ているか、いつめくるか（hd#A.7 の表） ---------- */

/**
 * 画面に出ている紙。`game` は Host の層が無い（ゲームが見えている）。
 * `end` は「おわり」の判子、`notice` は通信エラーなどの知らせ
 */
export type Paper = "cover" | "question" | "game" | "grading" | "end" | "report" | "notice";

/** ランの状態から、出ている紙を決める。進行は読むだけで、変えない（H3） */
export function paperOf(v: { phase: string; ended: string | null; report: boolean }): Paper {
  if (v.phase === "idle") return "cover";
  if (v.phase === "interlude" || v.phase === "resuming") return "question";
  if (v.phase === "running") return "game";
  if (v.phase === "flash") return "grading";
  // ここからはランが終わった後（closing / finished）。通信エラーは成績表を出さない（run#A.6）
  if (v.ended === "error") return "notice";
  return v.report ? "report" : "end";
}

/**
 * 紙が `from` から `to` に替わるとき、めくるか（hd#A.7 の表の 4 行）。
 * 成績表 → 表紙は「もう一回」で、前のランの成績表から次のランの表紙へ（#243）
 */
export function turnsPage(from: Paper, to: Paper): boolean {
  if (to === "question") return from === "cover" || from === "grading";
  if (to === "cover") return from === "report";
  return from === "end" && to === "report";
}

/* ---------- めくりの 1 コマ（CSS の値） ---------- */

export interface FlipFrame {
  /** めくられる紙（前のゲームの iframe と、その上の Host の層）に掛ける `clip-path` */
  clip: string;
  /** 紙の裏。折り返す前の形で切り抜き、折り目で鏡映しにする。裏が無ければ null */
  back: { clip: string; transform: string } | null;
  /** 折り目に沿う陰影の置き方。折り目の上の 1 点へ移し、x 軸を角の側（法線の向き）へ回す */
  crease: string;
  /** 陰影の濃さ（0〜1）。めくりの始めと終わりで 0 */
  shade: number;
}

const px = (n: number): string => `${Math.round(n * 100) / 100}px`;
const polygonCss = (pts: readonly Point[]): string =>
  pts.length < 3
    ? "polygon(0px 0px, 0px 0px, 0px 0px)"
    : `polygon(${pts.map(([x, y]) => `${px(x)} ${px(y)}`).join(", ")})`;

/** めくりの途中 `t`（0〜1）を、要素に書く値にする。形は `pageFold` のまま */
export function flipFrame(t: number, w: number, h: number): FlipFrame {
  const fold = pageFold(t, w, h);
  const [nx, ny] = fold.crease.normal;
  const deg = Math.round(((Math.atan2(ny, nx) * 180) / Math.PI) * 1000) / 1000;
  return {
    clip: polygonCss(fold.front),
    back:
      fold.back.length < 3
        ? null
        : {
            clip: polygonCss(fold.back),
            transform: `matrix(${fold.mirror.map((v) => Math.round(v * 1e5) / 1e5).join(", ")})`,
          },
    crease: `translate(${px(fold.crease.point[0])}, ${px(fold.crease.point[1])}) rotate(${deg}deg)`,
    shade: Math.sin(Math.PI * flipEase(t)),
  };
}
