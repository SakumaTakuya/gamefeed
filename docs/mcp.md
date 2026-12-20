# MCP サーバ（mcp）

2026-11-08 作成。前提は `product.md` 9（作る側のループ）、`game-contract.md` A.11 / A.12（静的検査と投稿の流れ）、`data-model.md` A.3（`users` / `games` / `posts`）、`moderation.md` A.2 / A.5（投稿状態と信頼スコア）、`security.md` A.5 / A.8（配信可否と認証）。読む人は `apps/api` の `mcp.ts` と「作る」ページの実装者、ツール説明文を直す人。
節番号は `mc#A.6` のように参照する。A 部が規約、B 部が理由。

作る側は AI チャットから離れない（`product.md` 9）。MCP サーバはそのための入口で、公開するのはツール 3 本と、リソース（規約 1 つと画風カード）だけ。取り消せない操作（削除）は含めない。

---

# A. 規約

## A.1 用語

| 用語 | 意味 |
| --- | --- |
| クライアント | MCP クライアント。一次対象は Muse（iOS）と Claude のカスタムコネクタ |
| ツール | `publish_game` / `list_my_games` / `unpublish_game` |
| リソース | `gf://guide`（`game-contract.md` の A 部の本文）と、画風カード `gf://style/<id>`（`docs/styles/<id>.md` の本文） |
| 下書き | `base_status = draft` の投稿。`publish_game` が作り、置き換えられる（`moderation.md` A.2） |
| 試遊 URL | 下書きを作者が遊ぶ Host のページ。`<app-origin>/draft/<post_id>`（A.9） |
| 公開 | 下書きを `limited` / `public` にすること。以後は不変 |
| 説明文 | ツールとリソースの `description`。AI が読む（A.4） |

## A.2 サーバと認証

| 項目 | 規則 |
| --- | --- |
| エンドポイント | `POST /api/mcp`（Streamable HTTP）。MCP 公式 SDK v2、stateless（セッション ID を持たない。B.6） |
| 認可 | OAuth 2.1（PKCE）。DCR と CIMD の両方を受ける。認可サーバはアプリと同居（Better Auth。`security.md` A.8） |
| スコープ | `games`（1 つだけ、暫定）。3 本のツールすべてに要る |
| 主体 | アクセストークンの `sub` が `auth_user.id` = `users.id`。MCP サーバは API の関数を同じプロセスで呼び、HTTP を中継しない |
| トークンなし | 401 と `WWW-Authenticate: Bearer resource_metadata=…`（R-9-1） |
| `users.status` | `banned` はトークンを無効として 401。`post_restricted` は `publish_game` だけ error `post_restricted`（`moderation.md` A.5） |
| サーバ情報 | `name: "gamefeed"`、`version` はデプロイのコミット短縮ハッシュ |
| 未設定 | `DATABASE_URL` / `R2_*` / KV の変数（A.8）がなければ `publish_game` は 503 `not_configured`（文面に足りない変数名を入れる。値は入れない）。他は DB だけで動く。`unpublish_game` は KV が未設定なら KV を書かずに成功する |

## A.3 ツールとリソース

### `publish_game`

| 入力 | 型 | 規則 |
| --- | --- | --- |
| `html` | string | 必須。128 KB まで（`game-contract.md` A.2） |
| `title` | string? | 省略時は `<title>`。前後の空白を除いて 1〜40 文字（書記素クラスタ数。`gf:verb` と同じ数え方）。省略して `<title>` が 40 文字を超えるなら `invalid`（切り詰めない。B.8） |
| `prompt` | string? | 作者が AI に頼んだ文。1000 文字まで（書記素クラスタ数）。省略時は空 |
| `post_id` | string? | 対象の投稿。自分の `draft` なら内容を置き換える。公開後の投稿は、`html` がその投稿と同じなら何も変えずにその投稿を返し、違えば error（A.7） |
| `publish` | boolean? | `true` で公開する。対象の下書きに、今の内容での作者の点の記録（`scoring.md` A.12）が無ければ `not_played`（A.6 の 8）。既定 `false` |

| 出力 | 型 | 意味 |
| --- | --- | --- |
| `post_id` | string | `gf:` 接頭辞なしの ULID |
| `status` | `draft` / `limited` / `public` / `unpublished` / `restricted` | 結果の投稿状態。`unpublished` / `restricted` は既存の投稿を返したとき（A.7）だけ |
| `title` | string | 結果の投稿の題名。公開後の既存の投稿を返したときは、入力の `title` ではなくその投稿の題名（公開後は不変） |
| `url` | string | `draft` なら試遊 URL、公開後はゲームページ（A.9） |
| `warnings` | `[{code, message}]` | 静的検査の警告（`game-contract.md` A.11） |

出力は結果の投稿の状態だけから決まる。「この呼び出しで新しく作ったか」は返さない（B.3）。間に他の操作がなければ、同じ入力の呼び直しは同じ出力を返す。

### `list_my_games`

入力なし。自分の投稿を `updated_at` の降順で最大 50 件。MCP の `structuredContent` はオブジェクトでなければならないので、一覧は `{games: [...]}` の `games` に入れる。

| 出力（1 件） | 意味 |
| --- | --- |
| `post_id`, `title`, `status`, `url` | `status` は投稿状態（`restricted` を含む 6 値） |
| `trial_url` | 試遊ページの URL（`<app-origin>/draft/<post_id>`。A.9）。`draft` / `limited` / `public` のときだけ。他は `null`。`draft` では `url` と同じ。公開後は `url` がゲームページなので、作者が遊び直す入口はこちら（#276） |
| `calibration` | `uncalibrated` / `calibrated` / `review` / `invalid` |
| `plays`, `likes` | プレイ数（`post_stats.plays`。遊ばれた回数で、ゲームページの単発プレイも入る。`scoring.md` A.13）と、`likes` を `post_id` で数えた件数。#307 より前は分布の件数（`post_stats.n`）だった |
| `calibration_remaining` | 校正までの残りプレイ数（`uncalibrated` のとき）。分布が校正に要る件数に届くまでの残りで、5 − `n`（0 未満にはしない）。0 でも、検査に当たる分布（全部同じ点など。`scoring.md` A.7）の間は `uncalibrated` のまま |
| `author_score` | 作者の点（`scoring.md` A.12）。無ければ `null`。`draft` で `null` の間は公開できない |
| `restricted_reason` | `restricted` のときだけ。通報カテゴリの集計（`moderation.md` A.4）。`{category: count}`。`resolution = dismissed` の通報は数えない（B.9） |
| `published_at`, `updated_at` | ISO 8601 |

