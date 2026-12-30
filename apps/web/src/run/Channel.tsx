// チャンネルの絵（host-design.md）。ラン画面の Host の層の部品。値を受け取って描くだけで、進行は知らない。
// 見た目は `channel.css`（読み込むのはページの側）。ひとこと・熱・色の組の計算は `channel.ts`。
import { ENDLESS_LIVES, ENDLESS_TURN_LIMIT, type InputKind } from "@gamefeed/domain";
import { type ReactNode, useEffect, useRef } from "react";
import { Haptic } from "../haptic/Haptic.tsx";
import { SoundButton } from "../sound/SoundButton.tsx";
import { channelLabel, type Heat, type Punch, ratingOf, SLOT_NAME, type Slot } from "./channel.ts";
import type { DailyCoverView } from "./daily.ts";
import { inputLabel, lapLabel } from "./display.ts";
import { InputIcon } from "./input-icon.tsx";

/* ---------- 砂嵐の柄 ---------- */

let noise: string | null | undefined;
/** 砂嵐の柄（白黒の粒）を 1 回だけ作る。作れない環境では null（CSS の代わりの柄が出る） */
function noiseImage(): string | null {
  if (noise !== undefined) return noise;
  noise = null;
  try {
    const size = 96;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const g = canvas.getContext("2d");
    if (!g) return noise;
    const image = g.createImageData(size, size);
    for (let i = 0; i < size * size; i++) {
      // 絵のための乱数。ゲームの進行にも記録にも関わらない
      const v = Math.random() * 255;
      image.data[i * 4] = image.data[i * 4 + 1] = image.data[i * 4 + 2] = v;
      image.data[i * 4 + 3] = 255;
    }
    g.putImageData(image, 0, 0);
    noise = `url(${canvas.toDataURL()})`;
  } catch {
    // 代わりの柄のまま
  }
  return noise;
}

/* ---------- 舞台 ---------- */

/** 帯と舞台を包む枠。色の組と熱を属性で持ち、色と光の速さは CSS がそこから決める（hd#A.2、A.5） */
export function ChannelCol(props: {
  slot: Slot;
  heat: Heat;
  /** 結果の瞬間の舞台の動き（弾み・揺れ。hd#A.6）。結果が出ていない間は渡さない（次の結果でもう一度動かすため） */
  punch?: Punch | null;
  children: ReactNode;
  style?: React.CSSProperties;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const image = noiseImage();
    if (image) ref.current?.style.setProperty("--noise", image);
  }, []);
  return (
    <div
      ref={ref}
      className="ch-col"
      data-slot={props.slot}
      data-heat={props.heat}
      data-punch={props.punch ?? undefined}
      style={props.style}
    >
      {props.children}
    </div>
  );
}

/* ---------- 帯（hd#A.3） ---------- */

/** 帯。ランの中では手番・総合偏差値・残機、外では題字とランの種類 */
export function Band(props: {
  /** ランの中なら、何本目か（1 始まり）。外なら null */
  turn: number | null;
  /** 山札の本数。デイリーだけ、手番の後ろに「/ m」を付ける */
  total?: number | null;
  /** 残機。デイリーとランの外は null */
  lives: number | null;
  /** このランでここまでに応答の届いた偏差値。平均と ▲▼ を出す。表示だけ（H5） */
  deviations: readonly number[];
  /** 直前の手番でミスして、残機を 1 つ失ったところ（結果から次の幕間まで）。失ったハートを点滅させる */
  lost?: boolean;
  /** ランの外で中央に出す文字。既定はランの種類 */
  label?: string;
}) {
  const { turn, total, lives, deviations, lost, label } = props;
  if (turn === null) {
    return (
      <header className="ch-band">
        {/* ランの外では、左の「GameFeed」でホームへ戻る。種類は右（hd#A.3、#301） */}
        <a href="/">GameFeed</a>
        <span />
        <span className="ch-band-label snd-side">
          {label ?? "エンドレス"}
          <SoundButton />
        </span>
      </header>
    );
  }
  const rating = ratingOf(deviations);
  const left = lives === null ? 0 : Math.max(0, Math.min(ENDLESS_LIVES, lives));
  return (
    <header className="ch-band">
      <span>
        {channelLabel(turn)}
        {total ? ` / ${total}` : null}
      </span>
      <span className="ch-rating" data-trend={rating.trend ?? undefined}>
        {rating.text}
      </span>
      <span className="ch-band-label snd-side">
        {lives !== null && (
          <span className="ch-lives" role="img" aria-label={`のこり ${left}`}>
            {Array.from({ length: ENDLESS_LIVES }, (_, i) => (
              <i
                key={i}
                className="ch-life"
                data-on={i < left ? "" : undefined}
                data-lost={lost && i === left ? "" : undefined}
              />
            ))}
          </span>
        )}
        <SoundButton />
      </span>
    </header>
  );
}

