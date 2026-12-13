// 「作る」ページの画面（mcp.md A.13、#300）。ログインの前後で中身を替える 1 枚。
// 絵はチャンネル（host-design.md A.2）: 黒い地、赤い帯、テロップの見出し、画面表示の小さな文字。
// ここは描くだけ。通信と状態は `MePage.tsx`。
import type { CSSProperties, ReactNode } from "react";
import { LOOK, primaryButton, quietButton, telop } from "../channel-look.ts";
import { ShareButtons } from "../run/ShareButtons.tsx";
import {
  ACTION_LABEL,
  AI_NAME,
  AI_STEPS,
  type Ai,
  connectorUrl,
  FIRST_PROMPT,
  FLOW,
  LICENSE_NOTE,
  type MyGameRow,
  type RowAction,
  rowView,
  shareTargetOf,
} from "./me.ts";

export type MeState =
  | { kind: "loading" }
  /** ログインしていない */
  | { kind: "guest" }
  | { kind: "games"; games: MyGameRow[] }
  | { kind: "banned" }
  | { kind: "failed"; detail: string };

export interface MeScreenProps {
  state: MeState;
  /** アプリのオリジン（コネクタの URL と共有リンクに使う） */
  origin: string;
  /** 手順を見せている AI */
  ai: Ai;
  /** 操作の途中の投稿 */
  busy: string | null;
  /** 操作の結果の文 */
  message: string | null;
  onAi: (ai: Ai) => void;
  onCopy: (text: string) => void;
  onSignIn: () => void;
  onSignOut: () => void;
  onAction: (action: Exclude<RowAction, "share" | "replay">, game: MyGameRow) => void;
}

export function MeScreen(props: MeScreenProps) {
  const { state } = props;
  const signedIn = state.kind === "games";
  const empty = state.kind === "games" && state.games.length === 0;
  return (
    <main style={styles.page}>
      <header style={styles.band}>
        <a href="/" style={styles.brand}>
          GameFeed
        </a>
        <span style={styles.bandLabel}>つくる</span>
      </header>
      <div style={styles.column}>
        {state.kind === "loading" && <p style={styles.osd}>読み込んでいます…</p>}
        {state.kind === "banned" && <p style={styles.warn}>このアカウントは利用できません。</p>}
        {state.kind === "failed" && (
          <p style={styles.warn}>読み込めませんでした（{state.detail}）。</p>
        )}

        {/* 操作・ログイン・ログアウトの結果の文。一覧が無い画面でも出す */}
        {props.message && (
          <p role="alert" style={styles.warn}>
            {props.message}
          </p>
        )}

        {/* 一覧（ログイン後）。投稿が無ければ、代わりに流れとつなぎ方 */}
        {state.kind === "games" && !empty && (
          <section>
            <h1 style={telop("1.5rem")}>自分のゲーム</h1>
            <ul style={styles.list}>
              {state.games.map((g) => (
                <Row key={g.post_id} game={g} {...props} />
              ))}
            </ul>
          </section>
        )}

        {(state.kind === "guest" || empty) && (
          <section>
            <h1 style={telop("1.9rem")}>ゲームをつくる</h1>
            <ol style={styles.flow}>
              {FLOW.map((line, i) => (
                <li key={line} style={styles.flowItem}>
                  <span style={styles.flowNo}>{i + 1}</span>
                  {line}
                </li>
              ))}
            </ol>
          </section>
        )}

        {state.kind !== "loading" && state.kind !== "banned" && <Connect {...props} />}

        {state.kind === "guest" && (
          <section style={styles.foot}>
            <button type="button" style={quietButton} onClick={props.onSignIn}>
              ログイン
            </button>
            <p style={styles.small}>もう投稿した人は、ログインすると一覧が出ます。</p>
          </section>
        )}
        {signedIn && (
          <section style={styles.foot}>
            <button type="button" style={quietButton} onClick={props.onSignOut}>
              ログアウト
            </button>
          </section>
        )}
        <p style={styles.small}>
          <a href="/" style={styles.link}>
            ← あそぶ
          </a>
        </p>
      </div>
    </main>
  );
}

