// チャンネルの絵の結果（結果フラッシュ。host-design.md A.6）。値を受け取って描くだけで、進行は知らない。
// 何をいつ出すかの計算は `channel.ts`（ひとこと、山の位置、声）。見た目は `channel.css`。
import { ENDLESS_LIVES } from "@gamefeed/domain";
import { useEffect, useLayoutEffect, useReducer, useState } from "react";
import {
  AXIS_MAX,
  AXIS_MIN,
  type Burst,
  bellHeight,
  COUNT_MS,
  CUT_DEVIATION,
  peakAt,
  type Voice,
  type VoicesAction,
  voiceBurst,
  voicesStep,
  WORD_TEXT,
  wordOf,
} from "./channel.ts";
import type { FlashView } from "./controller.ts";
import { flashText } from "./display.ts";

/** 動きを減らす設定（hd#A.10）。設定を読めない環境では、動かす */
function reducedMotion(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

/* ---------- 点数の数え上げ ---------- */

/** 0 から `value` まで数え上げる（0.26 秒、暫定）。動きを減らす設定と、サーバでの描画では、はじめから `value` */
function CountUp({ value }: { value: number }) {
  const [shown, setShown] = useState(value);
  useLayoutEffect(() => {
    if (reducedMotion()) return;
    const t0 = performance.now();
    let raf = 0;
    setShown(0);
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / COUNT_MS);
      setShown(Math.round(value * k));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{shown}</>;
}

/* ---------- 偏差値の山 ---------- */

// 山の絵は横 100 × 縦 38。下の線が y = 36、頂上が y = 6
const X = (deviation: number) => peakAt(deviation) * 100;
const Y = (deviation: number) => 36 - 30 * bellHeight(deviation);
const EDGE = (() => {
  const pts: string[] = [];
  for (let d = AXIS_MIN; d <= AXIS_MAX; d += 2) pts.push(`${X(d).toFixed(1)} ${Y(d).toFixed(1)}`);
  return `M${pts.join(" L")}`;
})();
const AREA = `${EDGE} L100 36 L0 36 Z`;

/**
 * 偏差値の山（hd#A.6）。形はどのゲームでも同じで、変わるのは印の位置だけ（B.8）。
 * 白い線が左端から走って `--p` の位置で止まり、線より左が塗られる。動きは CSS
 */
function Peak({ deviation, miss }: { deviation: number; miss: boolean }) {
  const cut = X(CUT_DEVIATION).toFixed(1);
  return (
    <div
      className="ch-peak"
      data-miss={miss ? "" : undefined}
      // biome-ignore lint/suspicious/noExplicitAny: CSS の変数（--p）は React の型に無い
      style={{ "--p": `${peakAt(deviation) * 100}%` } as any}
    >
      <svg viewBox="0 0 100 38" aria-hidden="true">
        <path className="ch-peak-area" d={AREA} />
        <path className="ch-peak-edge" d={EDGE} />
        <line className="ch-peak-edge" x1="0" x2="100" y1="36" y2="36" />
        <line className="ch-peak-cut" x1={cut} x2={cut} y1="6" y2="36" />
      </svg>
      <div className="ch-peak-fill" aria-hidden="true">
        <svg viewBox="0 0 100 38">
          <path d={AREA} />
        </svg>
      </div>
      <div className="ch-peak-pin">
        <span>
          あなたはここ！ <b>{Math.round(deviation)}</b>
        </span>
      </div>
    </div>
  );
}

/* ---------- 失った残機 ---------- */

const HEART =
  "M12 21s-7.5-4.6-9.6-9.2C.9 8.4 2.6 4.5 6.4 4.5c2.2 0 3.9 1.2 5.6 3.3 1.7-2.1 3.4-3.3 5.6-3.3 3.8 0 5.5 3.9 4 7.3C19.5 16.4 12 21 12 21z";

/** 残機のハートを大きく 3 つ並べ、いま失った 1 つを割る（ミスの結果。hd#A.6、B.4） */
function LostHearts({ lives }: { lives: number }) {
  const left = Math.max(0, Math.min(ENDLESS_LIVES, lives));
  return (
    <p className="ch-lost" role="img" aria-label={`のこり ${left}`}>
      {Array.from({ length: ENDLESS_LIVES }, (_, i) => (
        <svg
          key={i}
          className="ch-heart"
          data-on={i < left ? "" : undefined}
          data-broken={i === left ? "" : undefined}
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <path d={HEART} />
          {i === left && (
            <path className="ch-crack" d="M12 7.8 L9.6 11 L13.6 13.2 L11 16.6 L12 21" />
          )}
        </svg>
      ))}
    </p>
  );
}

/* ---------- 結果 ---------- */

/**
 * 結果フラッシュ（hd#A.6）。ゲームの最後の画面の上に暗い幕を掛け、中央に、ひとこと・点数・連続・偏差値の山。
 * - 点数と「放送事故」は `end` の瞬間に出る。ほかのひとことと山は、応答（`flash.replied`）が届いてから（Host は偏差値を推測しない）
 * - `lives` はこの手番の後の残機（デイリーは null）。ミスのときに、失った 1 つを見せる
 * - `streak` はこの手番までの連続（`streakOf`）
 * 幕と中身を別の層にしてあるのは、視聴者の声（`Voices`）をその間に通すため
 */
export function Result(props: { flash: FlashView | null; lives?: number | null; streak: number }) {
  const { flash, lives, streak } = props;
  if (!flash) {
    return (
      <>
        <div className="ch-veil" />
        <div className="ch-page ch-result" />
      </>
    );
  }
  const played = flash.via === "guest";
  const miss = played && flash.miss;
  const word = played ? wordOf(flash) : null;
  return (
    <>
      <div className="ch-veil" data-miss={miss ? "" : undefined} />
      <div className="ch-page ch-result">
        {word && (
          <p className="ch-word" data-word={word}>
            {WORD_TEXT[word]}
          </p>
        )}
        <p className="ch-points">
          {played ? <CountUp value={flash.score ?? 0} /> : "—"}
          {played && <small>点</small>}
        </p>
        {!played && <p className="ch-osd">{flashText(flash).sub}</p>}
        {played && !miss && streak >= 2 && <p className="ch-tag">{streak} 連続！</p>}
        {played && flash.replied && flash.deviation !== null && (
          <Peak deviation={flash.deviation} miss={miss} />
        )}
        {miss && lives != null && <LostHearts lives={lives} />}
      </div>
    </>
  );
}

/* ---------- 視聴者の声と紙吹雪 ---------- */

const CONFETTI = ["#ffe600", "#e6002d", "#3dff7f", "#ffffff", "#19b5ff"];

type Piece =
  | ({ id: number; kind: "say" } & Voice)
  | { id: number; kind: "bit"; left: number; color: string; ms: number; delay: number };

let pieceId = 0;

/**
 * 視聴者の声と紙吹雪の層（hd#A.6）。舞台にずっと置いておき、`burstKey` が変わったときに `burst` のぶんを流し始める。
 * 流れ終わったものから消す。結果が出ている間は幕と結果の間を通り、`front` の間（幕間など）は手前を通る。
 * - `playing`（ゲームが動いている）の間は流し始めず、流れ残りも消す（hd#A.6、A.9。#333）
 * - 文言は `voiceBurst` が決まった一覧から選ぶ（H7）。入力は受けない
 * - 動きを減らす設定では流さない（hd#A.10）
 */
export function Voices(props: {
  burst: Burst | null;
  burstKey: string;
  front: boolean;
  playing?: boolean;
}) {
  const { burst, burstKey, front, playing = false } = props;
  const [pieces, dispatch] = useReducer(
    (old: Piece[], action: VoicesAction<Piece>) => voicesStep(old, action),
    [],
  );
  useEffect(() => {
    if (playing) dispatch({ type: "clear" });
  }, [playing]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 流し始めるのは burstKey が変わったときだけ。burst は毎回作り直される
  useEffect(() => {
    if (!burst || playing || reducedMotion()) return;
    const voices: Piece[] = voiceBurst(burst.word, burst.count).map((v) => ({
      ...v,
      id: ++pieceId,
      kind: "say",
    }));
    const bits: Piece[] = Array.from({ length: burst.confetti }, (_, i) => ({
      id: ++pieceId,
      kind: "bit",
      left: Math.random() * 100,
      color: CONFETTI[i % CONFETTI.length] as string,
      ms: 900 + Math.random() * 900,
      delay: Math.random() * 400,
    }));
    dispatch({ type: "burst", pieces: [...voices, ...bits] });
  }, [burstKey]);
  const done = (id: number) => dispatch({ type: "done", id });
  return (
    <div className="ch-voices" data-front={front ? "" : undefined} aria-hidden="true">
      {pieces.map((p) =>
        p.kind === "say" ? (
          <span
            key={p.id}
            className="ch-say"
            data-tone={p.tone ?? undefined}
            style={{
              top: `${p.top}%`,
              fontSize: `${p.size}cqw`,
              animationDuration: `${p.ms}ms`,
              animationDelay: `${p.delay}ms`,
            }}
            onAnimationEnd={() => done(p.id)}
          >
            {p.text}
          </span>
        ) : (
          <i
            key={p.id}
            className="ch-bit"
            style={{
              left: `${p.left}%`,
              background: p.color,
              animationDuration: `${p.ms}ms`,
              animationDelay: `${p.delay}ms`,
            }}
            onAnimationEnd={() => done(p.id)}
          />
        ),
      )}
    </div>
  );
}
