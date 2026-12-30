// 音を鳴らす順番と時刻（hd#A.13、#389）。場面（`SoundScene`）を受け取り、効果音を 1 回だけ鳴らし、BGM を途切れなく予約する。
// 合成そのものは `Synth`（`synth.ts`）。どこで例外が出ても呼ぶ側には出さず、あとは黙る（H9）。
import type { SfxName } from "@gamefeed/domain";
import { type Bgm, type Cue, type HostSoundName, SILENT, type SoundScene } from "./scene.ts";
import { SONG_STEPS, SONGS } from "./songs.ts";
import { isTune, TUNE_STEPS, TUNES } from "./tunes.ts";

export type BgmMode = "play" | "muffle" | "stop";

export interface Synth {
  /** 音の時計（秒）。止まっている間は進まない */
  now(): number;
  /** `pitch` は高さの倍率。Host の音はいつも 1 */
  sound(name: HostSoundName | SfxName, at: number, pitch: number): void;
  /** BGM の 1 刻み。`length` は 1 刻みの長さ（秒） */
  step(bgm: Pick<Bgm, "slot" | "part">, step: number, at: number, length: number): void;
  bgm(mode: BgmMode): void;
  /** 予約ずみの BGM を切る（曲や組み方を替えるとき、止めるとき） */
  cut(): void;
}

export interface SoundPlayer {
  show(scene: SoundScene): void;
  /** ゲームが頼んだ効果音（gc#B.16）。鳴らせなければ捨てる。遅れて鳴ると、ゲームの動きと合わない */
  game(name: SfxName, pitch: number): void;
  /** 少し先までの BGM を予約する。0.05 秒ごとに呼ぶ */
  tick(): void;
}

/** BGM を先に予約しておく長さ（秒）。ゲームの読み込みで画面が詰まっても続く長さにする */
const AHEAD = 0.35;
/** 鳴らせるようになるのを待つ長さ（ms）。「スタート」を押した直後の幕間の音のため。過ぎたら捨てる */
const WAIT_MS = 400;

const playing = (s: SoundScene) => (s.bgm === "pause" ? null : s.bgm);
const bpmOf = ({ slot, part }: Bgm) => (isTune(part) ? TUNES[part].bpm : SONGS[slot].bpm);
const stepsOf = ({ part }: Bgm) => (isTune(part) ? TUNE_STEPS : SONG_STEPS);

export function createSoundPlayer(env: {
  /** まだ押されていない、または作れなかった間は null */
  synth: () => Synth | null;
  /** いま音が出る（切り・隠れている・止められている間は false） */
  running: () => boolean;
  /** 実時間（ms） */
  clock: () => number;
}): SoundPlayer {
  let scene = SILENT;
  let waiting: { cues: Cue[]; since: number } | null = null;
  let speed = 1;
  /** 次に予約する刻みと、その時刻。null は「いまから」 */
  let pos = 0;
  let nextAt: number | null = null;
  /** 最後に流した曲と組み方。放送事故で止めた後、同じなら続きから。替わる・終わるときは、予約ずみの分を切る */
  let last: Bgm | null = null;
  /** 種類の曲に譲った番組の曲と、戻ったときに始める刻み（hd#A.13） */
  let held: { slot: Bgm["slot"]; pos: number } | null = null;
  let mode: BgmMode = "stop";
  /** `mode` を伝えた相手。後から作られたら、伝え直す */
  let told: { synth: Synth; mode: BgmMode } | null = null;
  let broken = false;

  const guard = (run: () => void) => {
    if (broken) return;
    try {
      run();
    } catch {
      broken = true;
    }
  };

  const sound = (cues: readonly Cue[]) => {
    if (cues.length === 0) return;
    const synth = env.synth();
    if (synth && env.running()) {
      const now = synth.now();
      for (const c of cues) synth.sound(c.sound, now + c.at, 1);
      return;
    }
    const since = env.clock();
    // 同じ瞬間の音（場面とひとこと）は一緒に待つ
    waiting =
      waiting && waiting.since === since
        ? { cues: [...waiting.cues, ...cues], since }
        : { cues: [...cues], since };
  };

  const tell = () => {
    const synth = env.synth();
    if (!synth || (told?.synth === synth && told.mode === mode)) return;
    // 作られたばかりなら、止まっているのが初めの状態
    if (told?.synth !== synth && mode === "stop") {
      told = { synth, mode };
      return;
    }
    told = { synth, mode };
    synth.bgm(mode);
  };

  /** 1 刻みの長さ（秒） */
  const lengthOf = (bgm: Bgm) => 60 / bpmOf(bgm) / 4 / speed;

  /** いま聞こえている所の、次の小節の頭。`pos` は先に予約した分だけ進んでいるので、戻して数える */
  const nextBar = (bgm: Bgm) => {
    const synth = env.synth();
    const ahead = synth && nextAt !== null ? (nextAt - synth.now()) / lengthOf(bgm) : 0;
    const heard = pos - Math.max(0, ahead);
    return (Math.max(0, Math.ceil(heard / 16)) * 16) % SONG_STEPS;
  };

  const fill = () => {
    const synth = env.synth();
    const bgm = playing(scene);
    if (!synth || !env.running() || !bgm) return;
    const now = synth.now();
    // 初めて、または遅れて過ぎてしまったら、いまから続ける
    if (nextAt === null || nextAt < now) nextAt = now + 0.02;
    const length = lengthOf(bgm);
    const steps = stepsOf(bgm);
    while (nextAt < now + AHEAD) {
      synth.step(bgm, pos, nextAt, length);
      nextAt += length;
      pos = (pos + 1) % steps;
    }
  };

  return {
    show(next) {
      guard(() => {
        const prev = scene;
        scene = next;
        if (next.key !== prev.key) {
          // 鳴らせるのを待っていた前の場面の音は、もう画面に合わない
          waiting = null;
          sound(next.cues);
        }
        if (next.word && next.word.key !== prev.word?.key) {
          sound([{ sound: next.word.sound, at: 0 }]);
        }
        const bgm = playing(next);
        const same = bgm && last && last.slot === bgm.slot && last.part === bgm.part;
        if (last && !same && next.bgm !== "pause") env.synth()?.cut();
        if (bgm) {
          if (isTune(bgm.part)) {
            if (last?.part === "full") held = { slot: last.slot, pos: nextBar(last) };
          } else if (bgm.part !== "full" || held?.slot !== bgm.slot) {
            held = null;
          }
          if (bgm.speed !== null) speed = bgm.speed;
          if (!same) {
            pos = isTune(bgm.part) ? 0 : (held?.pos ?? 0);
            nextAt = null;
          } else if (!playing(prev)) {
            // 放送事故で止めた後は、その小節の頭から
            pos = Math.floor(pos / 16) * 16;
            nextAt = null;
          }
          if (!isTune(bgm.part)) held = null;
          last = bgm;
        } else if (next.bgm === null) {
          last = null;
          held = null;
        }
        mode = !bgm ? "stop" : bgm.muffled ? "muffle" : "play";
        tell();
      });
    },
    game(name, pitch) {
      guard(() => {
        const synth = env.synth();
        if (synth && env.running()) synth.sound(name, synth.now(), pitch);
      });
    },
    tick() {
      guard(() => {
        if (waiting && env.clock() - waiting.since > WAIT_MS) waiting = null;
        if (waiting && env.synth() && env.running()) {
          const { cues } = waiting;
          waiting = null;
          sound(cues);
        }
        tell();
        fill();
      });
    },
  };
}
