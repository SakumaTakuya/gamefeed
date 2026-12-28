// 開発用の見本（`/dev/channel`。`vite` の開発サーバでだけ出る）。サーバなしで、チャンネルの絵の各状態を並べて見る。
// チャンネルの絵（host-design.md）を直したら、ここをブラウザで開いて確かめる。
import "../run/channel.css";
import { type ReactNode, useEffect, useState } from "react";
import { loadChannelFonts } from "../fonts.ts";
import type { RunReport } from "../run/api.ts";
import {
  Band,
  ChannelCol,
  ChannelPage,
  Cover,
  DailyCover,
  Notice,
  SwapPage,
} from "../run/Channel.tsx";
import { ChannelReportPage, Finale, OffAir, ReportNext } from "../run/ChannelReport.tsx";
import { Result, Voices } from "../run/ChannelResult.tsx";
import {
  type Burst,
  burstOf,
  channelReportView,
  finaleBurst,
  finalePunch,
  type Heat,
  heatOf,
  type Punch,
  punchOf,
  type Slot,
  slotAfter,
  swapsBefore,
} from "../run/channel.ts";
import type { FlashView } from "../run/controller.ts";
import { type DailyRecord, dailyCover, dailyHead } from "../run/daily.ts";

/** ゲームの画面の代わり。本番では配信オリジンの iframe（`GameFrame`）がここに来る */
function Screen({ n }: { n: number }) {
  const hue = (n * 67) % 360;
  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        font: "14px system-ui",
        display: "grid",
        placeContent: "center",
        background: `linear-gradient(hsl(${hue} 60% 8%), hsl(${hue} 70% 22%))`,
        color: `hsl(${hue} 90% 75%)`,
      }}
    >
      ゲーム {n} の画面
    </div>
  );
}

function Frame(props: {
  name: string;
  slot?: Slot | undefined;
  heat?: Heat;
  punch?: Punch | null;
  band: ReactNode;
  children?: ReactNode;
}) {
  return (
    <figure style={{ margin: 0 }}>
      <figcaption style={{ font: "13px system-ui", color: "#ccc", marginBottom: 6 }}>
        {props.name}
      </figcaption>
      <ChannelCol
        slot={props.slot ?? "gold"}
        heat={props.heat ?? 0}
        punch={props.punch ?? null}
        style={{ width: 300 }}
      >
        {props.band}
        <div className="ch-box" data-sample={props.name}>
          {props.children}
        </div>
      </ChannelCol>
    </figure>
  );
}

const META = [
  { verb: "うけとめろ！", input: "drag" },
  { verb: "タップ！", input: "tap" },
  { verb: "よけろ！", input: "swipe" },
  { verb: "ためろ！", input: "hold" },
] as const;

/** 1 ランの流れ（幕間 → ゲーム → …）を繰り返す。連続が伸びて光が速く・赤くなり、3 本ごとに番組替わり（見本だけ短い間隔） */
const SWAP_EVERY_SAMPLE = 3;
function Flow() {
  const [step, setStep] = useState(0);
  // 1 本が「幕間 → ゲーム」の 2 コマ。番組替わりのある本は、その前に 1 コマ
  const turn = Math.floor(step / 3) % 9;
  const part = step % 3; // 0: 番組替わり（ある本だけ）、1: 幕間、2: ゲーム
  const swap = turn > 0 && turn % SWAP_EVERY_SAMPLE === 0;
  const ms = part === 0 ? (swap ? 900 : 0) : part === 1 ? Math.max(550, 1000 - 45 * turn) : 900;
  useEffect(() => {
    const h = window.setTimeout(() => setStep((s) => s + 1), ms);
    return () => window.clearTimeout(h);
  }, [ms, step]);
  const swaps = Math.floor(turn / SWAP_EVERY_SAMPLE);
  const slot = slotAfter("asa", part === 0 && swap ? swaps - 1 : swaps);
  const meta = META[turn % META.length] as (typeof META)[number];
  return (
    <Frame
      name="流れ: 幕間が短くなり、光が速くなり、番組が替わる（繰り返し）"
      slot={part === 0 && swap ? slotAfter("asa", swaps) : slot}
      heat={heatOf(turn)}
      band={
        <Band
          turn={turn + 1}
          lives={3}
          deviations={Array.from({ length: turn }, (_, i) => 50 + i * 2)}
        />
      }
    >
      <Screen n={turn + 1} />
      {part === 0 && swap && <SwapPage key={`s${step}`} next={slotAfter("asa", swaps)} />}
      {part === 1 && <ChannelPage key={`p${step}`} turn={turn + 1} meta={meta} lap={0} />}
    </Frame>
  );
}

