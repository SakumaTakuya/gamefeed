// ラン画面の絵（host-design.md）。進行（`RunView`）を受け取って、帯と舞台を描く。進行は読むだけで、変えない（H3）。
// 何を出すかの計算は `channel.ts`（`chromeOf`、`voicesFeed`）。部品は `Channel*.tsx`。
// iframe（ゲームの画面）は呼ぶ側が `children` で渡す。Host の層はその上に重ねる（se#A.3、run#A.5、hd#A.9）。
import { type ReactNode, useEffect, useState } from "react";
import { Haptic } from "../haptic/Haptic.tsx";
import type { RunReport, Today } from "./api.ts";
import { Band, ChannelCol, ChannelPage, Cover, DailyCover, Notice, SwapPage } from "./Channel.tsx";
import { ChannelReportPage, Finale, OffAir, ReportNext } from "./ChannelReport.tsx";
import { Result, Voices } from "./ChannelResult.tsx";
import {
  type Burst,
  channelReportView,
  chromeOf,
  finaleBurst,
  finalePunch,
  type Punch,
  type Slot,
  voicesFeed,
} from "./channel.ts";
import type { RunView } from "./controller.ts";
import { type DailyCoverView, type DailyRecord, dailyHead, isToday } from "./daily.ts";
import { type RunRecord, recordLine, recordTag } from "./open.ts";
import { ShareButtons } from "./ShareButtons.tsx";
import { dailyShareText, runShareText } from "./share.ts";

/** 特番（デイリー）の画面に要る、ランの外の値（hd#A.4、A.8。#385） */
export interface DailyContext {
  today: Today | null;
  /** この端末が覚えている、このお題・日付の記録（ランを始める前のもの） */
  record: DailyRecord | null;
  /** 山札の本数。成績表を読み直したときは分からない */
  games: number | null;
}

/** 成績表の「もう一回」と共有。特番は練習になることと、文面が違う */
function ReportActions(props: {
  report: RunReport;
  context: DailyContext | null;
  shareUrl: string;
  busy: boolean;
  onAgain: () => void;
}) {
  const { report, context, busy } = props;
  const { daily } = report;
  const text = daily
    ? dailyShareText(report, daily, {
        isToday: isToday(daily, context?.today ?? null),
        games: context?.games ?? null,
      })
    : runShareText(report);
  return (
    <>
      <Haptic off={busy}>
        <button type="button" className="ch-button" onClick={props.onAgain} disabled={busy}>
          {busy ? "読み込んでいます…" : daily ? "もう一回（練習）" : "もう一回"}
        </button>
      </Haptic>
      <ShareButtons target={{ text, url: props.shareUrl }} />
    </>
  );
}

/** 特番の成績表の見出し。エンドレスなら null */
const headOf = (report: RunReport, context: DailyContext | null) =>
  report.daily ? dailyHead(report, report.daily, context ?? { today: null, record: null }) : null;

/** ボタンの下の行き先（hd#A.8） */
const nextOf = (
  report: RunReport,
  context: DailyContext | null,
  card: { title: string; href: string } | null,
) => (
  <ReportNext
    today={card}
    daily={report.daily ? { isToday: isToday(report.daily, context?.today ?? null) } : null}
  />
);

/**
 * 自分の閉じたランを開いたときの成績表（run#A.14、#299）。進行は無い。`GET /runs/{id}` の成績表をそのまま出す。
 * 結果発表は挟まない（読み直すたびに演出をやり直さない）
 */
export function OwnReportScreen(props: {
  report: RunReport;
  /** 遊んだときに端末が覚えた題名。覚えていなければ空 */
  titles: Readonly<Record<string, { title: string }>>;
  slot: Slot;
  shareUrl: string;
  /** 特番の成績表なら、その値 */
  daily?: DailyContext | null;
  /** カード「今日の特番」。出さないなら null */
  todayCard?: { title: string; href: string } | null;
  /** 次のランを作っている間 */
  busy: boolean;
  onAgain: () => void;
}) {
  const { report } = props;
  const context = props.daily ?? null;
  return (
    <Stage
      slot={props.slot}
      band={
        <Band
          turn={null}
          lives={null}
          deviations={report.turns.flatMap((t) => (t.deviation === null ? [] : [t.deviation]))}
          label="結果"
        />
      }
    >
      <ChannelReportPage
        report={channelReportView(report, {
          unsettled: 0,
          titles: props.titles,
          daily: headOf(report, context),
        })}
        next={nextOf(report, context, props.todayCard ?? null)}
      >
        <ReportActions
          report={report}
          context={context}
          shareUrl={props.shareUrl}
          busy={props.busy}
          onAgain={props.onAgain}
        />
      </ChannelReportPage>
    </Stage>
  );
}

/** 画面の枠。上に帯、その下に縦長 9:16 の舞台（gc#A.2、hd#A.3） */
export function Stage(props: {
  slot: Slot;
  heat?: 0 | 1 | 2 | 3;
  punch?: Punch | null;
  band: ReactNode;
  children?: ReactNode;
}) {
  return (
    <ChannelCol slot={props.slot} heat={props.heat ?? 0} punch={props.punch ?? null}>
      {props.band}
      <div className="ch-box">{props.children}</div>
    </ChannelCol>
  );
}