### `unpublish_game`

| 入力 | 規則 |
| --- | --- |
| `post_id` | string。振る舞いは `moderation.md` A.2 の `unpublish` の行（`limited` / `public` → `unpublished`、`draft` / `unpublished` は何もせず成功、`removed` は `invalid_state`、他人は `not_found`） |

出力は `{post_id, status}`。`posts.updated_at` は変えない（内容の更新ではなく、下書きの自動削除の基準なので）。

KV（`security.md` A.5）は状態が変わらなかったときも書き直す。KV に書けなかったら `storage_failed` を返す（DB は既に `unpublished`。呼び直すと KV だけ書き直す）。古い `ok` を残したまま成功にしない。

### リソース `gf://guide`

`game-contract.md` の A 部（A.1〜A.14）の本文を `text/markdown` で返す。本文は `pnpm --filter @gamefeed/api gen:guide` がリポジトリから `apps/api/src/guide.gen.ts` に取り込み、コミットする。`game-contract.md` の A 部とずれていれば CI のテストが落ちる（B.9）。サーバの `version` と一緒に変わる。一覧（`resources/list`）に出す。

### リソース `gf://style/<id>`

画風カード（`game-contract.md` A.14）。`docs/styles/<id>.md` の本文を `text/markdown` で返す。`<id>` は A.14 の表にあるものだけで、1 枚ずつ一覧（`resources/list`）に出す。表にない `<id>` は、リソースが無いときの MCP のエラーを返す。本文の取り込みは `gf://guide` と同じ（`gen:guide` が `docs/styles/` も取り込み、ずれていれば CI のテストが落ちる）。A.14 の表の `id` と `docs/styles/` のファイルが 1 対 1 であることも同じテストが見る。

## A.4 説明文（AI が読む。暫定）

ツールの `description` は規約の要約と手順で、AI がこれだけを読んで正しく動けるように書く。`gf://guide` を読まずに投稿されたゲームは静的検査で落ちるので、説明文の最初に読む指示を置く。

`publish_game`:

> GameFeed にミクロゲームを投稿する。先にリソース `gf://guide` を読み、その規約（1 ファイルの HTML、`gf:*` メタ、`GF` SDK、使えない API）に沿って HTML を書くこと。絵は、規約の「絵と画風カード」の表に題材に合う画風があれば、そのカード `gf://style/<id>` を読んでから描く。カードは参考で、合う画風が無ければ自分で作る。
> 初回は下書きになり、`post_id` と試遊 URL が返る。作者に試遊 URL を開いて遊んでもらい、「診断をコピー」で貼られた文に従って直す。直したら同じ `post_id` を渡して再投稿する（内容が置き換わる）。
> `rejected` で返ったら `errors[].fix` のとおりに直して再投稿する。`warnings` は通るが、作者に伝える。
> 公開できるのは、作者が試遊 URL で、速度を変えずに最後まで遊んだ後だけ。その前に `publish: true` を付けると `not_played` で断られ、何も保存されない。最初の投稿では付けない。作者が遊び終えて公開を望んだら、同じ `html` と `post_id` に `publish: true` を付けて呼ぶ。HTML を直したら、作者に遊び直してもらう。公開後は内容を変えられない。直すなら新しい下書きにする。
> 投稿は GameFeed 上でのリミックス（改変と再投稿、元作者の表示つき）を許諾したものとして扱う。作者に伝えておくこと。

`list_my_games`:

> 自分の投稿の一覧。状態（下書き・公開・制限中など）、プレイ数、いいね、校正までの残り、作者の点（`author_score`。下書きで `null` なら、まだ公開できない）を返す。`trial_url` は試遊ページで、公開後も作者が開いて遊び直せる（速度を変えずに最後まで遊ぶと、作者の点が置き換わる）。「エンドレスに入りました」は `calibration: calibrated` で分かる。制限中なら理由（通報カテゴリ）が付く。

`unpublish_game`:

> 公開した投稿を非公開にする。取り消せる（作者がサイトで再公開できる）。削除ではない。

`gf://guide`:

> GameFeed のミクロゲーム規約。`publish_game` を呼ぶ前に読む。

`gf://style/<id>`（カードごと。「どんな絵か」は `game-contract.md` A.14 の表の文）:

> 画風カード「<画風>」。<どんな絵か>。配色・決まり・描き方のコード。カードは参考で、題材に合うときに、絵を描く前に読む。

説明文の文面は暫定で、AI の挙動を見て直す。変えるときは `product.md` 9 の流れ（下書き → 試遊 → 公開）を変えない。

## A.5 `users` 行の作成と `handle`

#42 の 1。Better Auth のユーザーは `auth_user` に入り、`users`（`handle`、`trust_score`、`status`）は別の行（`data-model.md` A.3）。

| 項目 | 規則 |
| --- | --- |
| いつ | ツールの呼び出し（3 本すべて）と「作る」ページのログイン後の最初のリクエストで、`ensureUser(id)` を同じトランザクションの先頭で呼ぶ。`INSERT … ON CONFLICT (id) DO NOTHING` |
| 初期値 | `trust_score = TRUST_INITIAL`（10）、`status = active` |
| `handle` | `auth_user.name` を slug 化: NFKC 正規化 → 小文字 → `a-z0-9` 以外を `-` に → 連続する `-` を 1 つに → 前後の `-` を除く → 3〜20 文字に切る。衝突したら `-2`, `-3`, … を付ける（20 文字を超えるなら元を縮める）。3 文字未満・空（記号だけ、非ラテン文字だけ）なら `user-<id の末尾 6 文字（小文字）>` |
| 変更 | Phase 2（「作る」ページで変更。一意制約はそのまま） |
| 表示 | `handle` は成績表・系譜表示・運営画面で使う。`auth_user.name` と `email` は公開しない |

