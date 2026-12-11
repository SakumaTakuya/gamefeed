// ラン画面（run#A.4〜A.11、A.14、product#4.4）。エンドレスのスタート画面から成績表まで。
// 進行は domain のラン Host、配線は `controller.ts`。ここは `view` を描き、iframe と操作をつなぐだけ。
// Host の層の見た目はチャンネルの絵（host-design.md）。組み立ては `RunScreen.tsx`、見た目は `channel.css`。
import "./channel.css";
import { type ReactNode, useEffect, useReducer, useRef, useState } from "react";
import { loadChannelFonts } from "../fonts.ts";
import { GameFrame } from "../game-frame.tsx";
import { HOST_STAGE } from "../host-stage.ts";
import { createRun, finishRun, putTurn, type RunPlan } from "./api.ts";
import { Band, Notice } from "./Channel.tsx";
import { type Slot, slotAt } from "./channel.ts";
import { createRunController, type RunController } from "./controller.ts";
import { deviceId } from "./device-id.ts";
import { RunScreen, Stage } from "./RunScreen.tsx";

/**
 * 前のランの最後の画面（成績表など）。「もう一回」で次のランを作って読み込む間、出したままにする（hd#A.8、#243）
 */
type Previous = ReactNode;

const GAMES_ORIGIN: string | undefined = import.meta.env.VITE_GAMES_ORIGIN;

type Loaded =
  | { kind: "loading" }
  | { kind: "ok"; plan: RunPlan }
  | { kind: "no_games" }
  | { kind: "run_not_found" }
  | { kind: "failed"; message: string };

/** このページの間の `device_id`。ストレージが使えない端末でも、ページの中では同じ値にする */
let cachedDevice: string | null = null;
function device(): string {
  cachedDevice ??= deviceId(
    {
      getItem: (k) => window.localStorage.getItem(k),
      setItem: (k, v) => window.localStorage.setItem(k, v),
    },
    (bytes) => crypto.getRandomValues(bytes),
  );
  return cachedDevice;
}

async function loadPlan(fromRun: string | null): Promise<Loaded> {
  if (!GAMES_ORIGIN) {
    return { kind: "failed", message: "配信オリジン（VITE_GAMES_ORIGIN）が設定されていません。" };
  }
  const result = await createRun(device(), fromRun);
  if (result.ok) return { kind: "ok", plan: result.plan };
  if (result.error === "failed") {
    return { kind: "failed", message: `ランを作れませんでした（${result.status}）。` };
  }
  return { kind: result.error };
}

/** `/` と `/r/<run_id>`（run#A.14）。fromRun があれば、その山札で新しいランを作る */
export function RunPage({ fromRun }: { fromRun: string | null }) {
  // 書体は、この画面を出すときに後から読み込む（hd#A.2）。読み込めるまで、読み込めなくても、端末の書体で出る。
  // ほかのページ（試遊・ゲームページ）では読み込まない
  useEffect(loadChannelFonts, []);
  // 「もう一回」は新しい山札（run#A.11）。共有リンクから来ていても、2 回目からは普通のラン
  const [attempt, setAttempt] = useState<{
    n: number;
    fromRun: string | null;
    /** 前のランの画面を出したまま作っておいた、次のラン */
    preloaded?: Loaded | undefined;
    previous?: Previous | undefined;
  }>({ n: 0, fromRun });
  // 次のランを作っている間（前のランの画面を出したまま。hd#A.8）
  const [busy, setBusy] = useState(false);
  const loading = useRef(false);
  const again = (previous?: Previous) => {
    if (loading.current) return;
    if (location.pathname !== "/") history.replaceState(null, "", "/");
    if (!previous) {
      setAttempt((a) => ({ n: a.n + 1, fromRun: null }));
      return;
    }
    // ランの後の「もう一回」: 新しいランを作って読み込む間は今の画面を出したままにし、
    // 表紙が出せるようになったら替える（hd#A.8、#243）
    loading.current = true;
    setBusy(true);
    loadPlan(null)
      .catch((e): Loaded => ({ kind: "failed", message: String(e?.message ?? e) }))
      .then((preloaded) => {
        loading.current = false;
        setBusy(false);
        setAttempt((a) => ({ n: a.n + 1, fromRun: null, preloaded, previous }));
      });
  };
  // ランを作れなかったときのやり直しは、同じ山札の指定のまま
  const retry = () => setAttempt((a) => ({ n: a.n + 1, fromRun: a.fromRun }));
  return (
    <Attempt
      key={attempt.n}
      fromRun={attempt.fromRun}
      preloaded={attempt.preloaded}
      previous={attempt.previous}
      busy={busy}
      onAgain={again}
      onRetry={retry}
    />
  );
}

