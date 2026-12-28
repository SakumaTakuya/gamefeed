// 音の試し（#389 の 1 本目）。`/endless?sound=1` のときだけ動く。3 本目で消す。
// 見たいのは、手番ごとに iframe が替わっても音が途切れないか。途切れがすぐ分かるように、短い音を等間隔で鳴らす。

export const isSoundTrial = (search: string): boolean =>
  new URLSearchParams(search).get("sound") === "1";

const NOTES = [392, 494, 587, 494];
const EVERY = 0.3;
/** 先に予約しておく長さ（秒）。ゲームの読み込みで画面が少し詰まっても、音は続く */
const AHEAD = 0.6;

/** 呼ぶたびに、少し先までの音を予約する。0.1 秒ごとに呼ぶ */
export function createPulse(): (ctx: AudioContext) => void {
  let next = 0;
  let i = 0;
  return (ctx) => {
    if (next < ctx.currentTime) next = ctx.currentTime + 0.05;
    while (next < ctx.currentTime + AHEAD) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.value = NOTES[i % NOTES.length] ?? 440;
      gain.gain.setValueAtTime(0.0001, next);
      gain.gain.linearRampToValueAtTime(0.12, next + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, next + 0.22);
      osc.connect(gain).connect(ctx.destination);
      osc.start(next);
      osc.stop(next + 0.24);
      next += EVERY;
      i++;
    }
  };
}