`users` 行がないユーザーは投稿を持たない。既存の `auth_user`（PoC でログインしたオーナー）は最初のツール呼び出しで行ができる。

## A.6 `publish_game` の処理順

1 トランザクション（`db.transaction`）で 2〜10 を行い、11〜12 はコミット後。

1. トークンから `sub` を取り、`ensureUser`（A.5）。`users` を `FOR SHARE` し、`status` が `active` でなければ error（`banned` → 401、`post_restricted` → `post_restricted`）
2. `post_id` があれば、自分の投稿であることを確かめる。他人・存在しない → `not_found`
3. `game_hash = sha256(html)` を計算し、対象の投稿を決めて A.7 の表を引く。対象は、`post_id` があればその投稿、なければ自分の投稿のうち同じ `game_hash` を持つもの。表の結果が「返す」なら、上限も静的検査も通さずにその投稿を返す（コミットして 11 へ。8 を通らないので公開しない）。`invalid_state` ならそこで終わる。「置き換え」「新規」なら 4 へ進む
4. `post_id` がなければ、上限を見る: 自分の `draft` が 10 件 → `limit`（`reason: drafts`）。当日の新規下書きが `PUBLISH_LIMIT_NEW` / `PUBLISH_LIMIT`（`moderation.md` A.5）→ `limit`（`reason: rate`）。置き換えは数えない。「当日」は JST の 0 時で区切り、`posts.created_at` が当日の自分の行を状態を問わず数える（B.8）
5. 静的検査（`game-contract.md` A.11）。拒否が 1 つでもあれば `rejected`（`errors[]` に `code`, `message`, `fix`, `line?`）。何も書かない
6. `games` に `ON CONFLICT (hash) DO NOTHING` で入れる（`meta` は検査結果、`stored_at` は NULL）
7. `post_id` あり: `posts.game_hash`, `title`, `prompt`, `updated_at` を更新。`game_hash` が変わるなら `author_score` と `author_played_at` を NULL にする（`scoring.md` A.12）。なし: `posts` を `draft` で挿入（`tree_id` は新規。`parent_id` は NULL。リミックスは Phase 2）
8. `publish: true` なら公開: 7 の後の `author_score` が NULL なら `not_played` で、トランザクションごと取り消す（何も書かない。下書きの作成も置き換えも残らない。B.10）。非 NULL なら `trust_score` で `limited` / `public` を決め（`moderation.md` A.2）、`published_at` を入れる。サムネは公開後のジョブが作る（A.9）
9. `warnings` を組み立てる
10. コミット
11. `games.stored_at` が NULL なら HTML を R2 に置き（A.8）、成功したら `stored_at` を入れる。失敗したら `storage_failed`（12 を書かない）
12. KV `serve:<post_id>` を書く（`security.md` A.5）。`stored_at` が NULL の間は書かない。投稿ごとに直列化し、書く時点で DB に確定している状態を読み直して書く（並行する `unpublish_game` の `no` を古い `ok` で上書きしない）。失敗は 3 回までリトライし、それでも書けなければ `storage_failed`

6 と 11 の順（DB → R2）は、R2 にあって DB にないものを作らないため。R2 の成否は「この呼び出しが行を挿入したか」ではなく `stored_at` で判定するので、11 が失敗した後に同じ入力を呼び直すと 3 で同じ投稿に戻り、11 だけやり直す。`post_id` と `publish: true` を付けた呼び出しでも同じで、呼び直しの時点で投稿は公開済みだが内容が同じなので、3 はその投稿を返す（#97）。12 が失敗したときも同じで、呼び直しは KV だけ書き直す（同一内容で戻ったときも 12 は毎回行う）。12 の失敗を成功として返さないのは、KV に無い投稿は試遊も配信もできず、呼び出し側に再試行のきっかけがないため（#95 のレビュー）。日次の突き合わせは `stored_at` が NULL のまま 1 時間以上経った `games` を再アップロードする。

## A.7 同一内容

#42 の 3。`games` は HTML のハッシュで重複排除される。

対象の投稿は、`post_id` があればその投稿。なければ、自分の投稿のうち同じ `game_hash` を持つもの（「同一内容で見つけた投稿」）。どちらもなければ対象なし。対象が決まった後の規則は下の表 1 つで、`post_id` の有無で分かれるのは `draft` の行だけ。

| 対象の決め方 | 対象の状態 | `html` | 結果 |
| --- | --- | --- | --- |
| 対象なし | — | — | 新規。A.6 の 4 へ |
| `post_id` | `draft` | 問わない | 置き換え。A.6 の 4 へ（上限は見ない）。`publish: true` なら公開する（作者の点の記録が要る。`html` が今の内容と違えば記録は消えるので `not_played`。A.6 の 8） |
| 同一内容で見つけた | `draft` | 同じ | 返す。新しい行を作らず、その下書きの `title` / `prompt` を更新する。省略された項目も既定値（`<title>` / 空）で上書きする。`publish: true` が付いていても公開しない（`status: draft` のまま返る。公開するには `post_id` を付けて呼ぶ）。上限と当日の件数は消費しない |
| どちらでも | `limited` / `public` / `unpublished`（`restricted` を含む） | 同じ | 返す。何も変えない（`title` / `prompt` も。公開後は不変）。`status` と `title` はその投稿のもの。`publish: true` が付いていても何もしない（`unpublished` を再公開しない） |
| `post_id` | `limited` / `public` / `unpublished`（`restricted` を含む） | 違う | `invalid_state`（公開後は内容を変えられない） |
| どちらでも | `removed` | 問わない | `invalid_state`（運営が消した投稿を置き換えさせない、消した内容を再投稿させない） |

| 補足 | 規則 |
| --- | --- |
| 自分の投稿の複数が同じ `game_hash` を持つ（置き換えは他の投稿との重複を見ないので起こりうる）ときの、同一内容で見つけた投稿 | `removed` が 1 つでもあれば `invalid_state`。なければ `updated_at` が最も新しい投稿 |
| 他人の投稿と同じ `game_hash` | 気にしない（`games` の行を共有するだけ。`data-model.md` B.1） |