function Attempt(props: {
  fromRun: string | null;
  preloaded?: Loaded | undefined;
  previous?: Previous | undefined;
  busy: boolean;
  onAgain: (previous?: Previous) => void;
  onRetry: () => void;
}) {
  const { fromRun, preloaded, onAgain, onRetry } = props;
  const [loaded, setLoaded] = useState<Loaded>(preloaded ?? { kind: "loading" });
  // ランの作成は 1 回だけ（StrictMode の effect の再実行で 2 つ作らない）
  const request = useRef<Promise<Loaded> | null>(null);

  useEffect(() => {
    if (preloaded) return;
    let cancelled = false;
    request.current ??= loadPlan(fromRun).catch(
      (e): Loaded => ({ kind: "failed", message: String(e?.message ?? e) }),
    );
    request.current.then((l) => !cancelled && setLoaded(l));
    return () => {
      cancelled = true;
    };
  }, [fromRun, preloaded]);

  if (loaded.kind === "ok" && GAMES_ORIGIN) {
    return (
      <Player
        plan={loaded.plan}
        gamesOrigin={GAMES_ORIGIN}
        previous={props.previous}
        busy={props.busy}
        onAgain={onAgain}
      />
    );
  }
  return (
    <Frame>
      <Stage
        slot={slotAt(new Date().getHours())}
        band={<Band turn={null} lives={null} deviations={[]} />}
      >
        <Notice>
          {loaded.kind === "loading" && <p>読み込んでいます…</p>}
          {loaded.kind === "no_games" && <p>遊べるゲームがまだありません。</p>}
          {loaded.kind === "run_not_found" && (
            <>
              <p>このランは見つかりませんでした。</p>
              <button type="button" className="ch-button" onClick={() => onAgain()}>
                新しいランで遊ぶ
              </button>
            </>
          )}
          {loaded.kind === "failed" && (
            <>
              <p className="ch-warn">{loaded.message}</p>
              <button type="button" className="ch-button" onClick={onRetry}>
                もう一度
              </button>
            </>
          )}
        </Notice>
      </Stage>
    </Frame>
  );
}

function Player(props: {
  plan: RunPlan;
  gamesOrigin: string;
  /** 前のランの最後の画面。このランの制御ができるまで出しておく */
  previous?: Previous | undefined;
  /** 次のランを作っている間。「もう一回」を押せなくする */
  busy: boolean;
  onAgain: (previous?: Previous) => void;
}) {
  const { plan, gamesOrigin, onAgain } = props;
  const els = useRef(new Map<number, HTMLIFrameElement>());
  const [ctl, setCtl] = useState<RunController | null>(null);
  const [broken, setBroken] = useState<string | null>(null);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  // 色の組は、ランを始めたとき（この画面を出したとき）の時刻で決める。途中で境をまたいでも替えない（hd#A.2）
  const [startSlot] = useState<Slot>(() => slotAt(new Date().getHours()));

  useEffect(() => {
    let c: RunController;
    try {
      c = createRunController({
        plan,
        gamesOrigin,
        // 進むほど短くなる幕間と、10 手番ごとの番組替わり（run#A.5 の 4）
        tempo: "channel",
        env: {
          now: () => performance.now(),
          setTimer: (cb, ms) => window.setTimeout(cb, ms),
          clearTimer: (h) => window.clearTimeout(h as number),
          // Guest は不透明オリジン（sandbox）なので、宛先のオリジンは指定できない（protocol#A.1）
          post: (iframe, m) => els.current.get(iframe)?.contentWindow?.postMessage(m, "*"),
          newSessionId: () => crypto.randomUUID(),
          putTurn: (turn, body) => putTurn(device(), plan.runId, turn, body),
          finish: () => finishRun(device(), plan.runId),
        },
        onChange: rerender,
      });
    } catch (e) {
      setBroken(String((e as Error)?.message ?? e));
      return;
    }
    setCtl(c);

    const onMessage = (ev: MessageEvent) => {
      // 不透明オリジンなので origin は見ず、送り元が自分の iframe であることを確かめる（protocol#A.1）
      for (const [iframe, el] of els.current) {
        if (el.contentWindow && ev.source === el.contentWindow) {
          c.receive(iframe, ev.data);
          return;
        }
      }
    };
    const onVisibility = () => c.setHidden(document.hidden);
    window.addEventListener("message", onMessage);
    document.addEventListener("visibilitychange", onVisibility);
    if (document.hidden) c.setHidden(true);
    return () => {
      window.removeEventListener("message", onMessage);
      document.removeEventListener("visibilitychange", onVisibility);
      c.dispose();
    };
  }, [plan, gamesOrigin]);

  const outside = <Band turn={null} lives={null} deviations={[]} />;
  if (broken) {
    return (
      <Frame>
        <Stage slot={startSlot} band={outside}>
          <Notice>
            <p className="ch-warn">{broken}</p>
          </Notice>
        </Stage>
      </Frame>
    );
  }
  if (!ctl) {
    // ランの制御を作るまでの 1 コマ。前のランの画面があれば出したままにする（空の舞台を挟まない）
    return <Frame>{props.previous ?? <Stage slot={startSlot} band={outside} />}</Frame>;
  }

  const view = ctl.view;
  const screen = (busy: boolean, onAgainPressed: () => void) => (
    <RunScreen
      view={view}
      startSlot={startSlot}
      shareUrl={`${location.origin}/r/${plan.runId}`}
      busy={busy}
      onBegin={() => ctl.begin()}
      onAgain={onAgainPressed}
      onRetryFinish={() => ctl.retryFinish()}
      onSkipFinale={() => ctl.skipFinale()}
    >
      {busy
        ? null
        : view.frames.map((f) => (
            <GameFrame
              key={f.iframe}
              ref={(el) => {
                if (el) els.current.set(f.iframe, el);
                else els.current.delete(f.iframe);
              }}
              src={f.src}
              // 先読みは不可視（run#A.4）
              visible={f.visible}
              onLoad={() => ctl.frameLoaded(f.iframe)}
            />
          ))}
    </RunScreen>
  );
  // 次のランに渡すのは、ボタンを「読み込んでいます…」にした同じ画面（iframe は入れない）
  return <Frame>{screen(props.busy, () => onAgain(screen(true, () => {})))}</Frame>;
}

/** 画面いっぱいの黒い地の中央に、帯と舞台を置く */
function Frame({ children }: { children: ReactNode }) {
  return <main style={styles.stage}>{children}</main>;
}

const styles = {
  stage: {
    ...HOST_STAGE,
    position: "fixed",
    inset: 0,
    display: "grid",
    placeItems: "center",
    background: "#000",
  },
} satisfies Record<string, React.CSSProperties>;
