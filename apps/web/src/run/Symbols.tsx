// 記号列（◎○△×—。sc#A.9）。特番の成績表と、ホームの「今日の特番」のカードで使う。
// 色は記号ごとに `data-s` で決める（hd#A.8。channel.css と home.css）。

const KIND: Record<string, string> = { "◎": "a", "○": "b", "△": "c", "×": "d", "—": "e" };

export function Symbols({ symbols, className }: { symbols: string; className: string }) {
  return (
    <p className={className} role="img" aria-label={`1 本ごとの成績 ${symbols}`}>
      {[...symbols].map((s, i) => (
        <span key={i} data-s={KIND[s] ?? "e"}>
          {s}
        </span>
      ))}
    </p>
  );
}
