// 音の材料（hd#A.13）。1 つの音は、層（波かノイズ）の重ね合わせ。鳴らすのは `synth.ts`

export interface Layer {
  /** 鳴り始めるまで（秒） */
  at?: number;
  /** 波の形。`noise` があれば使わない */
  wave?: OscillatorType;
  /** ノイズに掛けるフィルタ */
  noise?: BiquadFilterType;
  freq: number;
  /** 終わりの高さ */
  to?: number;
  /** 前の音の高さ。ここから `freq` へ、すべって入る */
  from?: number;
  /** 長さ（秒） */
  dur: number;
  vol: number;
  attack?: number;
  /** 消えていかず、同じ大きさのまま切れる */
  hold?: boolean;
  /** 高い音を削る境と、その終わりの値 */
  cut?: number;
  cutTo?: number;
  q?: number;
  detune?: number;
  /** 高さのうねりの幅（セント） */
  vibrato?: number;
  /** やまびこを足す（BGM だけ） */
  echo?: boolean;
}

/** MIDI の番号を周波数に */
export const hz = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);
