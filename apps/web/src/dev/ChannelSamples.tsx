// 開発用の見本（`/dev/channel`。`vite` の開発サーバでだけ出る）。サーバなしで、チャンネルの絵の各状態を並べて見る。
// 本番のラン画面は切り替え（#328）までドリルのまま。チャンネルの絵（host-design.md）を直したら、ここをブラウザで開いて確かめる。
import "../run/channel.css";
import { type ReactNode, useEffect, useState } from "react";
import { loadChannelFonts } from "../fonts.ts";
import { Band, ChannelCol, ChannelPage, SwapPage } from "../run/Channel.tsx";
import { type Heat, heatOf, type Slot, slotAfter, swapsBefore } from "../run/channel.ts";

/** ゲームの画面の代わり。本番では配信オリジンの iframe（`GameFrame`）がここに来る */
function Screen({ n }: { n: number }) {
  const hue = (n * 67) % 360;
  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        font: "14px system-ui",
        display: "grid",
        placeContent: "center",
        background: `linear-gradient(hsl(${hue} 60% 8%), hsl(${hue} 70% 22%))`,
        color: `hsl(${hue} 90% 75%)`,
      }}
    >
      ゲーム {n} の画面
    </div>
  );
}

function Frame(props: {
  name: string;
  slot?: Slot;
  heat?: Heat;
  band: ReactNode;
  children?: ReactNode;
}) {
  return (
    <figure style={{ margin: 0 }}>
      <figcaption style={{ font: "13px system-ui", color: "#ccc", marginBottom: 6 }}>
        {props.name}
      </figcaption>
      <ChannelCol slot={props.slot ?? "gold"} heat={props.heat ?? 0} style={{ width: 300 }}>
        {props.band}
        <div className="ch-box" data-sample={props.name}>
          {props.children}
        </div>
      </ChannelCol>
    </figure>
  );
}

const META = [
  { verb: "うけとめろ！", input: "drag" },
  { verb: "タップ！", input: "tap" },
  { verb: "よけろ！", input: "swipe" },
  { verb: "ためろ！", input: "hold" },
] as const;

/** 1 ランの流れ（幕間 → ゲーム → …）を繰り返す。連続が伸びて光が速く・赤くなり、3 本ごとに番組替わり（見本だけ短い間隔） */
const SWAP_EVERY_SAMPLE = 3;
function Flow() {
  const [step, setStep] = useState(0);
  // 1 本が「幕間 → ゲーム」の 2 コマ。番組替わりのある本は、その前に 1 コマ
  const turn = Math.floor(step / 3) % 9;
  const part = step % 3; // 0: 番組替わり（ある本だけ）、1: 幕間、2: ゲーム
  const swap = turn > 0 && turn % SWAP_EVERY_SAMPLE === 0;
  const ms = part === 0 ? (swap ? 900 : 0) : part === 1 ? Math.max(550, 1000 - 45 * turn) : 900;
  useEffect(() => {
    const h = window.setTimeout(() => setStep((s) => s + 1), ms);
    return () => window.clearTimeout(h);
  }, [ms, step]);
  const swaps = Math.floor(turn / SWAP_EVERY_SAMPLE);
  const slot = slotAfter("asa", part === 0 && swap ? swaps - 1 : swaps);
  const meta = META[turn % META.length] as (typeof META)[number];
  return (
    <Frame
      name="流れ: 幕間が短くなり、光が速くなり、番組が替わる（繰り返し）"
      slot={part === 0 && swap ? slotAfter("asa", swaps) : slot}
      heat={heatOf(turn)}
      band={
        <Band
          turn={turn + 1}
          lives={3}
          deviations={Array.from({ length: turn }, (_, i) => 50 + i * 2)}
        />
      }
    >
      <Screen n={turn + 1} />
      {part === 0 && swap && <SwapPage key={`s${step}`} next={slotAfter("asa", swaps)} />}
      {part === 1 && <ChannelPage key={`p${step}`} turn={turn + 1} meta={meta} lap={0} />}
    </Frame>
  );
}

export function ChannelSamples() {
  useEffect(loadChannelFonts, []);
  const band = <Band turn={7} lives={3} deviations={[52, 58, 61]} />;
  const meta = { verb: "うけとめろ！", input: "drag" } as const;
  return (
    <main
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fill, 300px)",
        gap: 24,
        padding: 24,
        background: "#222",
        minHeight: "100vh",
      }}
    >
      <Flow />
      <Frame name="帯: ランの外" band={<Band turn={null} lives={null} deviations={[]} />}>
        <Screen n={0} />
      </Frame>
      <Frame
        name="帯: 偏差値が下がった、残機を失った直後"
        band={<Band turn={12} lives={1} deviations={[60, 38]} lost />}
      >
        <Screen n={12} />
      </Frame>
      <Frame
        name="帯: デイリー（残機なし）、まだ応答なし"
        band={<Band turn={1} lives={null} deviations={[]} />}
      >
        <Screen n={1} />
      </Frame>
      {([0, 1, 2, 3] as const).map((heat) => (
        <Frame key={heat} name={`幕間: 熱 ${heat}（連続 ${heat * 2}〜）`} heat={heat} band={band}>
          <ChannelPage turn={7} meta={meta} lap={0} />
        </Frame>
      ))}
      <Frame name="幕間: 朝" slot="asa" band={band}>
        <ChannelPage turn={7} meta={{ verb: "タップ！", input: "tap" }} lap={0} />
      </Frame>
      <Frame name="幕間: 深夜、2 周目" slot="yoru" band={band}>
        <ChannelPage turn={14} meta={{ verb: "ためろ！", input: "hold" }} lap={1} />
      </Frame>
      <Frame name="幕間: 朝、熱 3" slot="asa" heat={3} band={band}>
        <ChannelPage turn={7} meta={{ verb: "よけろ！", input: "swipe" }} lap={0} />
      </Frame>
      <Frame name="幕間: ready がまだ" band={band}>
        <ChannelPage turn={7} meta={null} lap={0} />
      </Frame>
      <Frame name="幕間: 続きから" band={band}>
        <ChannelPage turn={7} meta={meta} lap={0} resuming />
      </Frame>
      <Frame name="幕間: 長い動詞" band={band}>
        <ChannelPage turn={7} meta={{ verb: "ぴったりでとめろ！", input: "tap" }} lap={0} />
      </Frame>
      {(["gold", "yoru", "asa"] as const).map((next) => (
        <Frame key={next} name={`番組替わり: ${next} へ`} slot={next} band={band}>
          <SwapPage next={next} />
        </Frame>
      ))}
      <p style={{ font: "13px system-ui", color: "#ccc", gridColumn: "1 / -1" }}>
        番組替わりの回数の見本: 手番 0 / 9 / 10 / 20 / 49 を始めるまでに{" "}
        {[0, 9, 10, 20, 49].map(swapsBefore).join(" / ")} 回
      </p>
    </main>
  );
}
