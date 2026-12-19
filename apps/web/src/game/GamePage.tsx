// ゲームページ（run#A.14、product#3 の 5）。公開済みのゲームを 1 本だけ遊ぶ。ランを経由しない。
// 配信するかどうかは配信オリジンが決める（se#A.5）。`GET /api/posts/{id}` は、見られない投稿をすぐ
// 「開けません」にすることと作者名・いいね・プレイ数のために読む。読めなくても遊ぶのは止めない。
// 校正済みのゲームは、結果の点数の「今の偏差値」も読む（product#5.3）。
import type { ReportCategory } from "@gamefeed/domain";
import { useEffect, useRef, useState } from "react";
import { LOOK, primaryButton, quietButton, telop } from "../channel-look.ts";
import { loadChannelFonts } from "../fonts.ts";
import { GameFrame } from "../game-frame.tsx";
import { gameUrl } from "../game-url.ts";
import { HOST_STAGE } from "../host-stage.ts";
import { deviceId } from "../run/device-id.ts";
import { useSinglePlayer } from "../single/use-single-player.ts";
import { fetchDeviation, fetchPost, type PostLookup, sendLike } from "./api.ts";
import { GameResult } from "./GameResult.tsx";
import { REPORT_OPTIONS, type ReportResult, reportDraft, sendReport } from "./report.ts";
import { sendSinglePlay, singlePlayBody } from "./single-play.ts";
import { type Counts, gameView, STOPPED_TEXT, UNAVAILABLE_TEXT } from "./view.ts";

const GAMES_ORIGIN: string | undefined = import.meta.env.VITE_GAMES_ORIGIN;

/** 端末の主体（dm#A.1）。ストレージが使えないと呼ぶたびに変わるので、1 回だけ作って持つ */
let cachedDevice: string | null = null;
function device(): string {
  cachedDevice ??= deviceId(
    {
      // localStorage に触るだけで例外になる端末がある。deviceId の中で受ける
      getItem: (k) => window.localStorage.getItem(k),
      setItem: (k, v) => window.localStorage.setItem(k, v),
    },
    (bytes) => crypto.getRandomValues(bytes),
  );
  return cachedDevice;
}

export function GamePage({ postId }: { postId: string }) {
  useEffect(loadChannelFonts, []);
  if (!GAMES_ORIGIN) {
    return (
      <main style={styles.stage}>
        <p style={styles.note}>配信オリジン（VITE_GAMES_ORIGIN）が設定されていません。</p>
      </main>
    );
  }
  return <Player postId={postId} src={gameUrl(GAMES_ORIGIN, postId)} />;
}

