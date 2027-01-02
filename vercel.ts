// Vercel がビルドの最初に読む設定（vercel.json の代わり。両方は置けない）。
// Vercel の CLI がこのファイルを束ねて別プロセスで評価し、`config` を vercel.json と同じ形として使う。
import { vercelConfig } from "./apps/api/scripts/vercel-config.ts";

export const config = vercelConfig(process.env);
