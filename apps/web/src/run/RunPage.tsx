// ラン画面（run#A.4〜A.11、A.14、product#4.4）。エンドレスのスタート画面から成績表まで。
// 進行は domain のラン Host、配線は `controller.ts`。ここは `view` を描き、iframe と操作をつなぐだけ。
// Host の層の見た目はドリルの絵（host-design.md）。部品は `Drill.tsx`、見た目は `drill.css`。
import "./drill.css";
import { type ReactNode, useEffect, useReducer, useRef, useState } from "react";
import { loadFonts } from "../fonts.ts";
import { GameFrame } from "../game-frame.tsx";
import { HOST_STAGE } from "../host-stage.ts";
import { createRun, finishRun, putTurn, type RunPlan } from "./api.ts";
import { createRunController, type RunController, type RunView } from "./controller.ts";
import { Binding, Cover, EndStamp, Grading, Notice, QuestionPage, ReportPage } from "./Drill.tsx";
import { deviceId } from "./device-id.ts";
import { lostLife, reportView } from "./display.ts";
import { type Paper, paperOf } from "./drill.ts";
import { Pages, type PreviousPaper } from "./Pages.tsx";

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
  useEffect(loadFonts, []);
  // 「もう一回」は新しい山札（run#A.11）。共有リンクから来ていても、2 回目からは普通のラン
  const [attempt, setAttempt] = useState<{
    n: number;
    fromRun: string | null;
    /** 前のランの紙を出したまま作っておいた、次のラン */
    preloaded?: Loaded | undefined;
    previous?: PreviousPaper | undefined;
  }>({ n: 0, fromRun });
  // 次のランを作っている間（前のランの紙を出したまま。hd#A.7）
  const [busy, setBusy] = useState(false);
  const loading = useRef(false);
  const again = (previous?: PreviousPaper) => {
    if (loading.current) return;
    if (location.pathname !== "/") history.replaceState(null, "", "/");
    if (!previous) {
      setAttempt((a) => ({ n: a.n + 1, fromRun: null }));
      return;
    }
    // ランの途中からの「もう一回」: 新しいランを作って読み込む間は今の紙を出したままにし、
    // 表紙が出せるようになったら替える。成績表からならめくる（hd#A.7、#243）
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
  previous?: PreviousPaper | undefined;
  busy: boolean;
  onAgain: (previous?: PreviousPaper) => void;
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
    <Stage binding={<Binding turn={null} lap={0} lives={null} />}>
      <Notice>
        {loaded.kind === "loading" && <p className="dr-onpaper">読み込んでいます…</p>}
        {loaded.kind === "no_games" && <p className="dr-onpaper">遊べるゲームがまだありません。</p>}
        {loaded.kind === "run_not_found" && (
          <>
            <p className="dr-onpaper">このランは見つかりませんでした。</p>
            <button type="button" className="dr-button" onClick={() => onAgain()}>
              新しいランで遊ぶ
            </button>
          </>
        )}
        {loaded.kind === "failed" && (
          <>
            <p className="dr-onpaper dr-warn">{loaded.message}</p>
            <button type="button" className="dr-button" onClick={onRetry}>
              もう一度
            </button>
          </>
        )}
      </Notice>
    </Stage>
  );
}

