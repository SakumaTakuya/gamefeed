// チャンネルの絵の部品（hd#A.3 の帯、A.5 の幕間、A.7 の番組替わり）。値を受け取って描くだけであることを、描いた結果で確かめる。
// 見た目（色、大きさ、動き）は `/dev/channel` の見本をブラウザで見る。
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Band, ChannelCol, ChannelPage, SwapPage } from "../src/run/Channel.tsx";

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const count = (html: string, needle: string) => html.split(needle).length - 1;

describe("R-hd.A3-1 帯（hd#A.3）", () => {
  it("ランの中では、手番・総合偏差値・残機を出す", () => {
    const first = renderToStaticMarkup(<Band turn={1} lives={3} deviations={[]} />);
    expect(text(first)).toBe("CH 01 偏差値 --.-");
    expect(count(first, 'class="ch-life"')).toBe(3);
    expect(count(first, 'data-on=""')).toBe(3);

    const later = renderToStaticMarkup(<Band turn={19} lives={1} deviations={[50, 60]} />);
    expect(text(later)).toBe("CH 19 偏差値 55.0 ▲");
    expect(count(later, 'class="ch-life"')).toBe(3);
    expect(count(later, 'data-on=""')).toBe(1);
    expect(later).toContain('aria-label="のこり 1"');
  });

  it("総合偏差値が下がったら ▼。向きは data-trend にも出す（色を替えるため）", () => {
    const down = renderToStaticMarkup(<Band turn={3} lives={3} deviations={[60, 40]} />);
    expect(text(down)).toBe("CH 03 偏差値 50.0 ▼");
    expect(down).toContain('data-trend="down"');
    const flat = renderToStaticMarkup(<Band turn={2} lives={3} deviations={[50]} />);
    expect(flat).not.toContain("data-trend");
  });

  it("周回は帯に出さない（幕間に出す）", () => {
    const html = renderToStaticMarkup(<Band turn={14} lives={2} deviations={[]} />);
    expect(html).not.toContain("周目");
  });

  it("直前の手番でミスしたら、失ったハートに印を付ける（点滅させる。H6）", () => {
    const lost = renderToStaticMarkup(<Band turn={5} lives={2} deviations={[]} lost />);
    expect(count(lost, 'data-lost=""')).toBe(1);
    // 失ったのは、残っている 2 つの次の 1 つ
    expect(lost).toMatch(
      /data-on=""[^>]*><\/i><i class="ch-life" data-on=""[^>]*><\/i><i class="ch-life" data-lost=""/,
    );
    const kept = renderToStaticMarkup(<Band turn={5} lives={2} deviations={[]} />);
    expect(kept).not.toContain("data-lost");
  });

  it("残機の無いラン（デイリー）はハートを出さない。総合偏差値は出す", () => {
    const daily = renderToStaticMarkup(<Band turn={4} lives={null} deviations={[48]} />);
    expect(text(daily)).toBe("CH 04 偏差値 48.0");
    expect(daily).not.toContain("ch-life");
  });

  it("ランの外は題字とランの種類。成績表では「結果」", () => {
    const outside = renderToStaticMarkup(<Band turn={null} lives={null} deviations={[]} />);
    expect(text(outside)).toBe("GameFeed エンドレス");
    expect(outside).not.toContain("ch-life");
    // 左の「GameFeed」はホームへのリンク。ランの最中の帯（CH nn）には無い（hd#A.3、#301）
    expect(outside).toContain('<a href="/">GameFeed</a>');
    expect(renderToStaticMarkup(<Band turn={4} lives={3} deviations={[]} />)).not.toContain("<a ");
    const report = renderToStaticMarkup(
      <Band turn={null} lives={null} deviations={[]} label="結果" />,
    );
    expect(text(report)).toBe("GameFeed 結果");
  });
});

describe("R-hd.A5-1 幕間（hd#A.5、H4）", () => {
  it("出す文字は、手番の番号・動詞・入力・周回だけ", () => {
    const html = renderToStaticMarkup(
      <ChannelPage turn={7} meta={{ verb: "うけとめろ！", input: "drag" }} lap={0} />,
    );
    expect(text(html)).toBe("CH 07 うけとめろ！ ドラッグ");

    const second = renderToStaticMarkup(
      <ChannelPage turn={14} meta={{ verb: "タップ！", input: "tap" }} lap={1} />,
    );
    expect(text(second)).toBe("CH 14 タップ！ タップ 2 周目");
  });

  it("新作かどうかを受け取らない。メタが同じなら、描いた結果は同じ（run#B.6）", () => {
    const meta = { verb: "とべ！", input: "tap" as const };
    const a = renderToStaticMarkup(<ChannelPage turn={3} meta={meta} lap={0} />);
    const b = renderToStaticMarkup(
      <ChannelPage turn={3} meta={{ ...meta, ...{ is_new: true, isNew: true } }} lap={0} />,
    );
    expect(b).toBe(a);
    expect(a).not.toMatch(/新作|校正/);
  });

  it("`ready` がまだなら動詞の代わりに「…」。「続きから」の幕間は入力を出さない（run#A.9）", () => {
    const waiting = renderToStaticMarkup(<ChannelPage turn={2} meta={null} lap={0} />);
    expect(text(waiting)).toBe("CH 02 …");
    const resuming = renderToStaticMarkup(
      <ChannelPage turn={3} meta={{ verb: "とべ！", input: "tap" }} lap={0} resuming />,
    );
    expect(text(resuming)).toBe("CH 03 続きから とべ！");
  });

  it("始めに砂嵐を重ねる。砂嵐は飾りで、読み上げない", () => {
    const html = renderToStaticMarkup(<ChannelPage turn={1} meta={null} lap={0} />);
    expect(html).toContain('<i class="ch-noise" aria-hidden="true"></i>');
  });
});

describe("R-hd.A7-4 番組替わり（hd#A.7）", () => {
  it("「番組が替わります」と、次の組の名前を出す", () => {
    expect(text(renderToStaticMarkup(<SwapPage next="gold" />))).toBe(
      "番組が替わります このあとは ゴールデン",
    );
    expect(text(renderToStaticMarkup(<SwapPage next="yoru" />))).toBe(
      "番組が替わります このあとは 深夜の部",
    );
    expect(text(renderToStaticMarkup(<SwapPage next="asa" />))).toBe(
      "番組が替わります このあとは 朝の部",
    );
  });
});

describe("R-hd.A3-1 Host の層の地と、色の組・熱（hd#A.2、A.5、A.9）", () => {
  it("幕間と番組替わりは、回る光の筋の地を持つ", () => {
    const pages = [
      renderToStaticMarkup(<ChannelPage turn={1} meta={null} lap={0} />),
      renderToStaticMarkup(<SwapPage next="gold" />),
    ];
    for (const html of pages) expect(html).toMatch(/^<div class="ch-page ch-rays/);
  });

  it("舞台は色の組と熱を属性で持つ。色と光の速さは CSS がそこから決める", () => {
    const html = renderToStaticMarkup(
      <ChannelCol slot="yoru" heat={2}>
        <Band turn={1} lives={3} deviations={[]} />
      </ChannelCol>,
    );
    expect(html).toMatch(/^<div class="ch-col" data-slot="yoru" data-heat="2"/);
  });
});
