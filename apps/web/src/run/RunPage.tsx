// ラン画面（run#A.4〜A.11、A.14、product#4.4）。エンドレスと特番（デイリー）の、表紙から成績表まで。
// 進行は domain のラン Host、配線は `controller.ts`。ここは `view` を描き、iframe と操作をつなぐだけ。
// Host の層の見た目はチャンネルの絵（host-design.md）。組み立ては `RunScreen.tsx`、見た目は `channel.css`。
import "./channel.css";
import { type ThemeLink, themeLink } from "@gamefeed/domain";
import {
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { loadChannelFonts } from "../fonts.ts";
import { GameFrame } from "../game-frame.tsx";
import { HOST_STAGE } from "../host-stage.ts";
import { SoundContext } from "../sound/SoundButton.tsx";
import { coverScene, reportScene, SILENT, soundScene } from "../sound/scene.ts";
import {
  createDailyRun,
  createRun,
  fetchRun,
  fetchToday,
  finishRun,
  putTurn,
  type RunPlan,
  type RunReport,
  type Today,
} from "./api.ts";
import { bestRun } from "./best.ts";
import { Band, Notice } from "./Channel.tsx";
import { type Slot, screenOf, slotAfter, slotAt, swapsBefore } from "./channel.ts";
import { createRunController, type RunController } from "./controller.ts";
import { dailyCover, dailyRecords, todayCard } from "./daily.ts";
import { deviceId } from "./device-id.ts";
import { openRun, ownRuns, type RunRecord } from "./open.ts";
import { OwnReportScreen, RunScreen, Stage } from "./RunScreen.tsx";

/**
 * 前のランの最後の画面（成績表など）。「もう一回」で次のランを作って読み込む間、出したままにする（hd#A.8、#243）
 */
type Previous = ReactNode;

/** どのランを作るか。エンドレス（`/endless`、`/r/<run_id>`）か、特番（`/t/<theme>/<date>`。run#A.14） */
export type RunSource =
  | { kind: "endless"; fromRun: string | null }
  | { kind: "daily"; link: ThemeLink };
const ENDLESS: RunSource = { kind: "endless", fromRun: null };

/** 「もう一回」で作るラン。特番なら同じお題（練習。run#A.11）、エンドレスなら新しい山札 */
const againOf = (run: Pick<RunPlan | RunReport, "daily">): RunSource =>
  run.daily
    ? { kind: "daily", link: { theme: run.daily.theme.slug, date: run.daily.date } }
    : ENDLESS;
const pathOf = (s: RunSource): string => (s.kind === "daily" ? themeLink(s.link) : "/endless");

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
      /** 特番のランだけ。リンクの日付と、今日のお題（読めなければ null） */
      special: { linkDate: string; today: Today | null } | null;
    }
  /** 自分の閉じたランを開いた。新しいランは作らず、成績表を出す（run#A.14） */
  | { kind: "report"; report: RunReport; today: Today | null }
  | { kind: "no_games" }
  | { kind: "run_not_found" }
  | { kind: "theme_not_found" }
  | { kind: "theme_closed" }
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

/** この端末で遊んだ、今日の特番（hd#A.12、#385） */
const special = dailyRecords({
  getItem: (k) => window.localStorage.getItem(k),
  setItem: (k, v) => window.localStorage.setItem(k, v),
});
/** 今日の特番を、この端末がまだ遊んでいなければカードに出す（hd#A.8） */
const cardOf = (today: Today | null) =>
  todayCard(today, today?.theme ? special.find({ theme: today.theme, date: today.date }) : null);

/** この端末の、これまでの最高（ホームに出す。hd#A.12） */
const best = bestRun({
  getItem: (k) => window.localStorage.getItem(k),
  setItem: (k, v) => window.localStorage.setItem(k, v),
});

