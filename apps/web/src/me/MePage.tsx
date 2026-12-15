// 「作る」ページ（`/me`。mcp.md A.13、#300）。通信と状態の配線だけ。絵は `MeScreen.tsx`、決まりは `me.ts`。
import { useCallback, useEffect, useState } from "react";
import { loadChannelFonts } from "../fonts.ts";
import { signInWithGoogle } from "../sign-in.ts";
import { fetchMyGames, sendAction, signOut } from "./api.ts";
import { MeScreen, type MeState } from "./MeScreen.tsx";
import { type Ai, actionText, type MyGameRow, type SendAction } from "./me.ts";

export function MePage() {
  useEffect(loadChannelFonts, []);
  const [state, setState] = useState<MeState>({ kind: "loading" });
  const [ai, setAi] = useState<Ai>("muse");
  const [connectOpen, setConnectOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const reply = await fetchMyGames();
    setState(reply.kind === "signed_out" ? { kind: "guest" } : reply);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const onCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // コピーできない端末（権限、古いブラウザ）では、選んでコピーしてもらう
      window.prompt("コピーできませんでした。下の文字を選んでコピーしてください。", text);
    }
  };

  const onAction = async (action: SendAction, game: MyGameRow) => {
    if (busy) return;
    // 削除は取り消せないので、確かめを 1 回挟む
    if (action === "delete" && !window.confirm(`「${game.title}」を削除します。取り消せません。`)) {
      return;
    }
    setBusy(game.post_id);
    setMessage(null);
    const reply = await sendAction(action, game.post_id);
    setMessage(actionText(reply));
    // うまくいっても、いかなくても、一覧を読み直す（ほかの端末や AI が状態を変えていることがある）
    await load();
    setBusy(null);
  };

  return (
    <MeScreen
      state={state}
      origin={location.origin}
      ai={ai}
      connectOpen={connectOpen}
      busy={busy}
      message={message}
      onAi={setAi}
      onToggleConnect={() => setConnectOpen((open) => !open)}
      onCopy={onCopy}
      onSignIn={() => signInWithGoogle().catch((e) => setMessage(String(e?.message ?? e)))}
      onSignOut={async () => {
        if (await signOut()) setState({ kind: "guest" });
        else setMessage("ログアウトできませんでした。もう一度試してください。");
      }}
      onAction={onAction}
    />
  );
}
