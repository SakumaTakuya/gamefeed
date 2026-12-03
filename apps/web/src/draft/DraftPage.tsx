// 試遊ページ（mc#A.9、product#9 の 3、protocol#A.11、run#A.12）。
// 作者がログインして試遊トークンを取り、配信オリジンのゲームを iframe に入れて遊ぶ。
// 公開後の自分の投稿も開ける（トークンなし。等速で遊び切ると作者の点が置き換わる。#267）。
import { SPEEDS } from "@gamefeed/domain";
import { useEffect, useMemo, useState } from "react";
import { GameFrame } from "../game-frame.tsx";
import { HOST_STAGE } from "../host-stage.ts";
import { deviceId } from "../run/device-id.ts";
import { signInWithGoogle } from "../sign-in.ts";
import type { Halt } from "../single/player.ts";
import { useSinglePlayer } from "../single/use-single-player.ts";
import { type TrialAccess, trialAccess } from "./access.ts";
import {
  type AuthorPlayState,
  authorPlayBody,
  authorScoreText,
  type PlayedSession,
  sendAuthorPlay,
} from "./author-play.ts";
import { diagnose } from "./diagnose.ts";

type Access =
  | { kind: "loading" }
  | { kind: "signed_out" }
  | { kind: "not_found" }
  | { kind: "failed"; message: string }
  | ({ kind: "ok" } & TrialAccess);

const GAMES_ORIGIN: string | undefined = import.meta.env.VITE_GAMES_ORIGIN;

/** 試遊トークンを取り、iframe の URL を作る（se#A.5）。 */
async function loadAccess(postId: string): Promise<Access> {
  if (!GAMES_ORIGIN) {
    return { kind: "failed", message: "配信オリジン（VITE_GAMES_ORIGIN）が設定されていません。" };
  }
  const res = await fetch(`/api/posts/${encodeURIComponent(postId)}/play-token`, {
    headers: { accept: "application/json" },
  });
  if (res.status === 401) return { kind: "signed_out" };
  if (res.status === 404) return { kind: "not_found" };
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string; missing?: string[] };
    const detail = body.missing?.length ? `（${body.missing.join(", ")}）` : "";
    return {
      kind: "failed",
      message: `サーバーの応答が ${res.status} ${body.error ?? ""}${detail} でした。`,
    };
  }
  // 下書きのトークンは内容（game_hash）を名指しする。配信はその内容だけを返す（se#A.5）ので、
  // iframe が読み込む内容と、作者の点の記録に添える game_hash は同じになる。公開後は内容が変わらない
  const access = trialAccess(GAMES_ORIGIN, postId, await res.json().catch(() => null));
  if (!access) return { kind: "failed", message: "サーバーの応答を読めませんでした。" };
  return { kind: "ok", ...access };
}

export function DraftPage({ postId }: { postId: string }) {
  const [access, setAccess] = useState<Access>({ kind: "loading" });

  useEffect(() => {
    let cancelled = false;
    loadAccess(postId)
      .then((a) => !cancelled && setAccess(a))
      .catch((e) => !cancelled && setAccess({ kind: "failed", message: String(e?.message ?? e) }));
    return () => {
      cancelled = true;
    };
  }, [postId]);

  if (access.kind === "ok") {
    return (
      <Player
        postId={postId}
        src={access.src}
        gameHash={access.gameHash}
        published={access.published}
      />
    );
  }
  return (
    <main style={styles.page}>
      <h1 style={styles.h1}>試遊</h1>
      {access.kind === "loading" && <p>読み込んでいます…</p>}
      {access.kind === "signed_out" && <SignIn />}
      {access.kind === "not_found" && (
        <p>
          この下書きは開けません。削除されたか、非公開・制限中か、別のアカウントの投稿です。ログイン中のアカウントを確かめてください。
        </p>
      )}
      {access.kind === "failed" && <p style={styles.error}>{access.message}</p>}
    </main>
  );
}

