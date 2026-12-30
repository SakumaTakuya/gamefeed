// ゲームページの結果の幕（run.md A.14「結果の幕の並び」、#362）。値を受け取って描くだけ。
// 絵は、キャンバス「GameFeed 主な画面」の「ゲームページ 結果」。何を出すかは `view.ts`、見た目は `game.css`。
import "./game.css";
import type { CSSProperties } from "react";
import { Haptic } from "../haptic/Haptic.tsx";
import { ShareButtons } from "../run/ShareButtons.tsx";
import { SoundButton } from "../sound/SoundButton.tsx";
import type { GameView, HistogramView } from "./view.ts";

export type ResultView = Extract<GameView, { kind: "result" }>;

export function GameResult(props: {
  view: ResultView;
  /** 共有するリンク（`/g/<post_id>`） */
  shareUrl: string;
  /** 通報の結果の文（「通報しました」など）。あれば、通報のボタンの代わりに出す */
  reportNote: string | null;
  onAgain: () => void;
  onLike: () => void;
  onReport: () => void;
}) {
  const { view } = props;
  // 「12 点」の数字だけを大きく書く
  const score = /^(\d+) (.+)$/.exec(view.main);
  return (
    <div className="gp">
      <header className="gp-band">
        <a href="/">GameFeed</a>
        <span className="snd-side">
          1 本だけ
          <SoundButton />
        </span>
      </header>
      <div className="gp-pad">
        <div className="gp-head">
          <div>
            <h1 className="gp-title">{view.title}</h1>
            {view.byline && <span className="gp-dim">{view.byline}</span>}
          </div>
          {view.like && (
            <button
              type="button"
              className="gp-like"
              disabled={view.like.liked}
              aria-pressed={view.like.liked}
              aria-label={view.like.liked ? "いいね済み" : "いいね"}
              onClick={props.onLike}
            >
              {view.like.liked ? "♥" : "♡"}{" "}
              {view.like.count === null
                ? view.like.liked
                  ? "いいね済み"
                  : "いいね"
                : view.like.count.toLocaleString("ja-JP")}
            </button>
          )}
        </div>
        <section className="gp-card">
          {view.word && <span className="gp-tel gp-word">{view.word}</span>}
          <p className="gp-tel gp-score">
            {score ? score[1] : view.main}
            {score && <small> {score[2]}</small>}
          </p>
          {view.sub && <p>{view.sub}</p>}
          {view.histogram && (
            <Chart
              histogram={view.histogram}
              deviation={view.deviation}
              mine={score ? view.main : null}
            />
          )}
          {view.author && <p className="gp-dim">{view.author}</p>}
        </section>
        <Haptic>
          <button type="button" className="gp-btn" onClick={props.onAgain}>
            もう一回
          </button>
        </Haptic>
        {view.shareText && (
          <ShareButtons
            target={{ text: view.shareText, url: props.shareUrl }}
            classes={{ box: "gp-share", x: "gp-btn2 gp-x", sheet: "gp-btn2 gp-sheet" }}
          />
        )}
        <div className="gp-foot">
          <a href="/endless">ほかのゲームを続けて遊ぶ</a>
          {view.canReport &&
            (props.reportNote ? (
              <p className="gp-dim">{props.reportNote}</p>
            ) : (
              <button type="button" className="gp-text" onClick={props.onReport}>
                通報
              </button>
            ))}
        </div>
      </div>
    </div>
  );
}

/** 点数の分布（校正済みの投稿だけ）。色の付いた棒が今の結果で、その上に「あなたはここ！」と今の偏差値 */
function Chart(props: {
  histogram: HistogramView;
  deviation: string | null;
  /** 自分の点数（「42 点」）。図は絵として読まれ、中の札は読み上げられないので、説明の文に入れる */
  mine: string | null;
}) {
  const { histogram, deviation, mine } = props;
  const { from, to, mineAt } = histogram;
  const label =
    `みんなの点数の分布（${from} 点から ${to} 点）` +
    (mineAt !== null && mine ? `。あなたは ${mine}` : "") +
    (mineAt !== null && deviation ? `、偏差値 ${deviation}` : "");
  return (
    <>
      <div
        className="gp-chart"
        role="img"
        aria-label={label}
        // CSS の変数（--at）は React の型に無い
        style={{ "--at": mineAt ?? 0 } as any as CSSProperties}
      >
        <div className="gp-bars">
          {histogram.bars.map((bar, i) => (
            <span
              // 棒は並びが変わらない（区間の位置がそのまま識別子）
              key={i}
              data-mine={bar.mine ? "" : undefined}
              // 0 件の区間も細い線で残す（区間があることは見せる）
              style={{ height: `${bar.ratio * 100}%` }}
            />
          ))}
        </div>
        {mineAt !== null && (
          <>
            <span className="gp-stem" />
            <span className="gp-osd gp-here">あなたはここ！{deviation && <b> {deviation}</b>}</span>
          </>
        )}
      </div>
      <div className="gp-axis gp-dim">
        <span>{from.toLocaleString("ja-JP")}</span>
        <span>みんなの点数</span>
        <span>{to.toLocaleString("ja-JP")}</span>
      </div>
    </>
  );
}
