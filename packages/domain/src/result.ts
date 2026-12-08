// 結果まわりの定数と、表示用の値（sc#A.2、A.4、A.7）。I/O を持たない。
// 結果の形・述語・行き先・校正の検査は turn-result.ts。

/** score の上限（gc#A.4、sc#A.2） */
export const SCORE_MAX = 2 ** 31 - 1;
/** 実時間の検査の係数と、サーバの式でラン 1 本に許す余裕（秒）（sc#A.2。式は turn-result.ts） */
export const REALTIME_FACTOR = 1.05;
export const REALTIME_SLACK_SEC = 3;
/** 分布に入れる frames の下限（time_limit に対する割合。sc#A.4、暫定） */
export const DISTRIBUTION_MIN_FRAMES_RATIO = 0.9;
/** 1 主体 1 ゲームにつき分布に入る直近の件数（sc#A.4、暫定） */
export const DISTRIBUTION_WINDOW = 5;
/**
 * ゲームページの結果（sc#A.13）のうち、分布に入れる件数。主体・ゲームごとに、古い順に数えてここまで（暫定）。
 * 「もう一回」で続けて遊べるので、やり込んだ後の点を入れない（sc#B.14）
 */
export const SINGLE_DISTRIBUTION_FIRST = 3;
/** 0 張り付きで invalid にする 0 の割合（sc#A.7、暫定） */
export const ZERO_STUCK_RATIO = 0.8;

/**
 * 校正前に偏差値の代わりに出す値（sc#A.2）。target は目標点（1 以上。ランの計画に凍結した値）。
 * 目標点の無い内容（null）と、1 未満の値では比を出さない（null）
 */
export function ratioOf(score: number, target: number | null): number | null {
  if (target === null || !(target >= 1)) return null;
  return Math.min(1, score / target);
}
