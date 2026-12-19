// ラン画面（run#A.4〜A.11、A.14、product#4.4）。エンドレスのスタート画面から成績表まで。
// 進行は domain のラン Host、配線は `controller.ts`。ここは `view` を描き、iframe と操作をつなぐだけ。
// Host の層の見た目はチャンネルの絵（host-design.md）。組み立ては `RunScreen.tsx`、見た目は `channel.css`。
import "./channel.css";
import { type ReactNode, useEffect, useReducer, useRef, useState } from "react";
import { loadChannelFonts } from "../fonts.ts";
import { GameFrame } from "../game-frame.tsx";
import { HOST_STAGE } from "../host-stage.ts";
import { createRun, fetchRun, finishRun, putTurn, type RunPlan, type RunReport } from "./api.ts";
import { bestRun } from "./best.ts";
import { Band, Notice } from "./Channel.tsx";
import { type Slot, screenOf, slotAfter, slotAt, swapsBefore } from "./channel.ts";
import { createRunController, type RunController } from "./controller.ts";
import { deviceId } from "./device-id.ts";
import { openRun, ownRuns, type RunRecord } from "./open.ts";
import { OwnReportScreen, RunScreen, Stage } from "./RunScreen.tsx";

/**
 * 前のランの最後の画面（成績表など）。「もう一回」で次のランを作って読み込む間、出したままにする（hd#A.8、#243）
 */
type Previous = ReactNode;

const GAMES_ORIGIN: string | undefined = import.meta.env.VITE_GAMES_ORIGIN;

type Loaded =
  | { kind: "loading" }
  /** `record` は `/r/` の元のランの記録。後から届く（表紙を待たせない） */
  | {
      kind: "ok";
      plan: RunPlan;
      record: Promise<RunRecord | null>;
      /** 端末が覚えていなかった自分のランの成績表。届いたとき表紙のままなら、成績表に替える */
      own: Promise<RunReport | null>;
    }
  /** 自分の閉じたランを開いた。新しいランは作らず、成績表を出す（run#A.14） */
  | { kind: "report"; report: RunReport }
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

/** この端末で閉じたラン。読み込み直しや「戻る」で、新しいランを作らずに成績表を出すために覚える */
const mine = ownRuns({
  getItem: (k) => window.localStorage.getItem(k),
  setItem: (k, v) => window.localStorage.setItem(k, v),
});

/** この端末の、これまでの最高（ホームに出す。hd#A.12） */
const best = bestRun({
  getItem: (k) => window.localStorage.getItem(k),
  setItem: (k, v) => window.localStorage.setItem(k, v),
});

async function loadPlan(fromRun: string | null): Promise<Loaded> {
  if (!GAMES_ORIGIN) {
    return { kind: "failed", message: "配信オリジン（VITE_GAMES_ORIGIN）が設定されていません。" };
  }
  const opened = await openRun(fromRun, {
    fetchRun: (id) => fetchRun(device(), id),
    createRun: (from) => createRun(device(), from),
    isOwn: (id) => mine.has(id),
  });
  if (opened.kind === "report") return opened;
  const result = opened.created;
  if (result.ok) {
    return { kind: "ok", plan: result.plan, record: opened.record, own: opened.own };
  }
  if (result.error === "failed") {
    return { kind: "failed", message: `エンドレスを始められませんでした（${result.status}）。` };
  }
  return { kind: result.error };
}