表は「対象の状態 × `html` が同じか × `post_id` の有無」の全組み合わせを尽くす。実装は `packages/domain` の純粋関数 1 つにし、`verification/Publish.tla` の `Tx` と対応させる（G1〜G8）。

同一内容の確認は上限と静的検査より先（A.6 の 3）。上限に達していても、同じ内容の再送は既存の投稿に戻るだけで新しい行を作らない。

## A.8 保存

#42 の 4。

| 項目 | 規則 |
| --- | --- |
| 保存先 | Cloudflare R2 `gamefeed-games`、キー `games/{hash}.html`（`data-model.md` A.6） |
| 書き方 | S3 互換 API に SigV4 で `PutObject` だけ。AWS SDK は入れない（B.4）。`Content-Type: text/html; charset=utf-8`、`If-None-Match: *` は付けない（同じ内容の上書きは無害） |
| 環境変数 | `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_ENDPOINT`（`https://<account_id>.r2.cloudflarestorage.com`）, `R2_BUCKET`。KV（`security.md` A.5）は `CLOUDFLARE_API_TOKEN`（Workers KV Storage の Edit だけ）, `CLOUDFLARE_ACCOUNT_ID`, `KV_NAMESPACE_ID`。Vercel と GitHub Secrets にだけ置く |
| テスト | fake のストレージ（メモリ）で回す。R2 への実書き込みは plan#2 の配信と合わせて手動（manual） |
| 読む側 | 配信 Worker は R2 バインディングで読む（`security.md` A.5）。API は読まない |

## A.9 URL

| URL | 誰が | 内容 |
| --- | --- | --- |
| `<app-origin>/draft/<post_id>` | 作者（ログイン要） | 試遊ページ。Host が `GET /api/posts/{id}/play-token` で試遊トークンを取り、`<games-origin>/p/<post_id>/?t=…` を iframe に入れる（`security.md` A.5）。デバッグ表示・「診断をコピー」・「公開」ボタン（`product.md` 9）。公開後（`limited` / `public`）の自分の投稿でも開け、そのときはトークンなしで読み込む（`run.md` A.12）。公開後かどうかは `play-token` の応答の `status` で分かる（`security.md` A.5）。作者でなければ「この下書きは開けません」 |
| `<app-origin>/g/<post_id>` | 誰でも | ゲームページ（`run.md` A.14）。`limited` / `public` 以外は `not_found` |
| `<app-origin>/me` | 誰でも（一覧と操作はログイン要） | 「作る」ページ（A.13）。つなぎ方（接続プロンプト）、自分の投稿一覧（`list_my_games` と同じ内容）、共有、再公開・非公開・下書きの削除 |

`publish_game` が返す `url` は `draft` なら試遊ページ、公開後はゲームページ。配信オリジンの URL は返さない（B.5）。

公開後の静止サムネは公開直後のジョブが決定論ハーネスを入力なしで 1 回実行して作り（`scoring.md`、`data-model.md` の `thumb_key`）、できるまでゲームページは「？」の枠を出す。`thumb_key` が入るまで新作枠に入らない（`post_eligibility`）。固まる・例外で止まる・`GF.timeLimit` を過ぎても終わらないゲームは、このジョブが `thumb_key` を入れずに `calibration = invalid` にして運営のキューに出す。`GF.end()` を呼ばず制限時間で終わるのは正常（`game-contract.md` A.4）。プレビュー動画は作者以外の最初の結果から作る（`product.md` 8、`posts.preview_key`）。`publish_game` の応答はジョブを待たない。

ジョブは GitHub Actions の定期実行（10 分ごと、暫定）で、公開から新作枠に入るまで最大 10 分ほどかかる。実行チェックは公開の後に行い、公開そのものは拒否しない（`scoring.md` A.10。#248）。`invalid` になった投稿はランに出ないが、ゲームページでは遊べる。サムネの画像は `GET /api/posts/{id}/thumb` で配る（見える投稿だけ。`thumb_key` が NULL か目印 `manual` の間は `not_found` で、ゲームページは「？」の枠を出す）。

## A.10 エラー

ツールの失敗は MCP の `isError: true` で、`structuredContent` に `{code, message, errors?, reason?}`。`message` は日本語で、AI がそのまま作者に見せられる文。

| `code` | HTTP 相当 | いつ | AI がすること |
| --- | --- | --- | --- |
| `rejected` | 422 | 静的検査の拒否。`errors[]` に `code`, `message`, `fix`, `line?` | `fix` のとおり直して同じ `post_id` で再投稿 |
| `not_found` | 404 | `post_id` が自分の投稿でない（存在を漏らさない） | 作者に確認 |
| `invalid_state` | 409 | `post_id` の投稿が公開後で `html` が違う、`post_id` の投稿が `removed`、`removed` の内容の再投稿、`unpublish_game` に `removed` | 新しい下書きとして出す |
| `not_played` | 409 | `publish: true` で、対象に今の内容での作者の点の記録が無い（新規、内容の置き換え、まだ遊んでいない下書き） | `publish` を付けずに投稿し、作者に試遊 URL で速度を変えずに最後まで遊んでもらう。その後、同じ `html` と `post_id` に `publish: true` を付けて呼ぶ |
| `limit` | 429 | `reason: drafts`（10 件）/ `rate`（当日の件数） | 作者に伝える。`drafts` なら不要な下書きを「作る」ページで消してもらう |
| `post_restricted` | 403 | `users.status = post_restricted` | 作者に伝える（運営に連絡） |
| `storage_failed` | 503 | R2 または KV への書き込み失敗（`publish_game`）、KV への書き込み失敗（`unpublish_game`） | 同じ入力でもう一度呼ぶ |
| `not_configured` | 503 | 環境変数不足 | 作者に伝える |
| `invalid` | 400 | 入力の型・長さ違反 | 直す |

認証の失敗（401）はツールの外で起き、MCP の HTTP 応答として返る。

## A.11 ライセンスとリミックス

