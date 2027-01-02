# アプリのオリジンのヘッダー: 本番での確認（#281）

`docs/requirements.md` の R-se.A6-1・R-5.4-6 に対応する。項目 ID は `AH-<連番>`。値は `security.md` A.6。
値そのものと、どのパスに付くかは自動テストで見ている。ここで見るのは、Vercel が本番で実際に付けて返すことと、実機で何も止まらないこと。

## 前提

- `main` のデプロイが終わった後（GitHub のコミットに付く `Vercel` の印が緑）
- 応答を見る 2 本は、手元のターミナルで打つ

```bash
curl -sI https://gamefeed-seven.vercel.app/ | grep -iE 'content-security|x-frame|referrer|x-content-type'
```

```bash
curl -sI https://gamefeed-seven.vercel.app/api/health | grep -iE 'content-security|x-frame|referrer|x-content-type'
```

## 手順

| ID | すること | 期待 |
| --- | --- | --- |
| AH-1 | 1 本目を打つ（SPA。Vercel が付ける） | 4 行出る。`frame-src` が配信オリジン、`frame-ancestors 'none'`、`x-frame-options: DENY` |
| AH-2 | 2 本目を打つ（API。関数が付ける） | AH-1 と同じ 4 行。同じヘッダーが 2 行ずつ出ない |
| AH-3 | iPhone の Safari で `/endless` を開き、1 ラン遊ぶ | 書体・音・ゲームがこれまでどおり。成績表まで進む |
| AH-4 | `/me` でログインし直し、Muse か Claude のコネクタをつなぎ直す | ログインの画面と許可の画面のボタンが押せて、つながる |

AH-1 が 0 行なら `vercel.ts` の `headers` が効いていない。ゲームの枠だけが空なら `frame-src` の値（Vercel の環境変数 `VITE_GAMES_ORIGIN`）を見る。

## 記録欄

| 日付 | 端末 / ブラウザ | ID | 結果 | 所見 |
| --- | --- | --- | --- | --- |
| | | AH-1 | | |
| | | AH-2 | | |
| | | AH-3 | | |
| | | AH-4 | | |