/** 一覧の 1 行。題・状態・プレイ数・いいね数と、状態ごとの文、行ごとの操作 */
function Row({ game, ...props }: { game: MyGameRow } & MeScreenProps) {
  const row = rowView(game);
  const busy = props.busy === game.post_id;
  const head: ReactNode = (
    <>
      {row.thumb ? (
        <img src={row.thumb} alt="" loading="lazy" style={styles.thumb} />
      ) : (
        <span aria-hidden="true" style={styles.noThumb}>
          ？
        </span>
      )}
      <span style={styles.headMain}>
        <span style={styles.title}>{row.title}</span>
        <span style={row.on ? styles.onAir : styles.state}>{row.label}</span>
        {row.inRun && <span style={styles.inRun}>ランに入りました</span>}
        <span style={styles.counts}>
          プレイ {row.plays}　いいね {row.likes}
        </span>
      </span>
    </>
  );
  return (
    <li style={styles.row}>
      {row.href ? (
        <a href={row.href} style={styles.rowHead}>
          {head}
          <span aria-hidden="true" style={styles.go}>
            ›
          </span>
        </a>
      ) : (
        <div style={styles.rowHead}>{head}</div>
      )}
      {row.notes.map((note) => (
        <p key={note} style={styles.note}>
          {note}
        </p>
      ))}
      {row.actions.length > 0 && (
        <div style={styles.actions}>
          {row.actions.map((action) => {
            if (action === "share") {
              return (
                <ShareButtons
                  key={action}
                  target={shareTargetOf(game, props.origin)}
                  look={{ box: styles.share, x: styles.act, sheet: styles.act }}
                />
              );
            }
            if (action === "replay") {
              return (
                <a key={action} href={row.replayHref ?? "#"} style={styles.act}>
                  遊び直す
                </a>
              );
            }
            return (
              <button
                key={action}
                type="button"
                style={action === "delete" ? styles.actDanger : styles.act}
                disabled={busy}
                onClick={() => props.onAction(action, game)}
              >
                {ACTION_LABEL[action]}
              </button>
            );
          })}
        </div>
      )}
    </li>
  );
}