const flash = (over: Partial<FlashView>): FlashView => ({
  via: "guest",
  score: 72,
  miss: false,
  // 偏差値を渡した見本は、応答が届いた後の絵
  replied: over.deviation != null,
  deviation: null,
  ...over,
});

/** 止まった結果の見本。声は 1 回流れて消える */
function ResultStill(props: {
  name: string;
  flash: FlashView;
  lives?: number | null;
  streak?: number;
  slot?: Slot;
}) {
  const { flash: f, streak = 0 } = props;
  const lives = props.lives === undefined ? 3 : props.lives;
  return (
    <Frame
      name={props.name}
      slot={props.slot}
      band={
        <Band
          turn={7}
          lives={lives}
          deviations={f.deviation === null ? [52] : [52, f.deviation]}
          lost={f.miss}
        />
      }
    >
      <Screen n={7} />
      <Result flash={f} lives={lives} streak={streak} />
      <Voices burst={burstOf(f, streak)} burstKey={props.name} front={false} />
    </Frame>
  );
}

/** 結果 → 幕間を繰り返す。点数はすぐ、ひとことと山は応答が届いてから（見本では 0.25 秒後） */
const RESULTS: { score: number; miss: boolean; deviation: number | null }[] = [
  { score: 14, miss: false, deviation: 66 },
  { score: 9, miss: false, deviation: 55 },
  { score: 31, miss: false, deviation: null },
  { score: 6, miss: false, deviation: 44 },
  { score: 2, miss: true, deviation: 33 },
];
function ResultFlow() {
  const [step, setStep] = useState(0);
  const i = Math.floor(step / 3) % RESULTS.length;
  const part = step % 3; // 0: 結果（応答の前）、1: 結果（応答の後）、2: 幕間
  const ms = part === 0 ? 250 : part === 1 ? 750 : 1000;
  useEffect(() => {
    const h = window.setTimeout(() => setStep((s) => s + 1), ms);
    return () => window.clearTimeout(h);
  }, [ms, step]);
  const r = RESULTS[i] as (typeof RESULTS)[number];
  const streak = r.miss ? 0 : i + 1;
  const f = flash({ ...r, replied: part >= 1, deviation: part >= 1 ? r.deviation : null });
  const shown = part < 2 ? f : null;
  const burst = shown ? burstOf(shown, streak) : null;
  const lives = i === RESULTS.length - 1 ? 2 : 3;
  return (
    <Frame
      name="流れ: 結果 → 幕間（繰り返し。応答は 0.25 秒後）"
      heat={heatOf(streak)}
      punch={punchOf(shown)}
      band={<Band turn={i + 1} lives={lives} deviations={[50, 54]} lost={r.miss} />}
    >
      <Screen n={i + 1} />
      {shown && <Result key={i} flash={shown} lives={lives} streak={streak} />}
      {part === 2 && (
        <ChannelPage
          turn={i + 2}
          meta={META[(i + 1) % META.length] as (typeof META)[number]}
          lap={0}
        />
      )}
      <Voices burst={burst} burstKey={burst ? `${i}:${burst.word}` : ""} front={part === 2} />
    </Frame>
  );
}

const TITLES = [
  "もぐらたたき",
  "スパッと",
  "ためジャンプ",
  "ながおし",
  "ハードル",
  "やじるしフリック",
];
const DEVS: (number | null)[] = [
  58.2,
  63.4,
  47.1,
  null,
  71.0,
  38.3,
  55.5,
  49.9,
  61.2,
  null,
  57.3,
  36.4,
];
const report: RunReport = {
  run_id: "01M782MV00TMYMTHTGG5C6KS3A",
  mode: "endless",
  ended: "lives",
  reached: DEVS.length,
  avg_deviation: 52.1,
  symbols: null,
  turns: DEVS.map((d, i) => ({
    turn: i,
    post_id: `P${i % TITLES.length}`,
    kind: i === 9 ? "skip" : d !== null && d < 40 ? "miss" : "ok",
    deviation: d,
    ratio: i === 3 ? 0.62 : null,
    is_new: i === 3,
    speed: i >= 6 ? 1.125 : 1,
  })),
};
const titles = Object.fromEntries(TITLES.map((t, i) => [`P${i}`, { title: t }]));
const outside = <Band turn={null} lives={null} deviations={[]} />;

/* ---------- 特番（デイリー。#385）。キャンバス「GameFeed 主な画面」の 2 段目と見比べる ---------- */