| 項目 | 規則 |
| --- | --- |
| 許諾 | 投稿は投稿時点で「GameFeed 上でのリミックス（改変と再投稿）を無条件に許諾する」。CC BY 4.0 相当。派生は元作者の表示（系譜表示、`data-model.md` の `parent_id`）を伴う。元が `removed` / `unpublished` になっても派生は残る（`moderation.md` A.3 の系譜表示） |
| 同意 | 説明文（A.4）に書き、AI が作者に伝える。「作る」ページの接続プロンプトの横にも書く |
| リミックス | Phase 2。`fork_game(post_id) → {html, title, prompt, fork_token}` と `publish_game` の `fork_token` を予約する。`fork_token` を伴わない `parent_id` は信用しない（旧 9.1）。MVP の `publish_game` は `parent_id` を受けない |
| 運営の操作・削除 | ツールに含めない。Muse のカスタムコネクタはツール単位の許可を持たないため、取り消せない操作は入れない（B.1） |

## A.12 検査する性質

| ID | 性質 | 担保 |
| --- | --- | --- |
| C1 | ツール 3 本と、リソース `gf://guide` と `game-contract.md` A.14 の表の画風カードだけが `tools/list` / `resources/list` に出る | R-mc.A3-1 |
| C2 | `publish_game` は静的検査の拒否で何も書かない（`games` / `posts` / R2 / KV） | A.6 の 4、R-9-3 |
| C3 | 同じ入力を 2 回呼んでも投稿は 1 つで、2 回目は投稿の状態と内容を変えず、同じ出力を返す（`post_id` の有無を問わない。1 回目が `storage_failed` でも）。上限を消費しない | A.7、R-mc.A7-1、`verification/Publish.tla` G1・G7・G8 |
| C4 | `publish: true` の結果は `trust_score` で `limited` / `public`（`moderation.md` A.2） | R-mo.A2-1 |
| C5 | 初回のツール呼び出しで `users` 行ができ、`handle` が一意 | R-mc.A5-1 |
| C6 | 他人の `post_id` は `not_found` で、存在しない ID と同じ応答 | R-mc.A10-1 |
| C7 | DB にあって R2 にないゲーム（`stored_at` NULL）は配信されない（KV を書かない） | A.6 の 11〜12、R-mc.A6-1 |
| C8 | `publish: true` は、対象の今の内容に作者の点の記録が無ければ、何も書かずに `not_played`。`draft` から出た投稿の `author_score` は非 NULL | A.6 の 7〜8、R-mc.A6-2 |

---

## A.13 「作る」ページ（`/me`）

作る側のループ（`product.md` 9）の入口（1 の接続）と戻り先（5 の一覧）。1 枚のページで、ログインの前後で中身を替える（#300）。成績表・ゲームページ・表紙の「ゲームをつくる」はここへ来る（`run.md` A.11）。

**ログイン前**（初めて来た人。遊んで「自分も作りたい」と思った人はまだログインしていない）

1. 見出し「ゲームをつくる」と、ひとこと「つくるのは、あなたの AI。つなぐと、頼むだけで数秒のゲームが放送できます。」
2. **つなぎ方**（接続プロンプト。文面は暫定）。流れの 3 つ（AI につなぐ → AI に頼んで、遊んで確かめる → 公開する）を STEP 1〜3 のカードにし、下の中身をその中に入れる（2026-12-15、オーナー、#356。それまでは流れを 3 行で書き、つなぎ方を別の箱にしていた）: つなぎ方は STEP 1、最初に頼む文は STEP 2、STEP 3 は「遊んでよければ、AI に「公開して」と頼む。数分で「放送中」になります。」
   - STEP 1 のいちばん上に、AI の切り替え（Muse / Claude）。STEP 1 の中身と、STEP 1・2 の「開く」の行き先がこれで替わる（#373。それまでは URL の下にあった）
   - STEP 1、Muse: つなぐのも会話で頼む（Muse には、コネクタを足す設定が無い。`docs/manual-tests/muse-connect.md` の MC-1）。頼む文「`<app-origin>/api/mcp` の MCP サーバー（GameFeed）につなぐカスタムコネクタを作って。」、「Muse で開く」（下）、「文をコピー」、ひとこと「文が入った Muse が開きます。送ると、Muse がコネクタを作ります。ブラウザが開いたら、Google でログインして「許可する」」
   - STEP 1、Claude: コネクタの URL（`<app-origin>/api/mcp`）と「コピー」、手順 2 行（claude.ai の 設定 → コネクタ →「カスタムコネクタを追加」に URL を貼る。「接続」→ Google でログインして「許可する」。MC-3 と同じ）
   - STEP 2: 最初に頼む文「GameFeed に投稿する、数秒で終わるミクロゲームを作って。まず下書きで投稿して、試遊の URL を教えて」、「<AI> で開く」、「文をコピー」、ひとこと「文が入った <AI> が開きます。送ると、AI が試遊のリンクをくれます」
   - **「<AI> で開く」**（#373）: 文が入力欄に入った AI を、新しいタブで開くリンク。Muse は `https://muse.ai/?prompt=<文>`、Claude は `https://claude.ai/new?q=<文>`（文は `encodeURIComponent`）。送信はされない（作る人が確かめて、直してから送る）。「開く」を黄色いボタンにし、「文をコピー」は文字のリンクに下げる。Claude の STEP 1 の「コピー」は白い枠のボタン。どちらの形も AI の側の公式の約束ではない（2026-12-20 に iPhone の Safari でオーナーが確かめた形）ので、「文をコピー」は必ず残す
   - 同意の説明（A.11 の許諾）をこの横に書く
3. 「ログイン」（もう投稿した人が一覧を見るため）

ログイン前でもつなぎ方は全部見せる。初めての人のログインは、AI がコネクタをつなぐ途中でブラウザに開く（`product.md` 9 の 1）ので、ここで先にログインを求めると 1 歩増える。

**ログイン後**

