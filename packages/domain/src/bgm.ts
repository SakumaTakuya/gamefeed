/**
 * ゲームの間に流す曲の種類（gc#B.17、#409）。
 * 鳴らすのは Host（`apps/web`）。ここは名前だけを持ち、SDK・Host・投稿時の検査が同じ値を使う。
 */

/** 順に、いそげ・わくわく・のんびり・どきどき・こわい・かっこいい・おとぼけ・ふしぎ */
export const BGM_NAMES = [
  "rush",
  "happy",
  "calm",
  "tense",
  "scary",
  "cool",
  "silly",
  "space",
] as const;
export type BgmName = (typeof BGM_NAMES)[number];