const DAILY = {
  theme: { slug: "reflex", title: "はやく押せ" },
  date: "2026-12-27",
  recorded: true,
};
const TODAY = { date: DAILY.date, theme: { ...DAILY.theme, games: 10 } };
const OTHER = { date: DAILY.date, theme: { slug: "rhythm", title: "リズムの日", games: 10 } };
const KEPT: DailyRecord = {
  slug: "reflex",
  date: DAILY.date,
  runId: "R",
  done: true,
  avg: 52.2,
  symbols: "◎○△○◎×○○△—",
  titles: {},
};
const DAILY_GAMES = [
  "もぐらたたき",
  "ほしキャッチ",
  "ぷちぷち",
  "いまだ！ボタン",
  "ふうせん",
  "れんだロケット",
  "あめよけ",
  "いろあわせ",
  "とびばこ",
  "まと当て",
];
const dailyReport = (deviations: (number | null)[], symbols: string, avg: number): RunReport => ({
  run_id: "01M782MV00TMYMTHTGG5C6KS3A",
  mode: "daily",
  ended: "limit",
  reached: deviations.length,
  avg_deviation: avg,
  symbols,
  turns: deviations.map((deviation, turn) => ({
    turn,
    post_id: `D${turn}`,
    kind: "ok",
    deviation,
    ratio: null,
    is_new: deviation === null,
    speed: 1,
  })),
  daily: DAILY,
});
const dailyTitles = Object.fromEntries(DAILY_GAMES.map((title, i) => [`D${i}`, { title }]));
const FIRST = dailyReport([62, 55, 44, 51, 66, 35, 57, 52, 48, null], "◎○△○◎×○○△—", 52.2);
const AGAIN = {
  ...dailyReport([60, 58, 49, 55, 64, 47, 61, 54, 50, null], "◎○△○◎△◎○○—", 55.3),
  daily: { ...DAILY, recorded: false },
};

function DailySamples() {
  const outside = <Band turn={null} lives={null} deviations={[]} label="特番" />;
  const cover = (over: Partial<Parameters<typeof dailyCover>[0]>) =>
    dailyCover({
      daily: DAILY,
      games: 10,
      linkDate: DAILY.date,
      today: TODAY,
      record: null,
      ...over,
    });
  const practice = { ...DAILY, recorded: false };
  const title = "年末年始の特別編成 反射神経と集中力をためす 10 本勝負 総集編";
  const long = { ...DAILY, theme: { slug: "x", title } };
  const covers = [
    ["特番の表紙", {}],
    ["特番の表紙: 2 回目から", { daily: practice, record: KEPT }],
    ["特番の表紙: 2 回目から（値なし）", { daily: practice }],
    ["特番の表紙: 前の日のリンク", { linkDate: "2026-12-25", today: OTHER }],
    ["特番の表紙: 長い題", { daily: long, today: null }],
  ] as const;
  return (
    <>
      {covers.map(([name, over]) => (
        <Frame key={name} name={name} band={outside}>
          <DailyCover view={cover(over)} onStart={() => {}} waiting={null} />
        </Frame>
      ))}
      <Frame name="特番の表紙: 読み込み中、朝" slot="asa" band={outside}>
        <DailyCover view={cover({})} onStart={null} waiting="読み込んでいます…" />
      </Frame>
      <Frame
        name="特番の途中（幕間）"
        band={<Band turn={3} total={10} lives={null} deviations={[62, 55]} />}
      >
        <ChannelPage turn={3} meta={{ verb: "れんだ！", input: "tap" }} lap={0} />
      </Frame>
      <Frame name="特番の結果発表" band={outside}>
        <Finale reached={10} avg={52.2} label="平均 偏差値" onSkip={() => {}} still />
      </Frame>
      {(
        [
          ["特番の成績表", FIRST, TODAY, "gold"],
          ["特番の成績表: 練習", AGAIN, TODAY, "gold"],
          ["特番の成績表: 今日のお題でない、深夜", FIRST, OTHER, "yoru"],
        ] as const
      ).map(([name, r, today, slot]) => (
        <Frame
          key={name}
          name={name}
          slot={slot}
          band={<Band turn={null} lives={null} deviations={[]} label="結果" />}
        >
          <ChannelReportPage
            report={channelReportView(r, {
              unsettled: 0,
              titles: dailyTitles,
              daily: dailyHead(r, r.daily ?? DAILY, { today, record: KEPT }),
            })}
            next={
              <ReportNext
                daily={{ isToday: today === TODAY }}
                today={today === TODAY ? null : { title: "リズムの日", href: "#" }}
              />
            }
          >
            {actions}
          </ChannelReportPage>
        </Frame>
      ))}
    </>
  );
}

