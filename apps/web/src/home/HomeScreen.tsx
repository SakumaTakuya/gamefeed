// ホーム（/。host-design.md A.12、#301）。選ぶ場所: エンドレス、今日の特番、新しいゲーム、ゲームをつくる。
// 絵は、キャンバス「GameFeed 主な画面」の「ホーム /」と「遊んだ後のホーム 案 A」。値を受け取って描くだけ。見た目は `home.css`。
import "./home.css";
import { Haptic } from "../haptic/Haptic.tsx";
import { isPlainClick } from "../place.ts";
import { type Best, bestLine } from "../run/best.ts";
import type { HomeCard } from "../run/daily.ts";
import { Symbols } from "../run/Symbols.tsx";
import { SoundButton } from "../sound/SoundButton.tsx";
import type { NewGame } from "./api.ts";

/** 今日の特番（#385）。遊ぶ前は「あそぶ」、遊んだ後は今日の結果を残す */
function SpecialCard({ card }: { card: HomeCard }) {
  if (card.state === "done") {
    return (
      <section className="hm-special" data-done="">
        <div className="hm-special-head">
          <div>
            <span className="hm-tag">今日の特番</span>
            <h2>{card.title}</h2>
          </div>
          <p className="hm-tel">{card.avg}</p>
        </div>
        {card.symbols && <Symbols className="hm-symbols" symbols={card.symbols} />}
        <div className="hm-special-foot">
          <span>次の特番は 0 時から</span>
          <a href={card.href}>成績表を見る ›</a>
        </div>
      </section>
    );
  }
  return (
    <section className="hm-special">
      <div>
        <span className="hm-tag">今日の特番</span>
        <h2>{card.title}</h2>
        <p>{card.sub}</p>
      </div>
      <Haptic>
        <a className="hm-btn2" href={card.href}>
          {card.button}
        </a>
      </Haptic>
    </section>
  );
}

export function HomeScreen(props: {
  /** 帯の右に出す、今の時間帯の名前（「ゴールデン」など。hd#A.2） */
  slotName: string;
  /** この端末の、エンドレスのこれまでの最高。無ければ出さない */
  best: Best | null;
  /** 今日の特番。お題が無い・読めていない間は、カードごと出さない */
  special: HomeCard | null;
  /** 新しく公開されたゲーム（3 本まで）。無い・読めていない間は、見出しごと出さない */
  games: readonly NewGame[];
  /** 「はじめる」。ページを読み込み直さずに表紙へ移る（hd#A.13）。渡さなければ、ふつうのリンク */
  onStart?: () => void;
}) {
  const { onStart } = props;
  return (
    <main className="hm">
      <header className="hm-band">
        <span>GameFeed</span>
        <span className="snd-side">
          {props.slotName}
          <SoundButton />
        </span>
      </header>
      <div className="hm-pad">
        <section className="hm-endless">
          <span className="hm-tag">ずっと続く</span>
          <h1 className="hm-tel">エンドレス</h1>
          {props.best && <p className="hm-osd">{bestLine(props.best)}</p>}
          <Haptic>
            <a
              className="hm-btn"
              href="/endless"
              onClick={(e) => {
                if (!onStart || !isPlainClick(e)) return;
                e.preventDefault();
                onStart();
              }}
            >
              はじめる
            </a>
          </Haptic>
        </section>
        {props.special && <SpecialCard card={props.special} />}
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