/** `/endless` と `/r/<run_id>`（run#A.14）。fromRun があれば、その山札で新しいランを作る */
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
    if (location.pathname !== "/endless") history.replaceState(null, "", "/endless");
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
      // `/endless` を開いた最初のランだけ、準備ができたら自動で始める（hd#A.4）。
      // `/r/` は記録を読む時間が要り、「もう一回」の後はスタートの操作を省かない（#243）
      autoStart={attempt.n === 0 && fromRun === null}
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
  autoStart: boolean;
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

  // 覚えていなかった自分のラン: 成績表が届いたとき、まだ始めていなければ成績表に替える（run#A.14）
  const begun = useRef(false);
  const own = loaded.kind === "ok" ? loaded.own : null;
  useEffect(() => {
    if (!own) return;
    let cancelled = false;
    own.then((report) => {
      if (report && !cancelled && !begun.current) setLoaded({ kind: "report", report });
    });
    return () => {
      cancelled = true;
    };
  }, [own]);

  if (loaded.kind === "ok" && GAMES_ORIGIN) {
    return (
      <Player
        plan={loaded.plan}
        autoStart={props.autoStart}
        record={loaded.record}
        onBegun={() => {
          begun.current = true;
        }}
        gamesOrigin={GAMES_ORIGIN}
        previous={props.previous}
        busy={props.busy}
        onAgain={onAgain}
      />
    );
  }
  if (loaded.kind === "report") {
    const { report } = loaded;
    const own = (busy: boolean, onAgainPressed: () => void) => (
      <OwnReportScreen
        report={report}
        titles={mine.titles(report.run_id)}
        // 遊び終えたときと同じ色の組（始めた枠から、番組替わりの回数だけ進める。hd#A.2）
        slot={slotAfter(
          slotAt(new Date().getHours()),
          swapsBefore(Math.max(0, report.reached - 1)),
        )}
        shareUrl={`${location.origin}/r/${report.run_id}`}
        busy={busy}
        onAgain={onAgainPressed}
      />
    );
    return <Frame>{own(props.busy, () => onAgain(own(true, () => {})))}</Frame>;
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
              <p>この記録は見つかりませんでした。</p>
              <button type="button" className="ch-button" onClick={() => onAgain()}>
                エンドレスを遊ぶ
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
  /** 表紙を出して、準備ができたら自動で始める（`/endless` の最初のラン。hd#A.4） */
  autoStart: boolean;
  /** `/r/` の元のランの記録。届いたら表紙の札と成績表に出す */
  record: Promise<RunRecord | null>;
  /** 「はじめる」を押した */
  onBegun?: () => void;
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

  // 元のランの記録は、届いたところで出す。届かなくても表紙は出ている
  const [record, setRecord] = useState<RunRecord | null>(null);
  useEffect(() => {
    let cancelled = false;
    props.record.then((r) => !cancelled && setRecord(r));
    return () => {
      cancelled = true;
    };
  }, [props.record]);

  // 成績表を出したら、URL をこのランのものに替える（履歴は足さない）。読み込み直しても、ゲームページから戻っても、
  // 同じ成績表が出る（run#A.14、#299）。題名はサーバの成績表に無いので、端末が一緒に覚える
  const view0 = ctl?.view;
  const shown =
    view0 !== undefined &&
    view0.report.kind === "ready" &&
    screenOf({
      phase: view0.run.phase,
      ended: view0.run.ended,
      report: true,
      finale: view0.finale,
    }) === "report";
  // 題名は描くたびに新しい値なので、effect の依存にせず ref で渡す（成績表を出した 1 回だけ動かす）
  const titles = useRef(view0?.titles ?? {});
  titles.current = view0?.titles ?? {};
  useEffect(() => {
    if (!shown) return;
    mine.remember(plan.runId, titles.current);
    history.replaceState(null, "", `/r/${plan.runId}`);
  }, [shown, plan.runId]);
  // 成績表を出したランを、これまでの最高と比べて覚える（ホームに出す。hd#A.12）
  const shownReport = shown && view0?.report.kind === "ready" ? view0.report.report : null;
  useEffect(() => {
    if (shownReport) best.offer(shownReport);
  }, [shownReport]);

  // `/endless` の最初のラン: 表紙を出し、最初のゲームの準備ができたら自動で始める（押すのはホームの 1 回。hd#A.4）
  const startable = props.autoStart && ctl !== null && ctl.view.startable;
  const autoBegun = useRef(false);
  // 始めるのは準備ができた 1 回だけ（onBegun は毎回作り直されるので、依存に入れない）
  useEffect(() => {
    if (!startable || !ctl || autoBegun.current) return;
    autoBegun.current = true;
    props.onBegun?.();
    ctl.begin();
  }, [startable, ctl]);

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
      record={record}
      onBegin={() => {
        props.onBegun?.();
        ctl.begin();
      }}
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