/** 本番では `ShareButtons` などが入る。ここでは形だけ */
const actions = (
  <>
    <button type="button" className="ch-button">
      もう一回
    </button>
    <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "2.4cqw" }}>
      <button type="button" className="ch-button" data-quiet="">
        X
      </button>
      <button type="button" className="ch-button" data-quiet="">
        共有する
      </button>
    </div>
  </>
);

/** 結果発表を繰り返す。数字が回って止まり、声が流れ、舞台が弾む（45 未満は揺れる） */
const FINALES = [66.3, 53.8, 47.2, 41.5];
function FinaleFlow() {
  const [round, setRound] = useState(0);
  const [burst, setBurst] = useState<{ key: string; burst: Burst; punch: Punch } | null>(null);
  const avg = FINALES[round % FINALES.length] as number;
  useEffect(() => {
    const h = window.setTimeout(() => {
      setBurst(null);
      setRound((r) => r + 1);
    }, 3400);
    return () => window.clearTimeout(h);
  }, [round]);
  return (
    <Frame
      name="流れ: 結果発表（繰り返し）"
      punch={burst?.punch ?? null}
      band={<Band turn={12} lives={0} deviations={[avg]} />}
    >
      <Finale
        key={round}
        reached={12}
        avg={avg}
        onSkip={() => setRound((r) => r + 1)}
        onSettle={() =>
          setBurst({ key: `f${round}`, burst: finaleBurst(avg), punch: finalePunch(avg) })
        }
      />
      <Voices burst={burst?.burst ?? null} burstKey={burst?.key ?? ""} front={false} />
    </Frame>
  );
}

