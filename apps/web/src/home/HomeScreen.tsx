// ホーム（/。host-design.md A.12、#301）。選ぶ場所: エンドレス、（今日の特番）、（新しいゲーム）、ゲームをつくる。
// 絵は、キャンバス「GameFeed 主な画面」の「ホーム /」。値を受け取って描くだけ。見た目は `home.css`。
import "./home.css";
import { type Best, bestLine } from "../run/best.ts";

export function HomeScreen(props: {
  /** 帯の右に出す、今の時間帯の名前（「ゴールデン」など。hd#A.2） */
  slotName: string;
  /** この端末の、エンドレスのこれまでの最高。無ければ出さない */
  best: Best | null;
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
        {/* 「今日の特番」はデイリー（#223）ができてから。「新しいゲーム」は読む API ができてから */}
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