1. **自分のゲーム一覧**。見出しは「あなたのゲーム」と本数（「4 本」）。`GET /api/me/games`（下）を読む。`updated_at` の降順、最大 50 件。1 本を 1 枚のカードにし（#356）、サムネ、状態の札、題、プレイ数、いいね数を出す。状態の言葉は、`draft`「下書き」、`limited` / `public`「放送中」、`unpublished`「非公開」、`restricted`「制限中」、`removed`「削除済み」（#356 で決めた。それまで「放送中」のほかは暫定）。プレイ数といいね数は、公開している行は印（再生・ハート）と数、`unpublished` は「n 回あそばれた」、`draft` には出さない。サムネはカードの左に出す（2026-12-13、オーナー、#352）: 公開している行（`limited` / `public`）で `thumb` が true のときは静止サムネ（`GET /api/posts/{id}/thumb`。A.9）、それ以外（下書き、公開の直後、非公開、制限中、削除済み）は「？」の枠（ゲームページの「？」と同じ意味）。決めるのは投稿状態と `thumb` だけで、校正状態は見ない: 公開直後のチェックで `invalid` になった行は絵が作られないので「？」、絵ができた後で `invalid` になった行（結果がたまってから。`scoring.md` A.7）は絵を出す。公開している行（`limited` / `public`）の状態の言葉は「放送中」（見た目は `host-design.md` のチャンネル。2026-12-11、#321。それまでの案は「公開中」。ほかの状態の言葉は暫定）。状態ごとに次を足す
   - `draft`: 作者の点が無ければ「遊んで確かめると公開できます」
   - 公開後で静止サムネがまだ無く（`thumb` が false）、校正状態が `uncalibrated`:「準備中（数分）」。できたら「共有できます」（公開の直後は絵が「？」なので、送ってよい合図にする。#307 の d）
   - `invalid`（公開直後のチェックで、固まる・例外で止まると分かった。A.9）:「エンドレスには出ません（ゲームページでは遊べます）。直すなら新しい下書きで」。このときサムネはずっと無いので、「準備中」を出し続けない
   - `review`:「運営が確認しています」
   - `uncalibrated`: 校正までの残り。5 目盛りのメーター（点いている数は 5 − `calibration_remaining`）と「エンドレスに入るまで あと n 回」（#356）。残りが 0（件数は足りたが、分布の検査にまだ通っていない。A.3）のときは、メーターを全部点け、文を「もう少し遊ばれるとエンドレスに入ります」にする（「あと 0 回」とは書かない）
   - `calibrated`:「エンドレスに入りました」の印。印を出すだけで、新しく知らせる仕組みは作らない（`product.md` 9 の「通知は「作る」ページと `list_my_games` の戻り値だけ」）
   - `restricted`: 理由（通報カテゴリの集計）。「通報: 動作しない 2 件、…」。カテゴリの言葉はゲームページの通報と同じ。集計が空なら「運営が制限しています」
   - `removed`:「運営が削除しました」
2. **行を押す**と、`draft` は試遊ページ、`limited` / `public` はゲームページ（分布とプレイ数がある）。ほかの状態は押せない
3. **行ごとの操作**。主な操作 1 つを黄色いボタンにし、ほかは文字のリンクに下げる（#356）: 公開している行は「共有する」、`draft` は「遊んで確かめる」、`unpublished` は「再公開」。「再公開」だけは黄色にせず、白い枠のボタンにする（承認した案のとおり。非公開のカードは全体を抑えてあり、放送中のカードより目立たせない。#360）
   - 「遊んで確かめる」: `draft`。試遊ページ（行を押すのと同じ行き先。#356 で足した）
   - 「共有する」: `limited` / `public`。X のマークと「共有する」（動きは `run.md` A.11 と同じ）。リンクは `/g/<post_id>`、文面は「<題> をつくりました。→」
   - 「遊び直す」: `limited` / `public`。試遊ページ（`trial_url`）
   - 「非公開にする」: `limited` / `public`
   - 「再公開」: `unpublished`
   - 「削除」: `draft` だけ。確かめを 1 回挟む（取り消せない）
4. 一覧の下に、赤い帯「もう 1 本つくる　つなぎ方を開く」と「ログアウト」。帯を押すと、その場でログイン前の 2（つなぎ方）を開く（もう一度押すと畳む）。2 本目を作る人と、2 台目の AI につなぐ人のため。一覧がある人には、つなぎ方を畳んでおく（#356。それまでは一覧の下にいつも出していた。一覧が主役のページで、つなぎ方が毎回同じ長さで付くのを避ける）
5. 投稿が 1 件も無い人には、一覧の代わりにログイン前の 1・2 を出す

**操作**（どれも Cookie のセッション。ログインしていなければ 401 `unauthorized`。`banned` の利用者は 403 `banned`、`not_found` は 404、`invalid_state` は 409、`storage_failed` は 503（#346）。`users` 行は A.5 のとおり最初のリクエストで作る）

| 操作 | 内容 |
| --- | --- |
| `GET /api/me/games` | `{games: [...]}`。1 件は `list_my_games`（A.3）と同じ項目に、`thumb`（静止サムネがあるか）を足したもの。`no-store` |
| `POST /api/posts/{id}/unpublish` | `unpublish_game`（A.3）と同じ処理・同じ応答 |
| `POST /api/posts/{id}/republish` | `unpublished` → `limited` / `public`（`moderation.md` A.2 の再公開の行）。応答は `{post_id, status}`。`unpublished` 以外は `invalid_state`、他人の投稿は `not_found`。KV に書けなければ `unpublished` に戻して `storage_failed`（`unpublished` 以外は `invalid_state` なので、DB だけ公開に進めたままにすると呼び直せない。#346）。投稿制限中（`post_restricted`）の利用者も再公開できる（`moderation.md` A.5 が止めるのは新規の `publish_game`） |
| `DELETE /api/posts/{id}` | `draft` を消す（`moderation.md` A.2 の「`draft` の削除」）。応答は 204。`draft` 以外は `invalid_state`、他人の投稿は `not_found`。配信（KV）を止めてから行を消し、試遊の入力ログも消す。KV に書けない・入力ログを消せないときは `storage_failed` で、下書きは残る（作者は直前に試遊トークン（10 分有効）を受け取っていることがあるので、配信を止められないまま行だけ消さない。#346） |

状態を変える操作は `POST` と `DELETE` だけにする（セッション Cookie は `SameSite=Lax` なので、ほかのサイトからの呼び出しには付かない。`security.md` A.8）。