async function loadPlan(source: RunSource): Promise<Loaded> {
  if (!GAMES_ORIGIN) {
    return { kind: "failed", message: "配信オリジン（VITE_GAMES_ORIGIN）が設定されていません。" };
  }
  if (source.kind === "daily") {
    // 表紙の札（今日の特番か）を決めるのに今日のお題が要るので、並べて待つ（待つのは `fetchToday` の上限まで）
    const [created, today] = await Promise.all([
      createDailyRun(device(), source.link.theme),
      fetchToday(),
    ]);
    if (created.ok) {
      const none = Promise.resolve(null);
      return {
        kind: "ok",
        plan: created.plan,
        record: none,
        own: none,
        special: { linkDate: source.link.date, today },
      };
    }
    return created.error === "failed"
      ? { kind: "failed", message: `特番を始められませんでした（${created.status}）。` }
      : { kind: created.error };
  }
  const opened = await openRun(source.fromRun, {
    fetchRun: (id) => fetchRun(device(), id),
    createRun: (from) => createRun(device(), from),
    isOwn: (id) => mine.has(id) || special.has(id),
  });
  if (opened.kind === "report") {
    const { report } = opened;
    // 記録が別のランに移っていれば、端末の記憶も直す（run#A.3 の `recorded`）
    special.settle(report, titlesOf(report.run_id));
    return { kind: "report", report, today: await fetchToday() };
  }
  if (opened.kind === "moved") {
    // ほかの人のデイリーのラン。特番の表紙を開き直す（戻るでここに戻らないように、履歴は置き換える）
    location.replace(themeLink(opened.link));
    return { kind: "loading" };
  }
  const result = opened.created;
  if (result.ok) {
    const { record, own } = opened;
    return { kind: "ok", plan: result.plan, record, own, special: null };
  }
  if (result.error === "failed") {
    return { kind: "failed", message: `エンドレスを始められませんでした（${result.status}）。` };
  }
  return { kind: result.error };
}

/** 遊んだときに端末が覚えた題名（直近 10 本と、今日の特番） */
const titlesOf = (runId: string) => ({ ...special.titles(runId), ...mine.titles(runId) });