/** つなぎ方（接続プロンプト）: コネクタの URL、AI ごとの手順、最初に頼む文、同意の説明 */
function Connect(props: MeScreenProps) {
  const url = connectorUrl(props.origin);
  return (
    <section style={styles.card}>
      <h2 style={styles.h2}>つなぎ方</h2>

      <p style={styles.osd}>コネクタの URL</p>
      <div style={styles.copyRow}>
        <code style={styles.code}>{url}</code>
        <button type="button" style={styles.copy} onClick={() => props.onCopy(url)}>
          コピー
        </button>
      </div>

      <div style={styles.tabs}>
        {(Object.keys(AI_NAME) as Ai[]).map((ai) => (
          <button
            key={ai}
            type="button"
            aria-pressed={props.ai === ai}
            style={props.ai === ai ? styles.tabOn : styles.tab}
            onClick={() => props.onAi(ai)}
          >
            {AI_NAME[ai]}
          </button>
        ))}
      </div>
      <ol style={styles.steps}>
        {AI_STEPS[props.ai].map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>

      <p style={styles.osd}>最初に頼む文</p>
      <div style={styles.copyRow}>
        <p style={styles.prompt}>{FIRST_PROMPT}</p>
        <button type="button" style={styles.copy} onClick={() => props.onCopy(FIRST_PROMPT)}>
          コピー
        </button>
      </div>

      <p style={styles.small}>{LICENSE_NOTE}</p>
    </section>
  );
}

const act: CSSProperties = {
  ...quietButton,
  padding: "0.35rem 0.9rem",
  border: "1px solid #ffffff99",
  fontSize: "0.85rem",
  textDecoration: "none",
  display: "inline-block",
};

const styles = {
  page: {
    position: "fixed",
    inset: 0,
    overflowY: "auto",
    background: LOOK.dark,
    color: "#fff",
    fontFamily: LOOK.bodyFont,
    fontWeight: 700,
    lineHeight: 1.6,
  },
  band: {
    position: "sticky",
    top: 0,
    zIndex: 1,
    display: "flex",
    alignItems: "center",
    gap: "1rem",
    padding: "0.5rem 1rem",
    background: LOOK.ink,
    borderBottom: `3px solid ${LOOK.hot}`,
    fontFamily: LOOK.osdFont,
  },
  brand: { color: LOOK.osd, textDecoration: "none" },
  bandLabel: { color: "#fff" },
  column: {
    maxWidth: "34rem",
    margin: "0 auto",
    padding: "1.2rem 1rem 3rem",
    display: "grid",
    gap: "1.4rem",
  },
  osd: { margin: "0.9rem 0 0.3rem", fontFamily: LOOK.osdFont, color: LOOK.osd, fontWeight: 400 },
  warn: { margin: "0.6rem 0", color: LOOK.down },
  small: { margin: "0.8rem 0 0", fontSize: "0.8rem", fontWeight: 500, color: "#ffffffb3" },
  link: { color: LOOK.osd },
  flow: { listStyle: "none", margin: "1rem 0 0", padding: 0, display: "grid", gap: "0.5rem" },
  flowItem: { display: "flex", alignItems: "center", gap: "0.7rem", fontSize: "1.05rem" },
  flowNo: {
    flex: "none",
    width: "1.7rem",
    height: "1.7rem",
    display: "grid",
    placeItems: "center",
    borderRadius: "50%",
    background: LOOK.tel,
    color: LOOK.ink,
    fontFamily: LOOK.osdFont,
  },
  card: {
    padding: "1rem",
    border: "2px solid #33335c",
    borderRadius: "0.6rem",
    background: "#000",
  },
  h2: { margin: 0, fontSize: "1.1rem", color: LOOK.tel },
  copyRow: { display: "flex", alignItems: "flex-start", gap: "0.6rem" },
  code: {
    flex: 1,
    minWidth: 0,
    padding: "0.5rem 0.6rem",
    background: "#1a1a33",
    borderRadius: "0.3rem",
    fontFamily: "ui-monospace, monospace",
    fontSize: "0.85rem",
    fontWeight: 400,
    overflowWrap: "anywhere",
  },
  prompt: {
    flex: 1,
    minWidth: 0,
    margin: 0,
    padding: "0.5rem 0.6rem",
    background: "#1a1a33",
    borderRadius: "0.3rem",
    fontSize: "0.9rem",
    fontWeight: 500,
  },
  copy: { ...primaryButton, flex: "none", padding: "0.4rem 0.9rem", fontSize: "0.85rem" },
  tabs: { display: "flex", gap: "0.5rem", margin: "1.1rem 0 0.4rem" },
  tab: { ...act },
  tabOn: { ...act, background: "#fff", color: LOOK.ink },
  steps: { margin: 0, paddingLeft: "1.3rem", fontSize: "0.9rem", fontWeight: 500 },
  foot: { textAlign: "center" },
  list: { listStyle: "none", margin: "0.8rem 0 0", padding: 0 },
  row: { padding: "0.8rem 0", borderBottom: "2px dashed #33335c" },
  rowHead: {
    display: "flex",
    alignItems: "center",
    gap: "0.6rem",
    color: "inherit",
    textDecoration: "none",
  },
  headMain: {
    flex: 1,
    minWidth: 0,
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "0.3rem 0.6rem",
  },
  // ゲームは縦長 9:16（gc#A.2）。行の左に小さく
  thumb: {
    flex: "none",
    width: "2.7rem",
    aspectRatio: "9 / 16",
    objectFit: "cover",
    borderRadius: "0.3rem",
    background: "#1a1a33",
  },
  noThumb: {
    flex: "none",
    width: "2.7rem",
    aspectRatio: "9 / 16",
    display: "grid",
    placeItems: "center",
    borderRadius: "0.3rem",
    border: "1px dashed #ffffff66",
    color: "#ffffff99",
    fontFamily: LOOK.osdFont,
    fontWeight: 400,
    boxSizing: "border-box",
  },
  title: { fontSize: "1.05rem", fontWeight: 900 },
  onAir: {
    padding: "0 0.5rem",
    background: LOOK.hot,
    color: "#fff",
    fontFamily: LOOK.osdFont,
    fontWeight: 400,
    fontSize: "0.8rem",
  },
  state: {
    padding: "0 0.5rem",
    border: "1px solid #ffffff80",
    color: "#ffffffcc",
    fontFamily: LOOK.osdFont,
    fontWeight: 400,
    fontSize: "0.8rem",
  },
  inRun: { color: LOOK.tel, fontSize: "0.8rem" },
  counts: {
    flexBasis: "100%",
    fontFamily: LOOK.osdFont,
    fontWeight: 400,
    fontSize: "0.8rem",
    color: LOOK.osd,
  },
  go: { flex: "none", color: LOOK.osd, fontSize: "1.2rem" },
  note: { margin: "0.3rem 0 0", fontSize: "0.85rem", fontWeight: 500, color: "#ffffffcc" },
  actions: { display: "flex", flexWrap: "wrap", gap: "0.5rem", marginTop: "0.6rem" },
  share: { display: "contents" },
  act,
  actDanger: { ...act, border: `1px solid ${LOOK.down}`, color: LOOK.down },
} satisfies Record<string, CSSProperties>;
