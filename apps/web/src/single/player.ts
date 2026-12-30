// iframe 1 枚で 1 本だけ遊ぶ Host の配線（run#A.12 の試遊ページ、run#A.14 のゲームページ）。
// DOM に触らない。iframe への送信・時計・タイマーは `HostEnv` で受け、iframe の `load` と
// Guest のメッセージは呼び出し側が `frameLoaded` / `receive` で伝える。
import type { BgmName, GameMeta, SessionResult, SessionState, Speed } from "@gamefeed/domain";
import { createHost, type HostEnv, type InputLogEntry } from "@gamefeed/sdk";

/** 最初の load から ready までに待つ時間（ms）。過ぎたら読み込めなかったものとして破棄する */
export const READY_TIMEOUT_MS = 5000;

/**
 * Host の側で iframe を破棄した理由。
 * - `navigated`: 2 回目以降の `load`。iframe 自身の遷移（se#A.3）
 * - `no_ready`: 読み込めたのに `ready` が届かない（配信が 404、SDK より前の例外）
 */
export type Halt = "navigated" | "no_ready";

export interface SinglePlayer {
  readonly state: SessionState;
  /** 最後に届いたメタ宣言。破棄した後も残す */
  readonly meta: GameMeta | null;
  /** ゲームが選んだ曲の種類（gc#B.17）。選んでいなければ null */
  readonly bgm: BgmName | null;
  /** 直近のセッションの結果。終わっていなければ null */
  readonly result: SessionResult | null;
  /** 現在のセッションで受理した入力ログ */
  readonly inputs: readonly InputLogEntry[];
  /** Guest の `error.message`、またはプロトコル違反の理由 */
  readonly problem: string | null;
  readonly halted: Halt | null;
  /** 次の `init` に入れる速度 */
  readonly speed: Speed;
  /** 今の（直近の）セッションを `init` したときの速度。`result` はこの速度で遊んだもの */
  readonly sessionSpeed: Speed;
  /** 今の（直近の）セッションの seed。まだ `init` していなければ null。試遊の結果に添える（sc#A.12） */
  readonly sessionSeed: number | null;
  /** iframe の `load` イベント */
  frameLoaded(): void;
  /** Guest から届いた生のメッセージ。送り元の照合は呼び出し側で済ませる（pr#A.1） */
  receive(raw: unknown): void;
  /** 「タップしてスタート」 */
  start(): void;
  /** 「もう一回」。同じ iframe に `init` し直す（pr#A.6） */
  again(): void;
  /**
   * 速度を変える（run#A.12 の試遊ページ）。結果が出ているとき（ENDED）は、その速度ですぐ `init` し直す。
   * `init` し直せない状態（pr#A.5: スタート待ち、プレイ中）では値だけ覚え、次の `init` から効く
   */
  setSpeed(speed: Speed): void;
}

export function createSinglePlayer(opts: {
  env: HostEnv;
  /** 既定は等速 */
  speed?: Speed;
  onChange: () => void;
}): SinglePlayer {
  const { env, onChange } = opts;
  let speed: Speed = opts.speed ?? 1;
  let sessionSpeed: Speed = speed;
  let sessionSeed: number | null = null;
  const host = createHost(env, onChange);
  let meta: GameMeta | null = null;
  let halted: Halt | null = null;
  let loads = 0;

  function init(): void {
    // seed は Host が引く（pr#A.3）。結果に添えて送れるよう、ここで引いて覚える
    const seed = env.newSeed();
    if (host.init({ speed, seed })) {
      sessionSpeed = speed;
      sessionSeed = seed;
    }
  }

  function halt(reason: Halt): void {
    halted = reason;
    host.destroy();
    onChange();
  }

  return {
    get state() {
      return host.state;
    },
    get meta() {
      return meta;
    },
    get bgm() {
      return host.bgm;
    },
    get result() {
      return host.state.kind === "ENDED" ? host.state.result : null;
    },
    get inputs() {
      return host.inputs;
    },
    get problem() {
      return host.problem;
    },
    get halted() {
      return halted;
    },
    get speed() {
      return speed;
    },
    get sessionSpeed() {
      return sessionSpeed;
    },
    get sessionSeed() {
      return sessionSeed;
    },

    frameLoaded() {
      loads += 1;
      // 2 回目以降の load は iframe 自身の遷移。即座に破棄する（se#A.3）
      if (loads > 1) {
        if (host.state.kind !== "DESTROYED") halt("navigated");
        return;
      }
      // 読み込めたのに ready が届かないなら、待ち続けない
      env.setTimer(() => {
        if (host.state.kind === "LOADING") halt("no_ready");
      }, READY_TIMEOUT_MS);
    },

    receive(raw) {
      host.receive(raw);
      if ("meta" in host.state) meta = host.state.meta;
      // ready が届いたら、すぐ遊べるように準備しておく
      if (host.state.kind === "READY") init();
    },

    start() {
      host.start();
    },

    again() {
      if (host.state.kind === "ENDED") init();
    },

    setSpeed(next) {
      if (next === speed || host.state.kind === "DESTROYED") return;
      speed = next;
      if (host.state.kind === "ENDED") init();
      else onChange();
    },
  };
}