貼り付け投稿フォーム（`plan.md` #16。カスタムコネクタを使えない AI の人の受け皿）は、このページには置かない。作るときに置き場所を決める。

# B. 解説（規則の理由と却下した案）

## B.1 ツールを 3 本に絞る理由

旧 9.1 は `fork_game` / `search_assets` / `get_game` を含む 5 本だった。MVP にアセットとリミックスはない（`game-contract.md` A.6、`product.md` 10）ので、残るのは投稿・一覧・非公開の 3 本。削除を入れないのは、Muse のカスタムコネクタがツール単位の許可を持たず、AI が誤って呼んでも止められないから。`unpublish_game` は可逆（`moderation.md` B.3）なので入れてよい。

## B.2 `users` 行を初回のツール呼び出しで作る理由

Better Auth の `databaseHooks.user.create.after` で作る案は、PoC で既にログインしたアカウント（`auth_user` だけある）の救済が別途要る。ツールと「作る」ページの入口で `ensureUser` を呼べば、既存も新規も同じ経路で行ができ、`users` を読む処理の前に必ず存在する。`handle` を `auth_user.name` から作るのは、ユーザーに入力させる画面を MVP で作らないため。

## B.3 同一内容の規則

AI は同じ HTML を 2 回送ることがある（再試行、`post_id` を忘れた、会話が切れて再開した）。そのたびに下書きが増えると I11 の 10 件をすぐ食い潰す。`games` がハッシュで重複排除されるので、同じユーザーの同じ内容は同じ投稿とみなすのが自然。公開済みの投稿と同じ内容が来たときに新しい下書きを作らないのは、「同じゲームが 2 本一覧に並ぶ」状態を作らないため。別の投稿として出したいなら 1 バイトでも変える（`gf:target` でもよい）。

同一内容の下書きに戻ったとき `publish: true` を無視するのは、「同じ内容の再送は既存の投稿に戻るだけ」という規則を 1 つに保つため（#91）。戻った先で公開まで進める案は、AI が `post_id` を忘れた「公開して」が 1 往復減るが、再試行のつもりの再送が公開（取り消せない不変化）を起こしうるので採らない。応答が `status: draft` なので、AI は `post_id` を付けて呼び直せる。省略された `title` / `prompt` を既定値で上書きするのは、入力の規則をそのまま適用すれば同じ呼び出しの再試行が冪等になるため。渡された項目だけ更新する案は、同じ入力でも前の状態によって結果が変わる。

`post_id` の投稿が公開後でも、内容が同じなら拒まずに返す（#97）。守りたいのは「公開後は内容を変えない」（`data-model.md` I10）で、禁じるのは内容を変える要求だけでよい。以前の規則は「`post_id` の投稿が `draft` でなければ `invalid_state`」で、状態を見ていた。`publish: true` は成功すると自分の事前条件（`draft`）を消すので、11 / 12 が失敗した後の「同じ入力でもう一度呼ぶ」（A.10）が `invalid_state` になり、投稿は公開済みなのに R2 / KV に届かないまま残った（`verification/Publish_asis.cfg` の反例、4 手）。採らなかった案: (a) この場合だけを 2 の例外として足す。振る舞いは同じだが、`post_id` の有無で規則が 2 つに分かれたままになる。(b) `storage_failed` のとき AI に `post_id` を外して呼び直させる。サーバは変えずに済むが、呼び方を変える指示を AI が守ることに頼る。(c) 「同じ入力でもう一度呼ぶ」の約束をやめる。直す手段がなくなる。

出力に `reused`（同一内容の既存投稿を返したら `true`）を持たない（#97）。出力のうちこれだけが結果の状態ではなく「今回の呼び出しで何が起きたか」で、同じ入力の呼び直しで `false` から `true` に変わる。サーバも web も読んでおらず、AI が次に何をするかは `status` で決まる（上の `status: draft`）。`reused` だけが手がかりだったのは、公開後の投稿に戻ったとき入力の `title` が反映されないことで、これは結果の `title` を返して分かるようにした。

## B.4 R2 に SDK なしで書く理由

必要なのは `PutObject` 1 つで、AWS SDK v3 はそれだけのために Vercel の関数サイズとコールドスタートを増やす。SigV4 は 100 行で書ける。読む側は Worker のバインディングで、S3 API を使わない。

## B.5 試遊 URL が Host のページである理由

配信オリジンの URL（`<games-origin>/p/<post_id>/?t=…`）を AI に返すと、トークンが会話ログに残り、10 分の失効までの間だけとはいえ AI クライアントの履歴に鍵が置かれる。Host の試遊ページなら作者のログインが要り、トークンは Host がその場で取る。デバッグ表示と「診断をコピー」も Host のページにしか置けない。

## B.6 stateless にする理由

Vercel の関数は呼び出しごとに別のインスタンスで動きうる。MCP のセッション ID を持つと、その対応表を外に置く必要が出る。3 本のツールはどれも 1 呼び出しで完結し、状態は DB にしかないので、セッションなしで困らない。

## B.7 `theme_id` を受けない理由

旧 9.1 は `theme_id`（省略時はお題「フリー」）を受けていた。新しい `product.md` ではお題は運営が公開済みの投稿から 10 本を選ぶもので、作者が応募するものではない（`product.md` 8、`data-model.md` の `theme_posts`）。エンドレスは `theme_id` が NULL のランなので、投稿側にお題の列はない。

## B.8 上限の数え方、当日の境界、文字数

#91。「当日」を JST の 0 時で区切るのは、対象が日本の大学生で、デイリーのお題（`run.md` A.2）と同じ境界にすると「今日」の意味が 1 つで済むため。UTC の 0 時は JST の朝 9 時に枠が戻ることになり、直近 24 時間の移動窓は「いつ戻るか」を作者に説明しにくい。

件数を `posts.created_at` で数えるのは、新しい表も列も要らないため。置き換えは行が増えないので自然に数えない。穴は、下書きを消すと行が消えて枠が戻ること（未解決）。

