// チャンネルの絵の、ランの終わりの 3 つの画面（放送終了・結果発表・成績表。host-design.md A.8）。
// 値を受け取って描くだけで、進行は知らない。何を出すかの計算は `channel.ts`。見た目は `channel.css`。
import { type ReactNode, useEffect, useState } from "react";
import {
  AXIS_MAX,
  AXIS_MIN,
  type ChannelReportView,
  type ChartPoint,
  CUT_DEVIATION,
  FINALE_ROLL_MS,
  finaleWord,
  peakAt,
} from "./channel.ts";
import { Symbols } from "./Symbols.tsx";

/** 動きを減らす設定（hd#A.10）。設定を読めない環境では、動かす */
function reducedMotion(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

/* ---------- 放送終了 ---------- */

/** 放送終了（hd#A.8）。カラーバーの地に、言葉（「放送終了」「中断」）と、成績表を待つ間の知らせ */
export function OffAir(props: { word: string; children?: ReactNode }) {
  return (
    <div className="ch-page ch-bars">
      <p className="ch-offair">{props.word}</p>
      {props.children}
    </div>
  );
}

/* ---------- 結果発表 ---------- */

/**
 * 結果発表（hd#A.8）。総合偏差値の数字が 1.5 秒（暫定）のあいだ回り、凍結値 `avg` で止まって、ひとことの札が出る。
 * - 出す値は `finish` の凍結値だけ（H5）。回っている間のでたらめな数字は飾りで、止まるまで凍結値を見せない
 * - 地（回る光の筋）と中身を別の層にしてある。視聴者の声（`Voices`）をその間に通すため
 * - 画面全体がボタンで、押すと `onSkip`（成績表へ）。いつまで出すかは呼ぶ側（run#A.5 の 3）
 * - 止まった瞬間に `onSettle`（声と舞台の動きを出すのは呼ぶ側）
 * - `still` は、はじめから止まった絵（見本とテスト用）。動きを減らす設定でも、はじめから止まった絵
 */
export function Finale(props: {
  reached: number;
  avg: number;
  onSkip: () => void;
  onSettle?: () => void;
  still?: boolean;
  /** 数字の上の言葉。特番は「平均 偏差値」 */
  label?: string;
}) {
  const { reached, avg, onSkip, onSettle, still, label } = props;
  const [settled, setSettled] = useState(still ?? false);
  const [rolling, setRolling] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 回すのは出したときの 1 回だけ。onSettle は毎回作り直される
  useEffect(() => {
    if (still) return;
    if (reducedMotion()) {
      setSettled(true);
      onSettle?.();
      return;
    }
    const t0 = performance.now();
    let raf = 0;
    const step = (now: number) => {
      if (now - t0 >= FINALE_ROLL_MS) {
        setSettled(true);
        onSettle?.();
        return;
      }
      // 飾りの数字。凍結値とは無関係
      setRolling((AXIS_MIN + Math.random() * (AXIS_MAX - AXIS_MIN)).toFixed(1));
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, []);
  const word = settled ? finaleWord(avg) : null;
  return (
    <>
      <div className="ch-page ch-rays ch-finale-bg" />
      <button
        type="button"
        className="ch-page ch-finale"
        aria-label="成績表へ進む"
        onClick={onSkip}
      >
        <span className="ch-kicker">結果発表</span>
        <span className="ch-tag">{reached} 本 放送</span>
        <span className="ch-total" data-rolling={settled ? undefined : ""}>
          <span>{label ?? "総合 偏差値"}</span>
          <b>{settled ? avg.toFixed(1) : (rolling ?? "--.-")}</b>
        </span>
        {word && <span className="ch-rank">{word}</span>}
      </button>
    </>
  );
}

/* ---------- 成績表 ---------- */

// 折れ線の絵は横 100 × 縦 40。左右に 4、上に 3、下に 3 の余白
const CX = (p: ChartPoint) => 4 + p.x * 92;
const CY = (y: number) => 37 - y * 34;

/** 偏差値の折れ線（hd#A.8）。点線はミスの境の目安（偏差値 40）。ミスの手番の点は色を替える */
function Chart({ points }: { points: readonly ChartPoint[] }) {
  const cut = CY(peakAt(CUT_DEVIATION)).toFixed(1);
  const d = `M${points.map((p) => `${CX(p).toFixed(1)} ${CY(p.y).toFixed(1)}`).join(" L")}`;
  return (
    <svg className="ch-chart" viewBox="0 0 100 40" role="img" aria-label="偏差値の移り変わり">
      <line className="ch-chart-cut" x1="0" x2="100" y1={cut} y2={cut} />
      {points.length > 1 && <path pathLength={1} d={d} />}
      {points.map((p, i) => (
        <circle
          key={i}
          cx={CX(p).toFixed(1)}
          cy={CY(p.y).toFixed(1)}
          r="1.3"
          data-miss={p.miss ? "" : undefined}
        />
      ))}
    </svg>
  );
}

/**
 * ボタンの下、赤い帯の上に置く行き先（hd#A.8、#385）。
 * 「今日の特番」（まだ遊んでいないときだけ）と、特番の成績表の「次の特番は 0 時から」「エンドレス」
 */
export function ReportNext(props: {
  today?: { title: string; href: string } | null;
  /** 特番の成績表。今日のお題のランか（「次の特番は 0 時から」を出す） */
  daily?: { isToday: boolean } | null;
}) {
  const { today, daily } = props;
  return (
    <>
      {daily?.isToday && <p className="ch-next-note">次の特番は 0 時から</p>}
      {today && (
        <a className="ch-next" href={today.href}>
          <span>今日の特番「{today.title}」</span>
          <span>あそぶ ›</span>
        </a>
      )}
      {daily && (
        <a className="ch-next" href="/endless">
          <span>エンドレス</span>
          <span>はじめる ›</span>
        </a>
      )}
    </>
  );
}

/** 成績表（hd#A.8）。項目は run#A.11 のとおりで、`channelReportView` が組んだ値を描くだけ */
export function ChannelReportPage(props: {
  report: ChannelReportView;
  /** ボタン（「もう一回」と共有） */
  children?: ReactNode;
  /** ボタンと赤い帯の間（`ReportNext`） */
  next?: ReactNode;
}) {
  const r = props.report;
  // 「23 本」の数字だけを大きく書く
  const head = /^(\d+) (.+)$/.exec(r.heading);
  return (
    <div className="ch-page ch-report">
      <div className="ch-report-head" data-daily={r.title === null ? undefined : ""}>
        <p className="ch-osd">{r.kicker}</p>
        {r.title !== null && <h1 className="ch-report-title">{r.title}</h1>}
        <p className="ch-reached">
          {head ? head[1] : r.heading}
          {head && <small>{head[2]}</small>}
        </p>
        <p className="ch-osd ch-overall">{r.overall}</p>
        {r.word && <p className="ch-rank">{r.word}</p>}
      </div>
      {r.record && <p className="ch-osd ch-record">{r.record}</p>}
      {r.notice && <p className="ch-warn">{r.notice}</p>}
      {r.symbols && <Symbols className="ch-symbols" symbols={r.symbols} />}
      {r.chart.length > 0 && <Chart points={r.chart} />}
      <ol className="ch-rows">
        {r.rows.map((row, i) => (
          <li
            key={row.label}
            data-miss={row.miss ? "" : undefined}
            // biome-ignore lint/suspicious/noExplicitAny: CSS の変数（--i）は React の型に無い
            style={{ "--i": i } as any}
          >
            {/* 行を押すとゲームページへ（run#A.11）。ページを開き直す: 戻ると `/r/<run_id>` から同じ成績表が出る（run#A.14） */}
            <a className="ch-row" href={row.href}>
              <span className="ch-row-no">{row.label}</span>
              <span className="ch-row-title">
                {row.title ?? "—"}
                {row.speed && <small>{row.speed}</small>}
              </span>
              <span className="ch-row-value">{row.value}</span>
              <span className="ch-row-go" aria-hidden="true">
                ›
              </span>
            </a>
          </li>
        ))}
      </ol>
      <div className="ch-actions">
        {props.children}
        {props.next}
        {/* 赤い帯（run#A.11、hd#A.8）。全員に出す */}
        <a className="ch-make" href="/me">
          <span>ゲームをつくる</span>
          <span aria-hidden="true">›</span>
        </a>
      </div>
    </div>
  );
}
