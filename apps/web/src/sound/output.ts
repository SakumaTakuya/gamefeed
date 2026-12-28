// 音の出口（hd#A.13、#389）。Host の `AudioContext` を 1 つだけ持ち、有効にする・止める・続けるを受け持つ。
// ブラウザは、その文書を押す前の音を止める。だから、押したときに初めて作る（`unlock`）。
// どれが失敗しても例外を出さず、待たせない。音が出なくても進行は変わらない（H9）。

/** 端末の `AudioContext` のうち、ここで使う分。iOS は電話などで `state` を "interrupted" にする */
export interface AudioDevice {
  readonly state: string;
  resume(): Promise<void>;
  suspend(): Promise<void>;
}

export interface SoundOutput<D extends AudioDevice> {
  /** 遊ぶ側が Host の画面を押したときに呼ぶ。止められていれば有効にし直す。切りの間は何もしない */
  unlock(): void;
  /** 画面が隠れたら止め、戻ったら続ける（H10） */
  setHidden(hidden: boolean): void;
  /** 音の入り切り（H10）。入れるのは、ボタンを押したときに呼ぶ */
  setOn(on: boolean): void;
  /** 鳴らす先。まだ押されていない、または作れなかった間は null */
  readonly device: D | null;
  /** "none" は、まだ作っていないか、作れなかった */
  readonly state: string;
}

export function createSoundOutput<D extends AudioDevice>(
  create: () => D,
  init: { on: boolean } = { on: true },
): SoundOutput<D> {
  let on = init.on;
  let device: D | null = null;
  let broken = false;
  let hidden = false;

  // iOS の `resume` は、許されないと終わらないことがある。結果は待たず、`state` で見る
  const quietly = (run: () => Promise<void>) => {
    try {
      run().catch(() => {});
    } catch {
      // 音は飾りなので、鳴らせなければ無音で進む
    }
  };

  const unlock = () => {
    if (!on) return;
    if (!device && !broken) {
      try {
        device = create();
      } catch {
        broken = true;
      }
    }
    const d = device;
    if (d && !hidden && d.state !== "running") quietly(() => d.resume());
  };
  /** 作ってあるものを、入り切りと隠れているかに合わせる */
  const follow = () => {
    const d = device;
    if (d) quietly(() => (on && !hidden ? d.resume() : d.suspend()));
  };

  return {
    unlock,
    setHidden(next) {
      hidden = next;
      follow();
    },
    setOn(next) {
      on = next;
      if (on) unlock();
      else follow();
    },
    get device() {
      return device;
    },
    get state() {
      return device?.state ?? "none";
    },
  };
}
