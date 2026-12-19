// ラン画面の絵（host-design.md）。進行（`RunView`）を受け取って、帯と舞台を描く。進行は読むだけで、変えない（H3）。
// 何を出すかの計算は `channel.ts`（`chromeOf`、`voicesFeed`）。部品は `Channel*.tsx`。
// iframe（ゲームの画面）は呼ぶ側が `children` で渡す。Host の層はその上に重ねる（se#A.3、run#A.5、hd#A.9）。
import { type ReactNode, useEffect, useState } from "react";
import type { RunReport } from "./api.ts";
import { Band, ChannelCol, ChannelPage, Cover, Notice, SwapPage } from "./Channel.tsx";
import { ChannelReportPage, Finale, OffAir } from "./ChannelReport.tsx";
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
import { type RunRecord, recordLine, recordTag } from "./open.ts";
import { ShareButtons } from "./ShareButtons.tsx";
import { runShareText } from "./share.ts";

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
  /** 次のランを作っている間 */
  busy: boolean;
  onAgain: () => void;
}) {
  const { report, busy } = props;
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
      <ChannelReportPage report={channelReportView(report, { unsettled: 0, titles: props.titles })}>
        <button type="button" className="ch-button" onClick={props.onAgain} disabled={busy}>
          {busy ? "読み込んでいます…" : "もう一回"}
        </button>
        <ShareButtons target={{ text: runShareText(report), url: props.shareUrl }} />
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
  /** 成績表の共有に載せるリンク（`/r/<run_id>`。run#A.11） */
  shareUrl: string;
  /** 次のランを作っている間。「もう一回」を押せなくする */
  busy: boolean;
  /** `/r/<run_id>` から来たランの、元のランの記録（run#A.14）。読めていなければ null */
  record?: RunRecord | null;
  onBegin: () => void;
  onAgain: () => void;
  onRetryFinish: () => void;
  onSkipFinale: () => void;
  /** ゲームの iframe */
  children?: ReactNode;
}) {
  const { view, busy } = props;
  const { run } = view;
  const chrome = chromeOf(view, props.startSlot);
  const { screen } = chrome;
  const feed = voicesFeed(view);
  // 結果発表で数字が止まった瞬間の、声と舞台の動き（hd#A.8）
  const [settled, setSettled] = useState<{ burst: Burst; punch: Punch } | null>(null);
  useEffect(() => {
    if (screen !== "finale") setSettled(null);
  }, [screen]);

  const again = (
    <button type="button" className="ch-button" onClick={props.onAgain} disabled={busy}>
      {busy ? "読み込んでいます…" : "もう一回"}
    </button>
  );

  let layer: ReactNode = null;
  if (screen === "cover") {
    layer = (
      <Cover
        onStart={view.startable ? props.onBegin : null}
        waiting={run.loadSkips > 0 ? "読み込みに時間がかかっています…" : "読み込んでいます…"}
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
          onSkip={props.onSkipFinale}
          onSettle={() => setSettled({ burst: finaleBurst(avg), punch: finalePunch(avg) })}
        />
      );
    } else if (screen === "report") {
      // 共有（run#A.11）。「もう一回」が主で、その下に X と「共有する」を小さく並べる
      const target = { text: runShareText(report), url: props.shareUrl };
      layer = (
        <ChannelReportPage
          report={channelReportView(report, {
            unsettled: view.unsettled,
            titles: view.titles,
            record: props.record ? recordLine(props.record, report.reached) : null,
          })}
        >
          {again}
          <ShareButtons target={target} />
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
          lives={chrome.lives}
          deviations={view.deviations}
          lost={chrome.lost}
          {...(screen === "report" ? { label: "結果" } : {})}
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