function Player(props: {
  plan: RunPlan;
  gamesOrigin: string;
  /** 前のランの最後の紙。このランの表紙が出るまで出しておき、成績表ならめくる */
  previous?: PreviousPaper | undefined;
  /** 次のランを作っている間。「もう一回」を押せなくする */
  busy: boolean;
  onAgain: (previous?: PreviousPaper) => void;
}) {
  const { plan, gamesOrigin, onAgain } = props;
  // 今出している Host の層。「もう一回」で、次のランに前の紙として渡す
  const layer = useRef<{ paper: Paper; node: ReactNode } | null>(null);
  const els = useRef(new Map<number, HTMLIFrameElement>());
  const [ctl, setCtl] = useState<RunController | null>(null);
  const [broken, setBroken] = useState<string | null>(null);
  const [, rerender] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    let c: RunController;
    try {
      c = createRunController({
        plan,
        gamesOrigin,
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

  const outside = <Binding turn={null} lap={0} lives={null} />;
  if (broken) {
    return (
      <Stage binding={outside}>
        <Notice>
          <p className="dr-onpaper dr-warn">{broken}</p>
        </Notice>
      </Stage>
    );
  }
  if (!ctl) {
    // ランの制御を作るまでの 1 コマ。前のランの紙があれば出したままにする（空の紙を挟まない）
    return (
      <Stage binding={outside}>
        {props.previous ? (
          <div className="dr-sheet" aria-hidden="true" inert>
            {props.previous.node}
          </div>
        ) : null}
      </Stage>
    );
  }

  const view = ctl.view;
  const { run } = view;
  const paper = paperOf({
    phase: run.phase,
    ended: run.ended,
    report: view.report.kind === "ready",
  });
  const playing = run.phase !== "idle" && run.phase !== "closing" && run.phase !== "finished";
  // 綴じ目に出す手番と周回。採点の間は終わった手番、幕間は次の手番（hd#A.3）
  const turn = run.outcomes.length + (run.phase === "flash" ? 0 : 1);
  const lap = run.phase === "interlude" ? (view.next?.lap ?? 0) : (run.current?.turn.lap ?? 0);

  const layerProps = { paper, ctl, view, runId: plan.runId };
  const content = (
    <Layer
      {...layerProps}
      busy={props.busy}
      onAgain={() => {
        const now = layer.current;
        onAgain(now ? { paper: now.paper, node: now.node } : undefined);
      }}
    />
  );
  // 次のランに渡す紙は、ボタンを「読み込んでいます…」にした同じ層（めくられる間も同じ見た目）
  layer.current = { paper, node: <Layer {...layerProps} busy onAgain={() => {}} /> };

  return (
    <Stage
      binding={
        playing ? (
          <Binding
            turn={turn}
            lap={lap}
            lives={run.lives}
            lost={lostLife(run.phase, run.outcomes)}
          />
        ) : (
          outside
        )
      }
    >
      {view.frames.map((f) => (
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
      <Pages
        paper={paper}
        initial={props.previous}
        // めくられる紙には、今見えているゲームの画面も入る（hd#A.7）
        frames={() =>
          view.frames.flatMap((f) => {
            const el = f.visible ? els.current.get(f.iframe) : undefined;
            return el ? [el] : [];
          })
        }
      >
        {content}
      </Pages>
    </Stage>
  );
}

/**
 * Host の層（表紙・問題のページ・採点・おわり・成績表）。iframe より上に置く（se#A.3、run#A.5、hd#A.9）。
 * どの紙を描くかは `paper`（`paperOf`）で決める。めくりの判定と同じ値を使う
 */
function Layer(props: {
  paper: Paper;
  ctl: RunController;
  view: RunView;
  runId: string;
  /** 次のランを作っている間 */
  busy: boolean;
  onAgain: () => void;
}) {
  const { paper, ctl, view, runId, onAgain, busy } = props;
  const againButton = (
    <button type="button" className="dr-button" onClick={onAgain} disabled={busy}>
      {busy ? "読み込んでいます…" : "もう一回"}
    </button>
  );
  const { run } = view;

  if (paper === "game") return null;

  if (paper === "cover") {
    return (
      <Cover
        onStart={view.startable ? () => ctl.begin() : null}
        waiting={run.loadSkips > 0 ? "読み込みに時間がかかっています…" : "読み込んでいます…"}
      />
    );
  }

  if (paper === "question") {
    if (run.phase === "resuming") {
      return (
        <QuestionPage
          turn={run.outcomes.length + 1}
          meta={view.current}
          lap={run.current?.turn.lap ?? 0}
          resuming
        />
      );
    }
    return (
      <QuestionPage
        turn={run.outcomes.length + 1}
        meta={view.next?.meta ?? null}
        lap={view.next?.lap ?? 0}
      />
    );
  }

  if (paper === "grading") return <Grading flash={view.flash} lives={run.lives} />;

  // ここからはランが終わった後（closing / finished）
  if (paper === "notice") {
    // 読み込みの skip が 3 本。成績表は出さない（run#A.6）
    return (
      <Notice>
        <p className="dr-verb">通信エラー</p>
        <p className="dr-onpaper">
          ゲームを読み込めませんでした。通信の状態を確かめて、もう一度試してください。
        </p>
        {againButton}
      </Notice>
    );
  }

  if (paper === "report") return <Report view={view} runId={runId} again={againButton} />;

  return (
    <EndStamp word={run.ended === "abandoned" ? "中断" : "おわり"}>
      {view.report.kind === "failed" ? (
        <>
          <p className="dr-onpaper">成績表を受け取れませんでした。</p>
          <button type="button" className="dr-button" onClick={() => ctl.retryFinish()}>
            もう一度受け取る
          </button>
          {againButton}
        </>
      ) : (
        <p className="dr-onpaper dr-small">
          {run.phase === "closing" ? "記録を送っています…" : "成績表を読み込んでいます…"}
        </p>
      )}
    </EndStamp>
  );
}

function Report(props: { view: RunView; runId: string; again: ReactNode }) {
  const { view, runId, again } = props;
  const [copied, setCopied] = useState(false);
  if (view.report.kind !== "ready") return null;
  const r = reportView(view.report.report, { unsettled: view.unsettled, titles: view.titles });
  const link = `${location.origin}/r/${runId}`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("コピーできませんでした。下のリンクを選んでコピーしてください。", link);
    }
  };

  return (
    <ReportPage report={r}>
      {again}
      <button type="button" className="dr-button" onClick={copy}>
        {copied ? "コピーしました" : "同じ山札のリンクをコピー"}
      </button>
    </ReportPage>
  );
}

/** 画面の枠。上に綴じ目（Host のヘッダー）、その下に縦長 9:16 のゲームの領域（gc#A.2、hd#A.3） */
export function Stage({ binding, children }: { binding: ReactNode; children: ReactNode }) {
  return (
    <main style={styles.stage}>
      <div className="dr-col">
        {binding}
        <div className="dr-box">{children}</div>
      </div>
    </main>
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
  },
} satisfies Record<string, React.CSSProperties>;