export function RunScreen(props: {
  view: RunView;
  /** ランを始めたときの色の組（hd#A.2） */
  startSlot: Slot;
  /** 成績表の共有に載せるリンク（`/r/<run_id>`、特番は `/t/<theme>/<date>`。run#A.11） */
  shareUrl: string;
  /** 特番（デイリー）のランなら、表紙の中身と、成績表に要る値 */
  daily?: (DailyContext & { cover: DailyCoverView }) | null;
  /** カード「今日の特番」。出さないなら null */
  todayCard?: { title: string; href: string } | null;
  /** 次のランを作っている間。「もう一回」を押せなくする */
  busy: boolean;
  /** `/r/<run_id>` から来たランの、元のランの記録（run#A.14）。読めていなければ null */
  record?: RunRecord | null;
  onBegin: () => void;
  onAgain: () => void;
  onRetryFinish: () => void;
  onSkipFinale: () => void;
  /** 結果発表で数字が止まった（音を鳴らす。hd#A.13） */
  onFinaleSettled?: () => void;
  /** ゲームの iframe */
  children?: ReactNode;
}) {
  const { view, busy } = props;
  const { run } = view;
  const chrome = chromeOf(view, props.startSlot);
  const { screen } = chrome;
  const daily = props.daily ?? null;
  const feed = voicesFeed(view);
  // 結果発表で数字が止まった瞬間の、声と舞台の動き（hd#A.8）
  const [settled, setSettled] = useState<{ burst: Burst; punch: Punch } | null>(null);
  useEffect(() => {
    if (screen !== "finale") setSettled(null);
  }, [screen]);

  const again = (
    <Haptic off={busy}>
      <button type="button" className="ch-button" onClick={props.onAgain} disabled={busy}>
        {busy ? "読み込んでいます…" : "もう一回"}
      </button>
    </Haptic>
  );
  const waiting = run.loadSkips > 0 ? "読み込みに時間がかかっています…" : "読み込んでいます…";
  const onStart = view.startable ? props.onBegin : null;

  let layer: ReactNode = null;
  if (screen === "cover") {
    layer = daily ? (
      <DailyCover view={daily.cover} onStart={onStart} waiting={waiting} />
    ) : (
      <Cover
        onStart={onStart}
        waiting={waiting}
        record={props.record ? recordTag(props.record) : null}
      />
    );
  } else if (screen === "swap") {
    layer = <SwapPage next={chrome.slot} />;
  } else if (screen === "interlude") {
    layer =
      run.phase === "resuming" ? (
        <ChannelPage turn={chrome.turn ?? 1} meta={view.current} lap={chrome.lap} resuming />
      ) : (
        <ChannelPage turn={chrome.turn ?? 1} meta={view.next?.meta ?? null} lap={chrome.lap} />
      );
  } else if (screen === "result") {
    layer = <Result flash={view.flash} lives={run.lives} streak={chrome.streak} />;
  } else if (screen === "notice") {
    // 読み込みの skip が 3 本。成績表は出さない（run#A.6）
    layer = (
      <Notice>
        <p className="ch-telop">通信エラー</p>
        <p>ゲームを読み込めませんでした。通信の状態を確かめて、もう一度試してください。</p>
        {again}
      </Notice>
    );
  } else if (screen === "offair") {
    layer = (
      <OffAir word={run.ended === "abandoned" ? "中断" : "放送終了"}>
        {view.report.kind === "failed" ? (
          <>
            <p>成績表を受け取れませんでした。</p>
            <button type="button" className="ch-button" onClick={props.onRetryFinish}>
              もう一度受け取る
            </button>
            {again}
          </>
        ) : (
          <p>{run.phase === "closing" ? "記録を送っています…" : "成績表を読み込んでいます…"}</p>
        )}
      </OffAir>
    );
  } else if (view.report.kind === "ready") {
    const report = view.report.report;
    if (screen === "finale" && report.avg_deviation !== null) {
      const avg = report.avg_deviation;
      layer = (
        <Finale
          reached={report.reached}
          avg={avg}
          {...(daily ? { label: "平均 偏差値" } : {})}
          onSkip={props.onSkipFinale}
          onSettle={() => {
            setSettled({ burst: finaleBurst(avg), punch: finalePunch(avg) });
            props.onFinaleSettled?.();
          }}
        />
      );
    } else if (screen === "report") {
      // 共有（run#A.11）。「もう一回」が主で、その下に X と「共有する」を小さく並べる
      layer = (
        <ChannelReportPage
          report={channelReportView(report, {
            unsettled: view.unsettled,
            titles: view.titles,
            record: props.record ? recordLine(props.record, report.reached) : null,
            daily: headOf(report, daily),
          })}
          next={nextOf(report, daily, props.todayCard ?? null)}
        >
          <ReportActions
            report={report}
            context={daily}
            shareUrl={props.shareUrl}
            busy={busy}
            onAgain={props.onAgain}
          />
        </ChannelReportPage>
      );
    }
  }

  const finale = screen === "finale";
  return (
    <Stage
      slot={chrome.slot}
      heat={chrome.heat}
      punch={finale ? (settled?.punch ?? null) : chrome.punch}
      band={
        <Band
          turn={chrome.turn}
          total={daily?.games ?? null}
          lives={chrome.lives}
          deviations={view.deviations}
          lost={chrome.lost}
          {...(screen === "report" ? { label: "結果" } : daily ? { label: "特番" } : {})}
        />
      }
    >
      {props.children}
      {layer}
      {/* 声と紙吹雪。舞台に置きっぱなしにして、結果と結果発表のときに流す。ゲームが動いている間は消す（hd#A.6） */}
      <Voices
        burst={finale ? (settled?.burst ?? null) : feed.burst}
        burstKey={finale ? (settled ? "finale" : "") : feed.key}
        front={finale ? false : feed.front}
        playing={feed.playing}
      />
    </Stage>
  );
}