export function ChannelSamples() {
  useEffect(loadChannelFonts, []);
  const band = <Band turn={7} lives={3} deviations={[52, 58, 61]} />;
  const meta = { verb: "うけとめろ！", input: "drag" } as const;
  return (
    <main
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fill, 300px)",
        gap: 24,
        padding: 24,
        background: "#222",
        minHeight: "100vh",
      }}
    >
      <DailySamples />
      <Flow />
      <Frame name="表紙" band={outside}>
        <Cover onStart={() => {}} waiting={null} />
      </Frame>
      <Frame name="表紙: 共有リンクから（元のランの記録）" band={outside}>
        <Cover onStart={() => {}} waiting={null} record="23 本に挑戦" />
      </Frame>
      <Frame name="表紙: 読み込み中、朝" slot="asa" band={outside}>
        <Cover onStart={null} waiting="読み込んでいます…" />
      </Frame>
      <Frame name="知らせ: 通信エラー、深夜" slot="yoru" band={outside}>
        <Notice>
          <p className="ch-telop">通信エラー</p>
          <p>ゲームを読み込めませんでした。通信の状態を確かめて、もう一度試してください。</p>
          <button type="button" className="ch-button">
            もう一回
          </button>
        </Notice>
      </Frame>
      <ResultFlow />
      <ResultStill name="結果: 応答の前（点数だけ）" flash={flash({})} />
      <ResultStill name="結果: 神回！" flash={flash({ deviation: 71.3 })} streak={5} />
      <ResultStill name="結果: 好評！" flash={flash({ deviation: 56 })} streak={2} />
      <ResultStill name="結果: まずまず" flash={flash({ score: 8, deviation: 43.2 })} />
      <ResultStill
        name="結果: 未校正（OK！）"
        flash={flash({ replied: true, deviation: null })}
        streak={1}
      />
      <ResultStill
        name="結果: ミス（応答の前）"
        flash={flash({ score: 3, miss: true })}
        lives={2}
      />
      <ResultStill
        name="結果: ミス（偏差値が届いた）"
        flash={flash({ score: 3, miss: true, deviation: 31.4 })}
        lives={0}
      />
      <ResultStill name="結果: 時間切れ" flash={flash({ via: "timeout", score: null })} />
      <ResultStill name="結果: 端（偏差値 22）" flash={flash({ score: 1, deviation: 22 })} />
      <ResultStill name="結果: 端（偏差値 79）、朝" flash={flash({ deviation: 79 })} slot="asa" />
      <ResultStill
        name="結果: 4 桁の点数、深夜"
        flash={flash({ score: 2400, deviation: 60 })}
        slot="yoru"
      />
      <FinaleFlow />
      <Frame
        name="放送終了（成績表を待つ間）"
        band={<Band turn={12} lives={0} deviations={[52.1]} />}
      >
        <Screen n={12} />
        <OffAir word="放送終了">
          <p>成績表を読み込んでいます…</p>
        </OffAir>
      </Frame>
      <Frame
        name="放送終了（成績表を受け取れなかった）"
        band={<Band turn={12} lives={0} deviations={[]} />}
      >
        <OffAir word="放送終了">
          <p>成績表を受け取れませんでした。</p>
          <button type="button" className="ch-button">
            もう一度受け取る
          </button>
        </OffAir>
      </Frame>
      {[66.3, 53.8, 47.2, 41.5].map((avg) => (
        <Frame
          key={avg}
          name={`結果発表: 止まった後（${avg}）`}
          band={<Band turn={12} lives={0} deviations={[avg]} />}
        >
          <Finale reached={12} avg={avg} onSkip={() => {}} still />
        </Frame>
      ))}
      <Frame name="成績表" band={<Band turn={null} lives={null} deviations={[]} label="結果" />}>
        <ChannelReportPage report={channelReportView(report, { unsettled: 0, titles })}>
          {actions}
        </ChannelReportPage>
      </Frame>
      <Frame
        name="成績表: 朝、通信できなかった手番あり、元のランの記録"
        slot="asa"
        band={<Band turn={null} lives={null} deviations={[]} label="結果" />}
      >
        <ChannelReportPage
          report={channelReportView(report, {
            unsettled: 2,
            titles,
            record: "この山札の記録 23 本まで、あと 18 本",
          })}
        >
          {actions}
        </ChannelReportPage>
      </Frame>
      <Frame name="成績表: 偏差値なし（中断）" slot="yoru" band={outside}>
        <ChannelReportPage
          report={channelReportView(
            {
              ...report,
              ended: "abandoned",
              reached: 2,
              avg_deviation: null,
              turns: report.turns.slice(3, 4),
            },
            { unsettled: 0, titles },
          )}
        >
          {actions}
        </ChannelReportPage>
      </Frame>
      <Frame name="帯: ランの外" band={<Band turn={null} lives={null} deviations={[]} />}>
        <Screen n={0} />
      </Frame>
      <Frame
        name="帯: 偏差値が下がった、残機を失った直後"
        band={<Band turn={12} lives={1} deviations={[60, 38]} lost />}
      >
        <Screen n={12} />
      </Frame>
      <Frame
        name="帯: デイリー（残機なし）、まだ応答なし"
        band={<Band turn={1} lives={null} deviations={[]} />}
      >
        <Screen n={1} />
      </Frame>
      {([0, 1, 2, 3] as const).map((heat) => (
        <Frame key={heat} name={`幕間: 熱 ${heat}（連続 ${heat * 2}〜）`} heat={heat} band={band}>
          <ChannelPage turn={7} meta={meta} lap={0} />
        </Frame>
      ))}
      <Frame name="幕間: 朝" slot="asa" band={band}>
        <ChannelPage turn={7} meta={{ verb: "タップ！", input: "tap" }} lap={0} />
      </Frame>
      <Frame name="幕間: 深夜、2 周目" slot="yoru" band={band}>
        <ChannelPage turn={14} meta={{ verb: "ためろ！", input: "hold" }} lap={1} />
      </Frame>
      <Frame name="幕間: 朝、熱 3" slot="asa" heat={3} band={band}>
        <ChannelPage turn={7} meta={{ verb: "よけろ！", input: "swipe" }} lap={0} />
      </Frame>
      <Frame name="幕間: ready がまだ" band={band}>
        <ChannelPage turn={7} meta={null} lap={0} />
      </Frame>
      <Frame name="幕間: 続きから" band={band}>
        <ChannelPage turn={7} meta={meta} lap={0} resuming />
      </Frame>
      <Frame name="幕間: 長い動詞" band={band}>
        <ChannelPage turn={7} meta={{ verb: "ぴったりでとめろ！", input: "tap" }} lap={0} />
      </Frame>
      {(["gold", "yoru", "asa"] as const).map((next) => (
        <Frame key={next} name={`番組替わり: ${next} へ`} slot={next} band={band}>
          <SwapPage next={next} />
        </Frame>
      ))}
      <p style={{ font: "13px system-ui", color: "#ccc", gridColumn: "1 / -1" }}>
        番組替わりの回数の見本: 手番 0 / 9 / 10 / 20 / 49 を始めるまでに{" "}
        {[0, 9, 10, 20, 49].map(swapsBefore).join(" / ")} 回
      </p>
    </main>
  );
}