function Player({ postId, src }: { postId: string; src: string }) {
  const { player, frameRef } = useSinglePlayer();
  // iframe の読み込みと並行して投稿を読む
  const [lookup, setLookup] = useState<PostLookup | null>(null);
  useEffect(() => {
    let alive = true;
    void fetchPost(postId, device()).then((r) => {
      if (alive) setLookup(r);
    });
    return () => {
      alive = false;
    };
  }, [postId]);

  // いいねは押したらすぐ「済み」にし、届かなかったら戻す（もう一度押せる）
  const [likedHere, setLikedHere] = useState(false);
  const like = () => {
    setLikedHere(true);
    void sendLike(postId, device()).then((ok) => {
      if (!ok) setLikedHere(false);
    });
  };

  // 通報（mo#A.4）。結果の幕から開き、カテゴリと任意のコメントを送る
  const [reportOpen, setReportOpen] = useState(false);
  const [category, setCategory] = useState<ReportCategory | null>(null);
  const [comment, setComment] = useState("");
  const [reportState, setReportState] = useState<"idle" | "sending" | ReportResult>("idle");
  const draft = reportDraft(category, comment);
  const submitReport = () => {
    if (!draft.ok || reportState === "sending") return;
    setReportState("sending");
    void sendReport(postId, device(), draft.input).then((r) => {
      setReportState(r);
      if (r !== "failed") setReportOpen(false);
    });
  };

  // 「今の偏差値」（product#5.3）。点数のある結果が出るたびに、今の分布に当てた値を読む。
  // 校正済みでない投稿（stats が無い）はサーバが null を返すだけなので、聞かない
  const result = player.state.kind === "ENDED" ? player.state.result : null;
  const score = result?.via === "guest" ? result.score : null;

  // 送信の応答が返った時点の「校正済みか」を読むための写し（effect を張り直さない）
  const calibratedRef = useRef(false);
  calibratedRef.current = lookup?.kind === "found" && lookup.post.stats !== null;

  // 遊んだ結果は、出るたびに送る（run#A.14、sc#A.13）。作った人が配ったリンクで遊ばれた分が、プレイ数と校正に入る。
  // 1 つの結果につき 1 回だけ（再描画で送り直さない）。送れなくても結果の幕はそのまま出す
  const sent = useRef<unknown>(null);
  useEffect(() => {
    if (!result || sent.current === result || player.sessionSeed === null) return;
    sent.current = result;
    const body = singlePlayBody({ seed: player.sessionSeed, result, inputs: player.inputs });
    if (!body) return;
    void sendSinglePlay((url, init) => fetch(url, init), postId, device(), body).then((reply) => {
      // 分布に入った結果は、校正前の投稿を校正済みにすることがある（5 件目）。そのときは
      // 「つくった人は n 点」から偏差値と分布に替わるよう、投稿を読み直す。読めなければ今のまま
      if (reply !== "counted" || calibratedRef.current) return;
      void fetchPost(postId, device()).then((r) => {
        if (r.kind === "found") setLookup(r);
      });
    });
  }, [result, player, postId]);

  const calibrated = lookup?.kind === "found" && lookup.post.stats !== null;
  const [deviation, setDeviation] = useState<number | null>(null);
  useEffect(() => {
    setDeviation(null);
    if (score === null || !calibrated) return;
    let alive = true;
    void fetchDeviation(postId, score).then((d) => {
      if (alive) setDeviation(d);
    });
    return () => {
      alive = false;
    };
  }, [postId, score, calibrated]);

  const view = gameView({
    state: player.state,
    meta: player.meta,
    halted: player.halted,
    lookup,
    likedHere,
    deviation,
  });
  const dead = view.kind === "unavailable" || view.kind === "stopped";
  // 始める前は、静止サムネ（公開直後のジョブが撮った、開始 1.5 秒後の画面）を敷く。文字が読めるよう暗くする
  const thumb =
    (view.kind === "loading" || view.kind === "start") &&
    lookup?.kind === "found" &&
    lookup.post.thumb
      ? thumbBackdrop(postId)
      : null;

  return (
    <main style={styles.stage}>
      <div style={styles.frameBox}>
        {!dead && <GameFrame ref={frameRef} src={src} visible onLoad={player.frameLoaded} />}

        {/* Host の UI は iframe より上のレイヤに置く（se#A.3）。遊んでいる間は何もかぶせない */}
        {view.kind === "result" && !reportOpen && (
          <GameResult
            view={view}
            shareUrl={`${location.origin}/g/${postId}`}
            reportNote={
              reportState === "reported"
                ? "通報しました"
                : reportState === "own"
                  ? "自分のゲームは通報できません"
                  : null
            }
            onAgain={player.again}
            onLike={like}
            onReport={() => setReportOpen(true)}
          />
        )}
        {view.kind !== "playing" && !(view.kind === "result" && !reportOpen) && (
          <div
            style={thumb ? { ...styles.overlay, ...thumb } : styles.overlay}
            data-thumb={thumb ? "" : undefined}
          >
            {view.kind === "loading" && <p>ゲームを読み込んでいます…</p>}

            {view.kind === "start" && (
              <button type="button" style={styles.start} onClick={player.start}>
                <span style={styles.verb}>{view.verb}</span>
                <span style={styles.title}>{view.title}</span>
                {view.author && <span style={styles.title}>@{view.author}</span>}
                {view.stats && <Stats stats={view.stats} />}
                <span>タップしてスタート</span>
              </button>
            )}

            {view.kind === "result" && reportOpen && (
              <div style={styles.report}>
                <p style={styles.reportTitle}>このゲームを通報</p>
                <div style={styles.chips}>
                  {REPORT_OPTIONS.map((o) => (
                    <button
                      key={o.category}
                      type="button"
                      style={category === o.category ? styles.chipOn : styles.chip}
                      aria-pressed={category === o.category}
                      onClick={() => setCategory(o.category)}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
                <textarea
                  style={styles.comment}
                  rows={3}
                  value={comment}
                  placeholder="くわしく（任意。運営だけが読みます）"
                  aria-label="通報のコメント（任意）"
                  onChange={(e) => setComment(e.target.value)}
                />
                <p style={draft.left < 0 ? styles.over : styles.small}>あと {draft.left} 文字</p>
                {reportState === "failed" && (
                  <p style={styles.over}>送れませんでした。もう一度お試しください</p>
                )}
                <div style={styles.row}>
                  <button type="button" style={styles.like} onClick={() => setReportOpen(false)}>
                    やめる
                  </button>
                  <button
                    type="button"
                    style={styles.button}
                    disabled={!draft.ok || reportState === "sending"}
                    onClick={submitReport}
                  >
                    {reportState === "sending" ? "送信中…" : "送信"}
                  </button>
                </div>
              </div>
            )}

            {view.kind === "unavailable" && <p>{UNAVAILABLE_TEXT}</p>}

            {view.kind === "stopped" && (
              <>
                <p>{STOPPED_TEXT}</p>
                <button type="button" style={styles.button} onClick={() => location.reload()}>
                  読み込み直す
                </button>
              </>
            )}

            {dead && (
              <a href="/endless" style={styles.link}>
                ほかのゲームを続けて遊ぶ
              </a>
            )}
          </div>
        )}
      </div>
    </main>
  );
}

/** プレイ数といいね数（校正済みの投稿だけ。product#9 の 5） */
/** 静止サムネを敷くスタイル。画像が読めなくても、下の色（overlay の背景）のまま */
export function thumbBackdrop(postId: string): {
  backgroundImage: string;
  backgroundSize: string;
  backgroundPosition: string;
} {
  return {
    backgroundImage: `linear-gradient(rgba(0, 0, 0, 0.55), rgba(0, 0, 0, 0.55)), url("/api/posts/${postId}/thumb")`,
    backgroundSize: "cover",
    backgroundPosition: "center",
  };
}

function Stats({ stats }: { stats: Counts }) {
  return (
    <span style={styles.stats}>
      <span>▶ {stats.plays.toLocaleString("ja-JP")} プレイ</span>
      <span>♥ {stats.likes.toLocaleString("ja-JP")}</span>
    </span>
  );
}

const styles = {
  stage: {
    ...HOST_STAGE,
    position: "fixed",
    inset: 0,
    display: "grid",
    placeItems: "center",
    background: "#000",
    color: "#fff",
    fontFamily: LOOK.bodyFont,
    fontWeight: 700,
  },
  note: { padding: "0 1.5rem", textAlign: "center", lineHeight: 1.7 },
  // 縦長 9:16 を基準に、画面に収まる最大の大きさ（gc#A.2）
  frameBox: {
    position: "relative",
    height: "min(100dvh, calc(100vw * 16 / 9))",
    aspectRatio: "9 / 16",
    background: "#111",
    overflow: "hidden",
  },
  overlay: {
    position: "absolute",
    inset: 0,
    zIndex: 1,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: "1rem",
    padding: "1.5rem",
    textAlign: "center",
    color: "#fff",
    // 暗い幕（hd#A.6 と同じ濃さ）
    background: "rgba(0, 0, 0, 0.74)",
    // 結果の幕は項目が多い。低い画面で収まらないときは、この中を縦に送る
    overflowY: "auto",
  },
  start: {
    all: "unset",
    position: "absolute",
    inset: 0,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: "1rem",
    cursor: "pointer",
    color: "#fff",
  },
  verb: telop("2.5rem"),
  title: { fontSize: "1rem", opacity: 0.8 },
  stats: {
    display: "flex",
    gap: "1rem",
    fontFamily: LOOK.osdFont,
    fontWeight: 400,
    fontSize: "0.9rem",
    color: LOOK.osd,
  },
  button: primaryButton,
  like: quietButton,
  small: { fontSize: "0.8rem", opacity: 0.7, margin: 0 },
  over: { fontSize: "0.8rem", color: LOOK.down, margin: 0 },
  // 9:16 の枠に収まらない端末では、この中だけを縦に送る
  report: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: "0.7rem",
    width: "100%",
    maxHeight: "100%",
    overflowY: "auto",
  },
  reportTitle: { fontWeight: 700, margin: 0 },
  chips: { display: "flex", flexWrap: "wrap", justifyContent: "center", gap: "0.4rem" },
  chip: {
    font: "inherit",
    fontSize: "0.85rem",
    padding: "0.5rem 0.8rem",
    borderRadius: "999px",
    border: "1px solid #888",
    background: "transparent",
    color: "#fff",
    cursor: "pointer",
  },
  chipOn: {
    font: "inherit",
    fontSize: "0.85rem",
    padding: "0.5rem 0.8rem",
    borderRadius: "999px",
    border: "1px solid #fff",
    background: "#fff",
    color: "#111",
    cursor: "pointer",
  },
  comment: {
    font: "inherit",
    // 16px 未満だと iOS Safari が入力時に拡大する
    fontSize: "16px",
    width: "100%",
    boxSizing: "border-box",
    padding: "0.6rem",
    borderRadius: "0.6rem",
    border: "1px solid #888",
    background: "#111",
    color: "#fff",
    resize: "none",
    // 枠全体は選択を止めている（HOST_STAGE）。入力欄だけ戻さないと iOS Safari で文字が打てない
    userSelect: "text",
    WebkitUserSelect: "text",
  },
  row: { display: "flex", gap: "0.7rem" },
  link: { color: "#fff", padding: "0.7rem", textDecoration: "underline" },
} satisfies Record<string, React.CSSProperties>;