function SignIn() {
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <p>
        試遊ページを開けるのは作者だけです。投稿に使った Google アカウントでログインしてください。
      </p>
      <button
        type="button"
        style={styles.button}
        onClick={() => signInWithGoogle().catch((e) => setError(String(e?.message ?? e)))}
      >
        Google でログイン
      </button>
      {error && <p style={styles.error}>{error}</p>}
    </>
  );
}

/** Host の側で iframe を止めた理由（作者向けの文面） */
const HALT_TEXT: Record<Halt, string> = {
  navigated: "ゲームが別のページへ移動しようとしたため止めました",
  no_ready:
    "まだ読み込めません。内容を置き換えた直後は、配信に届くまで 1 分ほどかかります。少し待って読み込み直してください。それでも出るなら、試遊トークンの期限切れか、ゲームの読み込み中に例外が出ています",
};

let cachedDevice: string | null = null;
/** この端末の主体（dm#A.1）。保存できない環境では、このページの間だけ同じ値を使う */
function device(): string {
  cachedDevice ??= deviceId(window.localStorage, (bytes) => crypto.getRandomValues(bytes));
  return cachedDevice;
}

function Player({
  postId,
  src,
  gameHash,
  published,
}: {
  postId: string;
  src: string;
  gameHash: string;
  published: boolean;
}) {
  // iframe 1 枚の扱い（ready → init、2 回目の load で破棄、ready 待ちの時間切れ）はゲームページと同じ部品
  const { player, frameRef } = useSinglePlayer();
  const [copied, setCopied] = useState(false);
  const [authorPlay, setAuthorPlay] = useState<AuthorPlayState | null>(null);

  const { state, meta, result } = player;
  // 終わったセッション。結果は遊んだときの速度と seed のもの（次に選んだ速度ではない）
  const played = useMemo<PlayedSession | null>(
    () =>
      result && player.sessionSeed !== null
        ? {
            gameHash,
            speed: player.sessionSpeed,
            seed: player.sessionSeed,
            result,
            inputs: player.inputs,
          }
        : null,
    [result, gameHash, player],
  );

  // 遊んだ結果が出るたびに、速度によらず送る（sc#A.12）。満了と error は送らない
  useEffect(() => {
    const body = played && authorPlayBody(played);
    if (!body) {
      setAuthorPlay(null);
      return;
    }
    let cancelled = false;
    setAuthorPlay({ kind: "sending" });
    sendAuthorPlay((url, init) => fetch(url, init), postId, device(), body).then(
      (reply) => !cancelled && setAuthorPlay(reply),
    );
    return () => {
      cancelled = true;
    };
  }, [played, postId]);
  const authorText =
    played && authorPlay ? authorScoreText(authorPlay, played, { published }) : null;
  const problem = player.halted ? HALT_TEXT[player.halted] : player.problem;
  const dead = state.kind === "DESTROYED";

  const copy = async () => {
    const text = diagnose({
      postId,
      meta,
      // 結果は遊んだときの速度のもの（次に選んだ速度ではない）
      speed: player.sessionSpeed,
      result,
      inputs: player.inputs.length,
      problem,
    });
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("コピーできませんでした。下のテキストを選んでコピーしてください。", text);
    }
  };

  return (
    <main style={styles.stage}>
      <div style={styles.frameBox}>
        {!dead && <GameFrame ref={frameRef} src={src} visible onLoad={player.frameLoaded} />}

        {/* Host の UI は iframe より上のレイヤに置く（se#A.3）。遊んでいる間は何もかぶせない */}
        {state.kind !== "RUNNING" && (
          <div style={styles.overlay}>
            {(state.kind === "LOADING" || state.kind === "READY") && (
              <p>ゲームを読み込んでいます…</p>
            )}

            {state.kind === "INITED" && meta && (
              <button type="button" style={styles.start} onClick={player.start}>
                <span style={styles.verb}>{meta.verb}</span>
                <span style={styles.title}>{meta.title}</span>
                {player.sessionSpeed !== 1 && <span>{player.sessionSpeed} 倍速</span>}
                <span>タップしてスタート</span>
              </button>
            )}

            {result && meta && (
              <>
                <p style={styles.verb}>
                  {result.via === "guest"
                    ? `${result.score} 点`
                    : result.via === "timeout"
                      ? "時間切れ"
                      : "エラー"}
                </p>
                {result.via !== "guest" && (
                  <p>
                    {result.via === "timeout"
                      ? "ゲームから終了の合図が届きませんでした"
                      : (problem ?? "ゲームの中で例外が出ました")}
                  </p>
                )}
                {/* 作者の点（sc#A.12）。等速で 1 点以上の結果が記録になり、公開の条件になる（product#9） */}
                {authorText && (
                  <p style={authorPlay?.kind === "failed" ? styles.error : undefined}>
                    {authorText.main}
                    {authorText.hint && <small style={styles.hint}>{authorText.hint}</small>}
                  </p>
                )}
                {authorPlay?.kind === "stale" ? (
                  <button type="button" style={styles.button} onClick={() => location.reload()}>
                    読み込み直す
                  </button>
                ) : (
                  <button type="button" style={styles.button} onClick={player.again}>
                    もう一回
                  </button>
                )}
                {/* 速度（run#A.12）。選ぶとその速度で init し直し、スタートの幕に戻る */}
                <div style={styles.speeds}>
                  {SPEEDS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      aria-pressed={s === player.sessionSpeed}
                      style={s === player.sessionSpeed ? styles.speedOn : styles.speed}
                      onClick={() => player.setSpeed(s)}
                    >
                      ×{s}
                    </button>
                  ))}
                </div>
              </>
            )}

            {dead && (
              <>
                <p style={styles.error}>{problem ?? "ゲームを止めました"}</p>
                <button type="button" style={styles.button} onClick={() => location.reload()}>
                  読み込み直す
                </button>
              </>
            )}

            {(result || dead) && (
              <button type="button" style={styles.button} onClick={copy}>
                {copied ? "コピーしました" : "診断をコピー"}
              </button>
            )}
          </div>
        )}
      </div>
    </main>
  );
}

