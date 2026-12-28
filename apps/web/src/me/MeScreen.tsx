// 「作る」ページの画面（mcp.md A.13、#300）。ログインの前後で中身を替える 1 枚。
// 絵と並べ方は、オーナーが承認した案（#356。キャンバス「GameFeed 主な画面」の「作る」2 枚）: host-design.md。
// ここは描くだけ。通信と状態は `MePage.tsx`、行に何を出すかは `me.ts`、見た目は `me.css`。
import "./me.css";
import { ShareButtons } from "../run/ShareButtons.tsx";
import { SoundButton } from "../sound/SoundButton.tsx";
import {
  ACTION_LABEL,
  AI_NAME,
  type Ai,
  CLAUDE_STEPS,
  connectorUrl,
  connectPrompt,
  FIRST_PROMPT,
  FLOW,
  firstPromptNote,
  LEAD,
  LICENSE_NOTE,
  METER_PIPS,
  MUSE_CONNECT_NOTE,
  type MyGameRow,
  openInAiUrl,
  type RowAction,
  rowView,
  type SendAction,
  STEP3_NOTE,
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
  /** 一覧の下のつなぎ方を開いているか（一覧がある人には畳んでおく） */
  connectOpen: boolean;
  /** 操作の途中の投稿 */
  busy: string | null;
  /** 操作の結果の文 */
  message: string | null;
  onAi: (ai: Ai) => void;
  onToggleConnect: () => void;
  onCopy: (text: string) => void;
  onSignIn: () => void;
  onSignOut: () => void;
  onAction: (action: SendAction, game: MyGameRow) => void;
}

