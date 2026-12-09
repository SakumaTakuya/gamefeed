// 共有のボタン 2 つ（run#A.11、hd#A.8）。X の投稿画面を開くリンクと、端末の共有シートを開く「共有する」。
// 成績表では「もう一回」の下に小さく並べる（「もう一回」が主、共有は従）。
import { useState } from "react";
import { type ShareTarget, share, xIntentUrl } from "./share.ts";

/**
 * @param look 見た目。既定は成績表（紙の上。drill.css の `dr-share*`）。
 *   ゲームページの結果の幕（黒い幕の上で、drill.css を読んでいない）は、スタイルを渡す
 */
export function ShareButtons({
  target,
  look,
}: {
  target: ShareTarget;
  look?: { box: React.CSSProperties; x: React.CSSProperties; sheet: React.CSSProperties };
}) {
  const [copied, setCopied] = useState(false);

  const onShare = async () => {
    const out = await share(target, {
      // 共有シートが無いブラウザには navigator.share が無い。あるときだけ、this を保って渡す
      ...(typeof navigator.share === "function" ? { share: (d) => navigator.share(d) } : {}),
      ...(navigator.clipboard ? { clipboard: navigator.clipboard } : {}),
    });
    if (out === "copied") {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } else if (out === "failed") {
      window.prompt("コピーできませんでした。下のリンクを選んでコピーしてください。", target.url);
    }
  };

  return (
    <div className={look ? undefined : "dr-share"} style={look?.box}>
      {/* X の公式のマーク（絵）は使っていない。文字の「X」（色と余白の決まりを確かめてから差し替える。hd の未解決） */}
      <a
        className={look ? undefined : "dr-share-x"}
        style={look?.x}
        href={xIntentUrl(target)}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="X でポストする"
      >
        X
      </a>
      <button
        type="button"
        className={look ? undefined : "dr-share-sheet"}
        style={look?.sheet}
        onClick={onShare}
      >
        {copied ? "コピーしました" : "共有する"}
      </button>
    </div>
  );
}