`title` を省略して `<title>` が 40 文字を超えるときに切り詰めないのは、黙って変えた題が一覧に並ぶより、AI に短い題を渡させる方が作者の意図に合うため。`<title>` 自体の長さは `game-contract.md` で縛らない（ゲーム内の表示は作者のもの）。文字数を書記素クラスタで数えるのは `gf:verb`（`game-contract.md` A.3）と揃えるため。

## B.9 `restricted_reason` の数え方と `gf://guide` の取り込み方

`restricted_reason` から `dismissed` を除くのは、運営が退けた通報を「制限の理由」として作者に見せると、直すべきでない点を直させてしまうため。`open` と `upheld` は数える（自動制限は `open` の重みで起きる）。

`gf://guide` をビルド時に取り込む案（esbuild のローダで `.md` を束ねる）は、Vercel のビルド・vitest・tsx の 3 つで同じ設定が要り、どれかで外れると本文が空のまま動く。生成物をコミットして CI で文書との一致を見れば、どの実行環境でも同じ本文になり、ずれは PR で見つかる。代わりに、`game-contract.md` の A 部を直す PR は `gen:guide` の実行が要る。

画風カードを `gf://guide` に含めず、1 枚ずつ別のリソースにする理由は `game-contract.md` B.13。ツール（`get_style` など）にしないのは、読むだけの物はリソースで足り、ツールを増やすとクライアントの許可の確認が 1 つ増えるため。リソースを読めないクライアントが出てきたら見直す。

## B.10 公開に作者の 1 プレイを求める理由（#254）

作者の点（`scoring.md` A.12）が、校正前のミスの線になる。無いまま公開すると線が引けない。加えて、人が 1 回最後まで遊べた事実が、固まらないこと・操作できることの証明になる。公開直後のジョブ（A.9）は入力なしの実行で、操作できるかは見ていない。ジョブは残し、公開後の保険とサムネイルに使う。

AI が MCP だけで投稿を完結できなくなるのは意図した変更（オーナー、2026-12-01）。遊んで確かめていないゲームが流れ込まない。

却下した案: 記録が無くても公開を通し、警告だけ返す（線が引けない投稿が残る）。`publish: true` で記録が無いとき、下書きの作成・置き換えだけ行って公開しない（応答が成功なので、AI が「公開した」と作者に伝えてしまう）。作者のプレイを公開の条件にしない（#254 より前の決定。`product.md` 8）。

---

## B.11 「作る」ページをログインの前後で 1 枚にする理由（#300）

2026-12-09 より前は、`/me` は「作者」が開く前提で、まだログインしていない人に何を見せるかが無かった。ところが作る側の入口に来るのは、遊んで「自分も作りたい」と思った、まだログインしていない人である（ユーザージャーニー ③ の 1 → 2）。

- 入口と戻り先を同じ URL にするのは、「ゲームをつくる」のリンク先を 1 つにするため。ログイン済みの人が押せば自分の一覧に、初めての人が押せばつなぎ方に着く
- ログイン前につなぎ方を全部見せるのは、ログインが AI の接続の途中で起きるから（先にログインさせると 1 歩増える）。却下した案: ログインしてからつなぎ方を見せる
- 「エンドレスに入りました」は行の印だけ。却下した案: 次に開いたときに 1 回だけ上に出す（既読の管理が要る。作る人が少ない今は、一覧を見れば足りる）
- つなぎ方は AI で違う（#373）。Muse は会話で頼むとコネクタを作る（コネクタを足す設定が無い）。Claude は設定からカスタムコネクタを追加して URL を入れる（`docs/manual-tests/muse-connect.md`）。だから Muse には頼む文を、Claude には URL と手順を置く。2026-12-09（#300）から #373 までは「Muse も Claude も設定から」と書いていて、Muse の人は無い設定を探すことになっていた
- 「<AI> で開く」（#373）は、コピーして、AI を開いて、貼る、の 3 手を 1 手にする。リンクの形は公式の約束ではなく、変わると AI のトップが開くだけで文が消えるので、「文をコピー」を残す。開くのは基本ブラウザ（Safari）の側で、アプリで使いたい人も「文をコピー」を使う。却下した案: Muse のつなぐ文と最初に頼む文を 1 通にまとめる（押すのは 1 回で済むが、途中にログインと同意が挟まり、止まった人がどこで止まったか分からない）。Web Share（共有シートから AI を選ぶ。選ぶ一手が増え、「文をコピー」があれば足りる）。自動で送信する形（頼む文を直せない。作る人が知らないうちに AI が動く）
- 「作る」ページの絵と並べ方（#356）は、キャンバス「GameFeed 主な画面」の「作る（ログイン前）」「作る（ログイン後）」をオーナーが承認したもの（2026-12-15）。最初の実装（#347）は、絵を描いて承認を受ける手順を飛ばしていた。却下した形: 一覧を罫線で区切った行にし、操作を同じ大きさの枠線のボタンで並べ、つなぎ方を一覧の下にいつも出す（どの操作が主か分からず、一覧よりつなぎ方の方が長くなる）
- 一覧の行のサムネ（#352）は、公開している行だけに絵を出す。却下した案: 非公開・制限中の行にも、作者本人にだけ絵を返す（今のサムネの配り方は「見える投稿だけ、匿名で、キャッシュできる」の 1 つで、本人だけに返す配り方を足すことになる。下書きにはそもそも絵が無いので、どのみち「？」の行は残る）

## 未解決

- 説明文（A.4）の文面。Muse と Claude で読み方が違えば直す
- `prompt` の上限（1000 文字）と `title` の上限（40 文字）。暫定
- 当日の件数は `posts.created_at` で数えるので、下書きを消すと枠が戻る（5 件作る → 消す → また 5 件）。「作る」ページの下書き削除を実装するときに、削除で戻らない数え方（`users` に日付と件数を持つ等）にするか決める
- `list_my_games` の 50 件。Phase 2 でページングを入れるか
- 公開直後のジョブ（決定論ハーネスの実行環境）。Vercel の関数ではブラウザを動かせないので、Cloudflare の Browser Rendering か別のワーカーになる。plan#2 で決める
- スコープを `games` の 1 つにしたが、CIMD で `scopes_supported` に何を出すか。`games` だけ