export function MeScreen(props: MeScreenProps) {
  const { state } = props;
  const listed = state.kind === "games" && state.games.length > 0;
  const empty = state.kind === "games" && !listed;
  // 見出しとひとこと: ログイン前と、投稿がまだ無い人
  const hero = state.kind === "guest" || empty;
  // つなぎ方: 一覧がある人には畳んでおき、赤い帯で開く。利用できないアカウントと読み込み中には出さない
  const connect = listed ? props.connectOpen : state.kind !== "loading" && state.kind !== "banned";
  return (
    <main className="me">
      <header className="me-band">
        <a href="/">GameFeed</a>
        <span className="snd-side">
          つくる
          <SoundButton />
        </span>
      </header>
      <div className="me-column">
        {hero && (
          <section className="me-hero">
            <h1 className="me-tel">
              ゲームを
              <br />
              つくる
            </h1>
            <p>
              {LEAD[0]}
              <span>{LEAD[1]}</span>
            </p>
          </section>
        )}
        <div className="me-body">
          {state.kind === "loading" && <p className="me-osd">読み込んでいます…</p>}
          {state.kind === "banned" && <p className="me-warn">このアカウントは利用できません。</p>}
          {state.kind === "failed" && (
            <p className="me-warn">読み込めませんでした（{state.detail}）。</p>
          )}
          {/* 操作・ログイン・ログアウトの結果の文。一覧が無い画面でも出す */}
          {props.message && (
            <p role="alert" className="me-warn">
              {props.message}
            </p>
          )}

          {state.kind === "games" && listed && (
            <>
              <div className="me-copy" style={{ justifyContent: "space-between" }}>
                <h1 className="me-tel" style={{ fontSize: 28 }}>
                  あなたのゲーム
                </h1>
                <span className="me-osd">{state.games.length} 本</span>
              </div>
              <ul className="me-list">
                {state.games.map((g) => (
                  <Card key={g.post_id} game={g} {...props} />
                ))}
              </ul>
              <button
                type="button"
                className="me-more"
                aria-expanded={props.connectOpen}
                onClick={props.onToggleConnect}
              >
                <span>
                  もう 1 本つくる
                  <small>{props.connectOpen ? "つなぎ方を閉じる" : "つなぎ方を開く"}</small>
                </span>
                <Chevron color="#fff" />
              </button>
            </>
          )}

          {connect && <Connect {...props} />}

          {state.kind === "guest" && (
            <div className="me-foot">
              <button type="button" className="me-pill me-pill-wide" onClick={props.onSignIn}>
                ログイン
              </button>
              <span className="me-dim">もう投稿した人は、あなたのゲームの一覧が出ます</span>
            </div>
          )}
          {state.kind === "games" && (
            <div className="me-foot">
              <button type="button" className="me-text" onClick={props.onSignOut}>
                ログアウト
              </button>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}

/** 1 本のカード。サムネ、札、題、数、状態ごとの文と、操作（主な操作 1 つがボタン） */
function Card({ game, ...props }: { game: MyGameRow } & MeScreenProps) {
  const row = rowView(game);
  const busy = props.busy === game.post_id;
  const head = (
    <>
      {row.thumb ? (
        <img src={row.thumb} alt="" loading="lazy" className="me-thumb" />
      ) : (
        <span aria-hidden="true" className="me-thumb me-thumb-none">
          ？
        </span>
      )}
      <span className="me-main">
        <span className="me-tags">
          <span className={row.on ? "me-tag" : "me-tag me-tag-off"}>{row.label}</span>
          {row.badge && (
            <span className={row.badge.tone === "run" ? "me-run" : "me-dim"}>{row.badge.text}</span>
          )}
        </span>
        <span className="me-title">{row.title}</span>
        {row.counts === "stats" && (
          <span className="me-osd me-stats">
            <span>
              <PlayIcon />
              <span className="me-sr">プレイ </span>
              {row.plays.toLocaleString("ja-JP")}
            </span>
            <span>
              <HeartIcon />
              <span className="me-sr">いいね </span>
              {row.likes.toLocaleString("ja-JP")}
            </span>
          </span>
        )}
        {row.counts === "played" && (
          <span className="me-osd me-played">{row.plays.toLocaleString("ja-JP")} 回あそばれた</span>
        )}
        {row.meter && (
          <span className="me-meter-row">
            <span className="me-meter" aria-hidden="true">
              {Array.from({ length: METER_PIPS }, (_, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: 並びが変わらない 5 つの目盛り
                <span
                  key={i}
                  className={i < (row.meter?.lit ?? 0) ? "me-pip me-pip-on" : "me-pip"}
                />
              ))}
            </span>
            <span className="me-dim">{row.meter.text}</span>
          </span>
        )}
        {row.notes.map((note) => (
          <span key={note} className="me-dim">
            {note}
          </span>
        ))}
      </span>
    </>
  );
  const button = (action: RowAction) => {
    const main = action === row.primary;
    if (action === "share") {
      return (
        <ShareButtons
          key={action}
          target={shareTargetOf(game, props.origin)}
          classes={{ box: "me-share", x: "me-pill me-pill-x", sheet: "me-pill me-pill-main" }}
        />
      );
    }
    if (action === "replay" || action === "trial") {
      const href = (action === "replay" ? row.replayHref : row.trialHref) ?? "#";
      return (
        <a key={action} className={main ? "me-pill me-pill-main" : "me-text"} href={href}>
          {action === "replay" ? "遊び直す" : "遊んで確かめる"}
        </a>
      );
    }
    // 「再公開」は主な操作だが、白い枠のボタンにする（承認された案のとおり。非公開のカードは全体を抑えてある）
    return (
      <button
        key={action}
        type="button"
        className={main ? "me-pill" : action === "delete" ? "me-text me-text-danger" : "me-text"}
        disabled={busy}
        onClick={() => props.onAction(action, game)}
      >
        {ACTION_LABEL[action]}
      </button>
    );
  };
  // 主な操作は左、ほかは右に寄せる。非公開は操作が 1 つなので、題の右に置く
  const [first, ...rest] = row.actions;
  const inline = row.card === "off" && row.actions.length === 1;
  return (
    <li className={`me-card me-card-${row.card}`}>
      {row.href ? (
        <a className="me-head" href={row.href}>
          {head}
          <Chevron color="#3dff7f" />
        </a>
      ) : (
        <div className="me-head">
          {head}
          {inline && first && button(first)}
        </div>
      )}
      {first && !inline && (
        <div className="me-actions">
          {button(first)}
          <span className="me-spacer" />
          {rest.map(button)}
        </div>
      )}
    </li>
  );
}

/**
 * つなぎ方。流れの 3 つを STEP 1〜3 のカードにし、中身を入れる。
 * STEP 1 は AI で中身が違う: Muse は会話で頼む、Claude は設定から（mc#A.13、#373）
 */
function Connect(props: MeScreenProps) {
  const url = connectorUrl(props.origin);
  const say = connectPrompt(props.origin);
  return (
    <>
      <Step n={1}>
        <div className="me-switch">
          {(Object.keys(AI_NAME) as Ai[]).map((ai) => (
            <button
              key={ai}
              type="button"
              aria-pressed={props.ai === ai}
              onClick={() => props.onAi(ai)}
            >
              {AI_NAME[ai]}
            </button>
          ))}
        </div>
        {props.ai === "muse" ? (
          <>
            <p className="me-prompt">{say}</p>
            <OpenOrCopy ai="muse" say={say} onCopy={props.onCopy} />
            <p className="me-dim">{MUSE_CONNECT_NOTE}</p>
          </>
        ) : (
          <>
            <div className="me-copy">
              <code className="me-url">{url}</code>
              <button type="button" className="me-pill" onClick={() => props.onCopy(url)}>
                コピー
              </button>
            </div>
            <ol className="me-dim me-steps">
              {CLAUDE_STEPS.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </>
        )}
      </Step>
      <Step n={2}>
        <p className="me-prompt">{FIRST_PROMPT}</p>
        <OpenOrCopy ai={props.ai} say={FIRST_PROMPT} onCopy={props.onCopy} />
        <p className="me-dim">{firstPromptNote(props.ai)}</p>
      </Step>
      <Step n={3}>
        <p className="me-dim">{STEP3_NOTE}</p>
      </Step>
      <p className="me-dim me-license">{LICENSE_NOTE}</p>
    </>
  );
}

/** 「<AI> で開く」（主）と「文をコピー」。リンクは非公式なので、コピーは必ず並べる（mc#A.13） */
function OpenOrCopy(props: { ai: Ai; say: string; onCopy: (text: string) => void }) {
  return (
    <div className="me-open">
      <a
        className="me-pill me-pill-main"
        href={openInAiUrl(props.ai, props.say)}
        target="_blank"
        rel="noopener noreferrer"
      >
        {AI_NAME[props.ai]} で開く
      </a>
      <button type="button" className="me-text" onClick={() => props.onCopy(props.say)}>
        文をコピー
      </button>
    </div>
  );
}

function Step({ n, children }: { n: 1 | 2 | 3; children: React.ReactNode }) {
  return (
    <section className="me-step">
      <h2>
        <span className="me-osd">STEP {n}</span>
        {FLOW[n - 1]}
      </h2>
      {children}
    </section>
  );
}

const Chevron = ({ color }: { color: string }) => (
  <svg aria-hidden="true" className="me-go" width="9" height="14" viewBox="0 0 9 14">
    <path
      d="M1.5 1.5l6 5.5-6 5.5"
      fill="none"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);
const PlayIcon = () => (
  <svg aria-hidden="true" width="11" height="11" viewBox="0 0 12 12">
    <path d="M2 1l9 5-9 5z" fill="currentColor" />
  </svg>
);
const HeartIcon = () => (
  <svg aria-hidden="true" width="12" height="11" viewBox="0 0 12 11">
    <path d="M6 10.5L1 5.6A2.9 2.9 0 016 2.3a2.9 2.9 0 015 3.3z" fill="currentColor" />
  </svg>
);