const styles = {
  page: {
    maxWidth: "28rem",
    margin: "3rem auto",
    padding: "0 1rem",
    lineHeight: 1.7,
    fontFamily: "system-ui, sans-serif",
  },
  h1: { fontSize: "1.25rem" },
  error: { color: "#ff6b6b" },
  button: {
    font: "inherit",
    padding: "0.7rem 1.4rem",
    borderRadius: "0.6rem",
    border: "1px solid #888",
    background: "#fff",
    color: "#111",
    cursor: "pointer",
  },
  stage: {
    ...HOST_STAGE,
    position: "fixed",
    inset: 0,
    display: "grid",
    placeItems: "center",
    background: "#000",
    fontFamily: "system-ui, sans-serif",
  },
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
    background: "rgba(0, 0, 0, 0.72)",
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
  speeds: { display: "flex", gap: "0.4rem", flexWrap: "wrap", justifyContent: "center" },
  speed: {
    font: "inherit",
    fontSize: "0.85rem",
    padding: "0.45rem 0.6rem",
    borderRadius: "0.6rem",
    border: "1px solid #888",
    background: "transparent",
    color: "#fff",
    cursor: "pointer",
  },
  speedOn: {
    font: "inherit",
    fontSize: "0.85rem",
    padding: "0.45rem 0.6rem",
    borderRadius: "0.6rem",
    border: "1px solid #ffd400",
    background: "#ffd400",
    color: "#111",
    cursor: "pointer",
  },
  verb: { fontSize: "2.5rem", fontWeight: 700, margin: 0 },
  hint: { display: "block", fontSize: "0.85rem", opacity: 0.8, marginTop: "0.3rem" },
  title: { fontSize: "1rem", opacity: 0.8 },
} satisfies Record<string, React.CSSProperties>;
