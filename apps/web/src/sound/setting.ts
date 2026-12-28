// 音の入り切りを、この端末が覚える（hd#A.13、#389）。初めては「入り」。覚えられない・読めないときも「入り」。
const KEY = "gf:sound";

export function soundSetting(store: {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}) {
  return {
    read(): boolean {
      try {
        return store.getItem(KEY) !== "off";
      } catch {
        return true;
      }
    },
    write(on: boolean): void {
      try {
        store.setItem(KEY, on ? "on" : "off");
      } catch {
        // 覚えられない端末では、次に開いたとき「入り」に戻るだけ
      }
    },
  };
}
