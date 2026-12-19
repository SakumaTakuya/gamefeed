// ホーム（/。host-design.md A.12、#301）。選ぶ場所: エンドレス、（今日の特番）、（新しいゲーム）、ゲームをつくる。
// 絵は、キャンバス「GameFeed 主な画面」の「ホーム /」。値を受け取って描くだけ。見た目は `home.css`。
import "./home.css";
import { type Best, bestLine } from "../run/best.ts";
import type { NewGame } from "./api.ts";

export function HomeScreen(props: {
  /** 帯の右に出す、今の時間帯の名前（「ゴールデン」など。hd#A.2） */
  slotName: string;
  /** この端末の、エンドレスのこれまでの最高。無ければ出さない */
  best: Best | null;
  /** 新しく公開されたゲーム（3 本まで）。無い・読めていない間は、見出しごと出さない */
  games: readonly NewGame[];
}) {
  return (
    <main className="hm">
      <header className="hm-band">
        <span>GameFeed</span>
        <span>{props.slotName}</span>
      </header>
      <div className="hm-pad">
        <section className="hm-endless">
          <span className="hm-tag">ずっと続く</span>
          <h1 className="hm-tel">エンドレス</h1>
          {props.best && <p className="hm-osd">{bestLine(props.best)}</p>}
          <a className="hm-btn" href="/endless">
            はじめる
          </a>
        </section>
        {/* 「今日の特番」はデイリー（#223）ができてから */}
        {props.games.length > 0 && (
          <section className="hm-new">
            <h2 className="hm-osd">新しいゲーム</h2>
            <ul>
              {props.games.map((g, i) => (
                <li key={g.postId}>
                  <a href={`/g/${g.postId}`}>
                    {g.thumb ? (
                      <img
                        className="hm-thumb"
                        src={`/api/posts/${g.postId}/thumb`}
                        alt=""
                        loading="lazy"
                      />
                    ) : (
                      // サムネが無い投稿は、色の地に動詞
                      <span className="hm-thumb" data-tone={i % 3} aria-hidden="true">
                        {g.verb}
                      </span>
                    )}
                    <span className="hm-game-title">{g.title}</span>
                    <span className="hm-game-by">@{g.handle}</span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}
        <a className="hm-make" href="/me">
          <span>
            <b>ゲームをつくる</b>
            <small>AI に頼んで、数秒のゲームを出す</small>
          </span>
          <span aria-hidden="true">›</span>
        </a>
      </div>
    </main>
  );
}