/* ---------- 幕間（hd#A.5） ---------- */

/**
 * チャンネルを替える（幕間）。出す文字は、手番の番号・動詞・入力・周回だけ。
 * 新作かどうかは受け取らない（知らせない。run#B.6）。光の速さと色は枠（`ChannelCol`）の熱で決まる
 */
export function ChannelPage(props: {
  turn: number;
  /** まだ `ready` が届いていなければ null */
  meta: { verb: string; input: InputKind } | null;
  lap: number;
  /** 「続きから」の幕間（run#A.9） */
  resuming?: boolean;
}) {
  const { turn, meta, lap, resuming } = props;
  const lapText = lapLabel(lap);
  return (
    <div className="ch-page ch-rays">
      <i className="ch-noise" aria-hidden="true" />
      <span className="ch-ghost">{channelLabel(turn)}</span>
      {resuming && <p className="ch-osd">続きから</p>}
      <p className="ch-verb">{meta?.verb ?? "…"}</p>
      {meta && !resuming && (
        <p className="ch-tag">
          <InputIcon kind={meta.input} />
          <span>{inputLabel(meta.input)}</span>
        </p>
      )}
      {lapText && <p className="ch-osd">{lapText}</p>}
    </div>
  );
}

/* ---------- 番組替わり（hd#A.7） ---------- */

/** 番組替わり。10 手番ごとに、幕間の前に出す。`next` は次の色の組 */
export function SwapPage(props: { next: Slot }) {
  return (
    <div className="ch-page ch-rays">
      <i className="ch-noise" aria-hidden="true" />
      <p className="ch-telop">番組が替わります</p>
      <p className="ch-tag">
        <span>このあとは</span>
        <span>{SLOT_NAME[props.next]}</span>
      </p>
    </div>
  );
}

/* ---------- 表紙（hd#A.4） ---------- */

/**
 * 表紙。全面がボタンで、`onStart` が無い間（最初のゲームを読み込むまで）は押せない。
 * ルール（偏差値、残機、ミス）は説明しない（B.6）
 */
export function Cover(props: {
  onStart: (() => void) | null;
  waiting: string | null;
  /** `/r/<run_id>` で、元のランの記録が読めたときの箱の 2 行目（「n 本に挑戦」。run#A.14） */
  record?: string | null;
}) {
  const { onStart, waiting, record } = props;
  return (
    <Haptic className="ch-cover-hap" off={!onStart}>
      <button
        type="button"
        className="ch-page ch-rays ch-cover"
        disabled={!onStart}
        onClick={onStart ?? undefined}
      >
        <span className="ch-title">GameFeed</span>
        <span className="ch-tag">エンドレス</span>
        {record && (
          <span className="ch-cover-record">
            <small>この山札の記録</small>
            <b>{record}</b>
          </span>
        )}
        {onStart ? (
          <span className="ch-button">スタート</span>
        ) : (
          <span className="ch-osd">{waiting}</span>
        )}
      </button>
    </Haptic>
  );
}

/**
 * 特番（デイリー）の表紙（hd#A.4、#385）。今日の特番へのリンクを中に置くので、全面のボタンにはしない。
 * 自動では始めない
 */
export function DailyCover(props: {
  view: DailyCoverView;
  onStart: (() => void) | null;
  waiting: string | null;
}) {
  const { view: v, onStart, waiting } = props;
  // 題は 40 文字まで（お題の上限）。短い題は大きく、長い題は折り返す
  const size = Math.max(7.2, Math.min(12.8, 84 / Math.max(1, [...v.title].length)));
  return (
    <div className="ch-page ch-rays ch-cover ch-daily">
      <span className="ch-tag">{v.tag}</span>
      <h1 className="ch-title" style={{ fontSize: `${size.toFixed(1)}cqw` }}>
        {v.title}
      </h1>
      <p className="ch-daily-sub">{v.sub}</p>
      {v.record && (
        <p className="ch-cover-record">
          {v.record.head && <small>{v.record.head}</small>}
          <b>{v.record.value}</b>
        </p>
      )}
      {onStart ? (
        <Haptic>
          <button type="button" className="ch-button" onClick={onStart}>
            {v.start}
          </button>
        </Haptic>
      ) : (
        <span className="ch-osd">{waiting}</span>
      )}
      {v.foot && <p className="ch-daily-foot">{v.foot}</p>}
      {v.todayHref && (
        <a className="ch-daily-today" href={v.todayHref}>
          今日の特番はこちら ›
        </a>
      )}
    </div>
  );
}

/* ---------- 知らせ ---------- */

/** 知らせ（読み込み中、遊べるゲームが無い、通信エラー）。暗い地に、渡された中身を出す */
export function Notice(props: { children?: ReactNode }) {
  return <div className="ch-page ch-dark">{props.children}</div>;
}