/** `/endless`・`/r/<run_id>`・`/t/<theme>/<date>`（run#A.14） */
export function RunPage(props: {
  source: RunSource;
  /** ホームの「はじめる」から来た。最初のランだけ、準備ができたら自動で始める（hd#A.4） */
  autoStart?: boolean;
}) {
  const { source, autoStart = false } = props;
  // 書体は、この画面を出すときに後から読み込む（hd#A.2）。読み込めるまで、読み込めなくても、端末の書体で出る。
  // ほかのページ（試遊・ゲームページ）では読み込まない
  useEffect(loadChannelFonts, []);
  // 「もう一回」は新しい山札（run#A.11）。共有リンクから来ていても、2 回目からは普通のラン
  const [attempt, setAttempt] = useState<{
    n: number;
    source: RunSource;
    /** 前のランの画面を出したまま作っておいた、次のラン */
    preloaded?: Loaded | undefined;
    previous?: Previous | undefined;
  }>({ n: 0, source });
  // 次のランを作っている間（前のランの画面を出したまま。hd#A.8）
  const [busy, setBusy] = useState(false);
  const loading = useRef(false);
  const again = (next: RunSource, previous?: Previous) => {
    if (loading.current) return;
    const path = pathOf(next);
    if (location.pathname !== path) history.replaceState(null, "", path);
    if (!previous) {
      setAttempt((a) => ({ n: a.n + 1, source: next }));
      return;
    }
    // ランの後の「もう一回」: 新しいランを作って読み込む間は今の画面を出したままにし、
    // 表紙が出せるようになったら替える（hd#A.8、#243）
    loading.current = true;
    setBusy(true);
    loadPlan(next)
      .catch((e): Loaded => ({ kind: "failed", message: String(e?.message ?? e) }))
      .then((preloaded) => {
        loading.current = false;
        setBusy(false);
        setAttempt((a) => ({ n: a.n + 1, source: next, preloaded, previous }));
      });
  };
  // ランを作れなかったときのやり直しは、同じ指定のまま
  const retry = () => setAttempt((a) => ({ n: a.n + 1, source: a.source }));
  return (
    <Attempt
      key={attempt.n}
      // ホームの「はじめる」から来た最初のランだけ、準備ができたら自動で始める（hd#A.4）。
      // 直接開いた `/endless` と `/r/`、「もう一回」の後、特番は、スタートの操作を省かない（#243、#385、#389）
      autoStart={autoStart && attempt.n === 0}
      source={attempt.source}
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
  source: RunSource;
  preloaded?: Loaded | undefined;
  previous?: Previous | undefined;
  busy: boolean;
  onAgain: (next: RunSource, previous?: Previous) => void;
  onRetry: () => void;
}) {
  const { source, preloaded, onAgain, onRetry } = props;
  const [loaded, setLoaded] = useState<Loaded>(preloaded ?? { kind: "loading" });
  // ランの作成は 1 回だけ（StrictMode の effect の再実行で 2 つ作らない）
  const request = useRef<Promise<Loaded> | null>(null);

  useEffect(() => {
    if (preloaded) return;
    let cancelled = false;
    request.current ??= loadPlan(source).catch(
      (e): Loaded => ({ kind: "failed", message: String(e?.message ?? e) }),
    );
    request.current.then((l) => !cancelled && setLoaded(l));
    return () => {
      cancelled = true;
    };
  }, [source, preloaded]);

  // 覚えていなかった自分のラン: 成績表が届いたとき、まだ始めていなければ成績表に替える（run#A.14）
  const begun = useRef(false);
  const own = loaded.kind === "ok" ? loaded.own : null;
  useEffect(() => {
    if (!own) return;
    let cancelled = false;
    own.then(async (report) => {
      if (!report) return;
      const today = await fetchToday();
      if (!cancelled && !begun.current) setLoaded({ kind: "report", report, today });
    });
    return () => {
      cancelled = true;
    };
  }, [own]);

  // 遊び終えた自分のランの、色の組（始めた枠から、番組替わりの回数だけ進める。hd#A.2）
  const reached = loaded.kind === "report" ? loaded.report.reached : 0;
  const slot = slotAfter(slotAt(new Date().getHours()), swapsBefore(Math.max(0, reached - 1)));

  // 場面ごとの音（hd#A.13）。ランを作っている間は表紙と同じ場面。ランがあれば `Player` が受け持つ。
  // 前のランの片付けが、次のランの表紙の音を消さないように、描く前（layout effect）にそろえる
  const sound = useContext(SoundContext);
  // 時刻で色の組が変わっても、出ている画面の曲は替えない（`slot` を依存に入れない）
  useLayoutEffect(() => {
    if (loaded.kind === "ok") return;
    if (loaded.kind === "loading") sound?.show(coverScene(slot));
    else sound?.show(loaded.kind === "report" ? reportScene(slot) : SILENT);
  }, [sound, loaded.kind]);
  useLayoutEffect(() => () => sound?.show(SILENT), [sound]);

  if (loaded.kind === "ok" && GAMES_ORIGIN) {
    return (
      <Player
        plan={loaded.plan}
        autoStart={props.autoStart}
        record={loaded.record}
        special={loaded.special}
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
    const { report, today } = loaded;
    const { daily } = report;
    const own = (busy: boolean, onAgainPressed: () => void) => (
      <OwnReportScreen
        report={report}
        titles={titlesOf(report.run_id)}
        slot={slot}
        shareUrl={shareUrlOf(report.run_id, report)}
        daily={daily ? { today, record: special.find(daily), games: null } : null}
        todayCard={cardOf(today)}
        busy={busy}
        onAgain={onAgainPressed}
      />
    );
    const next = againOf(report);
    return (
      <Frame>
        {own(props.busy, () =>
          onAgain(
            next,
            own(true, () => {}),
          ),
        )}
      </Frame>
    );
  }
  return (
    <Frame>
      <Stage
        slot={slotAt(new Date().getHours())}
        band={<OutsideBand daily={source.kind === "daily"} />}
      >
        <Notice>
          {loaded.kind === "loading" && <p>読み込んでいます…</p>}
          {loaded.kind === "no_games" && <p>遊べるゲームがまだありません。</p>}
          {(loaded.kind === "run_not_found" ||
            loaded.kind === "theme_not_found" ||
            loaded.kind === "theme_closed") && (
            <>
              <p>{MISSING[loaded.kind]}</p>
              <button type="button" className="ch-button" onClick={() => onAgain(ENDLESS)}>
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

const MISSING = {
  run_not_found: "この記録は見つかりませんでした。",
  theme_not_found: "この特番は見つかりませんでした。",
  theme_closed: "この特番は放送を終わりました。",
} as const;

/** ランの外の帯。右にランの種類（hd#A.3） */
function OutsideBand({ daily }: { daily: boolean }) {
  return <Band turn={null} lives={null} deviations={[]} {...(daily ? { label: "特番" } : {})} />;
}

/** 共有するリンク（run#A.11）。特番は `/t/<theme>/<date>`、エンドレスは `/r/<run_id>` */
const shareUrlOf = (runId: string, run: Pick<RunPlan | RunReport, "daily">): string => {
  const next = againOf(run);
  return `${location.origin}${next.kind === "daily" ? pathOf(next) : `/r/${runId}`}`;
};

/** 今日のお題（カード「今日の特番」に出す）。`active` になったら 1 回だけ読む。読めるまで・読めなければ null */
function useToday(active: boolean): Today | null {
  const [today, setToday] = useState<Today | null>(null);
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    void fetchToday().then((t) => !cancelled && setToday(t));
    return () => {
      cancelled = true;
    };
  }, [active]);
  return today;
}

function Player(props: {
  plan: RunPlan;
  /** 表紙を出して、準備ができたら自動で始める（ホームから来た最初のラン。hd#A.4） */
  autoStart: boolean;
  /** `/r/` の元のランの記録。届いたら表紙の札と成績表に出す */
  record: Promise<RunRecord | null>;
  /** 特番のランだけ。リンクの日付と、今日のお題 */
  special: { linkDate: string; today: Today | null } | null;
  /** 「はじめる」を押した */
  onBegun?: () => void;
  gamesOrigin: string;
  /** 前のランの最後の画面。このランの制御ができるまで出しておく */
  previous?: Previous | undefined;
  /** 次のランを作っている間。「もう一回」を押せなくする */
  busy: boolean;
  onAgain: (next: RunSource, previous?: Previous) => void;
}) {
  const { plan, gamesOrigin, onAgain } = props;
  const els = useRef(new Map<number, HTMLIFrameElement>());
  const [ctl, setCtl] = useState<RunController | null>(null);
  const [broken, setBroken] = useState<string | null>(null);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  // 色の組は、ランを始めたとき（この画面を出したとき）の時刻で決める。途中で境をまたいでも替えない（hd#A.2）
  const [startSlot] = useState<Slot>(() => slotAt(new Date().getHours()));

  const sound = useContext(SoundContext);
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
          sfx: (name, pitch) => sound?.game(name, pitch),
          putTurn: async (turn, body) => {
            const reply = await putTurn(device(), plan.runId, turn, body);
            // 1 手番でも記録に入れば初回を使っている（run#A.2）。成績表まで行かなくても覚える（hd#A.12）
            if (reply.kind === "settled" && plan.daily) special.began(plan.runId, plan.daily);
            return reply;
          },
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
  }, [plan, gamesOrigin, sound]);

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
  // 特番の記録か練習かは、`finish` の値で決まる。届いたら覚える（通信エラーで終わったランは、覚えた分を消す）
  const arrived = view0?.report.kind === "ready" ? view0.report.report : null;
  useEffect(() => {
    if (arrived) special.settle(arrived, titles.current);
  }, [arrived]);
  // 成績表を出したランを、これまでの最高と比べて覚える（ホームに出す。hd#A.12）。エンドレスだけ
  const shownReport = shown && view0?.report.kind === "ready" ? view0.report.report : null;
  useEffect(() => {
    if (shownReport?.mode === "endless") best.offer(shownReport);
  }, [shownReport]);

  // ホームから来た最初のラン: 表紙を出し、最初のゲームの準備ができたら自動で始める（押すのはホームの 1 回。hd#A.4）
  const startable = props.autoStart && ctl !== null && ctl.view.startable;
  const autoBegun = useRef(false);
  // 始めるのは準備ができた 1 回だけ（onBegun は毎回作り直されるので、依存に入れない）
  useEffect(() => {
    if (!startable || !ctl || autoBegun.current) return;
    autoBegun.current = true;
    props.onBegun?.();
    ctl.begin();
  }, [startable, ctl]);

  // 場面ごとの音（hd#A.13）。描くたびに場面を渡すだけ。同じ場面なら、鳴らし直さない
  const [settled, setSettled] = useState(false);
  useLayoutEffect(() => {
    if (view0) sound?.show(soundScene(view0, startSlot, settled));
  });

  // 特番の表紙と成績表に出す値。端末の記憶は、ランを始める前のもの（練習の成績表に出す「今日の記録」）
  const daily = useMemo(() => {
    if (!plan.daily || !props.special) return null;
    const { linkDate, today } = props.special;
    const games = plan.deck.length;
    const kept = special.find(plan.daily);
    const cover = dailyCover({ daily: plan.daily, games, linkDate, today, record: kept });
    return { today, record: kept, games, cover };
  }, [plan, props.special]);
  // カード「今日の特番」。成績表を出す前（ランが終わったとき）に読み、出た後で下が動かないようにする
  const later = useToday(
    plan.daily === undefined && view0 !== undefined && view0.run.ended !== null,
  );
  const today = daily ? daily.today : later;

  const outside = <OutsideBand daily={plan.daily !== undefined} />;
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
      shareUrl={shareUrlOf(plan.runId, plan)}
      daily={daily}
      todayCard={shown ? cardOf(today) : null}
      busy={busy}
      record={record}
      onBegin={() => {
        props.onBegun?.();
        ctl.begin();
      }}
      onAgain={onAgainPressed}
      onRetryFinish={() => ctl.retryFinish()}
      onSkipFinale={() => ctl.skipFinale()}
      onFinaleSettled={() => setSettled(true)}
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
  const next = againOf(plan);
  return (
    <Frame>
      {screen(props.busy, () =>
        onAgain(
          next,
          screen(true, () => {}),
        ),
      )}
    </Frame>
  );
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
