# Host–Guest プロトコル（protocol）

2026-11-06 作成。前提は `docs/product.md` と `docs/game-contract.md`（SDK の API）。読む人は SDK と Host（ラン画面、試遊ページ、サーバの描画・検証ハーネス）の実装者。
節番号は `pr#3` のように参照する。A 部が規約、B 部が理由。

---

# A. 規約

## A.1 用語と前提

| 用語 | 意味 |
| --- | --- |
| Host | iframe を埋め込む側。ラン画面、下書きの試遊ページ、サーバの描画・検証ハーネス（headless Chromium）の 3 種類がある |
| Guest | iframe の中。ゲームの HTML と、配信時に注入された SDK |
| セッション | 1 つの `session_id` で表す、1 回のプレイまたは再生。Host が発行する |
| 論理フレーム | ゲームの時間の単位。60 フレーム = ゲーム内の 1 秒。実時間との対応は `speed` で変わる |
| 監視タイマー | Host が `start` 時に動かす壁時計のタイマー。満了でセッションを終える |

Host と Guest は `postMessage` だけで話す。Guest は不透明オリジン（`security.md`）なので、Host は `event.source` が自分の iframe の `contentWindow` と一致することで送り元を確かめ、`origin` は検査しない。Guest は `event.source === window.parent` を確かめる。

## A.2 ワイヤ形式

各メッセージは `{ "type": "...", ...ペイロード }` のフラットな JSON 1 つ。キーは snake_case。入れ子の `payload` は使わない。

- Guest は `ready` 以外のすべてのメッセージに `session_id` を載せる
- 受け取った側はスキーマで検証し、余計なキー・型違い・未知の `type` は**即セッション破棄**（Host は `destroy` を送って iframe を外す。Guest は以後すべて無視する）
- プロトコルのバージョンは `ready.sdk` で伝える。現在は `"2.2"`。`"2.1"` から `sfx`（A.3）を送り（#411）、`"2.2"` から `ready.bgm` を載せる（#418）。Host は自分が知らないメジャーを拒否する

## A.3 メッセージ一覧

Guest → Host:

| type | ペイロード | 送るとき |
| --- | --- | --- |
| `ready` | `sdk, title, verb, input, duration, bgm?` | SDK の初期化が終わった直後に 1 回。値は `game-contract.md` A.3 のメタ宣言。`bgm` は `game-contract.md` B.17 の 8 個のどれかで、宣言が無い・無い値のときはキーごと省く（#409。SDK は `"2.2"` から載せる。#418）。`target` は `gf:target` の廃止（#254、`game-contract.md` B.14）で外した |
| `log` | `session_id, from_frame, inputs` | 64 フレームごとと、`end` の直前。`inputs` は `[frame, kind, ...data]` の配列 |
| `end` | `session_id, score, frames` | ゲームが終わったとき 1 回。`score` は整数 0〜2³¹−1、`frames` は実行した tick の数（`time_limit` で終われば `time_limit`） |
| `error` | `session_id, message` | ゲームのコールバックで例外が出たとき 1 回。以後そのセッションでは何も送らない。`message` は `String(例外)` の先頭 500 文字（スタックトレースは入れない） |
| `sfx` | `session_id, name, pitch` | ゲームが `GF.sfx()` を呼んだとき（#389。SDK は `"2.1"` から送る。#411）。`name` は `game-contract.md` A.8 の 12 個のどれか、`pitch` は 0.5〜2 の数。鳴らすだけで、状態・点数・`log` に関わらない |

Host → Guest:

| type | ペイロード | 送るとき |
| --- | --- | --- |
| `init` | `session_id, seed, mode, time_limit, speed, inputs?` | セッションの準備。`mode` は `play` か `replay`。`replay` では `inputs` 必須。`speed` は 1.0〜1.5 |
| `start` | なし | フレームを進め始める |
| `pause` / `resume` | なし | 止める・再開する。フレームは進まない |
| `destroy` | なし | 破棄の予告。Guest は音を止める。直後に iframe が外される |

`log.inputs` の各要素:

| kind | 要素 |
| --- | --- |
| `tap` | `[frame, "tap", x, y]` |
| `hold` | `[frame, "hold", x, y, 1]` / `[frame, "hold", x, y, 0]` |
| `swipe` | `[frame, "swipe", x0, y0, x1, y1]` |
| `drag` | `[frame, "drag", x, y, 1]` / `[frame, "drag", x, y, 0]`。`x, y` は 1/256 に量子化 |

`stick` はログに現れない。SDK が `drag` 列から解釈する（`game-contract.md` A.4）。`tilt` は予約。

## A.4 セッションの流れ

1 セッションの一生。操作はゲームの中で完結し、Host に届くのは記録（`log`）と結果（`end`）だけ。

```mermaid
sequenceDiagram
    participant Finger as 指（DOM イベント）
    participant SDK as SDK（Guest）
    participant Game as ゲームのコード
    participant Host

    SDK->>Host: ready{sdk, title, verb, input, duration}
    Host->>SDK: init{session_id, seed, mode, time_limit, speed}
    SDK->>Game: onInit({seed, mode})
    Host->>SDK: start
    Note over Host: 監視タイマー開始
    SDK->>Game: onStart()

    loop 毎 tick（speed × 60 回/秒）
        Finger-->>SDK: pointer イベント
        Note over SDK: 次の tick のフレーム番号を付けて<br/>入力ログに積む
        SDK->>Game: onInput({frame, kind, data})
        SDK->>Game: onTick(frame)
        SDK->>Game: onDraw(alpha)（描画のタイミングで）
    end

    loop 64 フレームごと
        SDK->>Host: log{session_id, from_frame, inputs}
    end

    alt ゲームが GF.end() を呼ぶ / frame == time_limit
        SDK->>Host: log（最後の分）
        SDK->>Host: end{session_id, score, frames}
    else 監視タイマー満了（SDK が end を送れなかった）
        Note over Host: ENDED（via: timeout）
    end

    Host->>SDK: destroy
    Note over SDK: 音を止め、以後コールバックを呼ばない
```

- Host は `ready` を受け取るまで何も送らない。`ready` より前に届いた Host のメッセージを Guest が受け取ることはない
- `init` を受けた Guest は、そのセッションの状態を初期化し（`onInit`）、`start` を待つ。`start` の前にフレームは進まず、入力も記録しない
- `start` を受けた Guest は `onStart` を呼び、以後 `speed × 60` 回/秒で `onTick` を呼ぶ。描画は端末の `requestAnimationFrame` に合わせて `onDraw` を呼ぶ。遅れたときは 1 描画あたり最大 5 tick まで追いつき、それ以上は捨てずに次に持ち越す
- 端末が遅く tick が追いつかないときのために、SDK は壁時計も見る。`start` から `time_limit ÷ (60 × speed)` 秒が経過したら、フレームが `time_limit` に達していなくても `end` を送る（`frames < time_limit` になる）。これにより、動いてはいるが遅いゲームが監視タイマー（A.7）で満了になることはない。短縮されたセッションを校正の分布に入れるかは `scoring.md` で決める
- 入力は DOM イベントの時点で受け、**次の tick のフレーム番号**を付けてログに入れ、その tick の前に `onInput` へ渡す。最後の tick の後に届いた入力は `onInput` に渡らないので、`log` にも入れない
- `frame == time_limit` に達した tick の直後に、SDK は `GF.end()` と同じ処理（最後の `log` と `end`）を行う。ゲームが先に `GF.end()` を呼んでいれば、呼んだ tick の終わりに行い（`game-contract.md` A.4）、以後の tick は止める
- `end` は 1 セッションに 1 回。SDK は 2 回目以降の `GF.end()` を無視する

## A.5 Host の状態機械

状態は 7 つ。受理する組は次の表のとおりで、表にない組は捨てる（破棄はしない。スキーマ違反だけが破棄）。

| 状態 | 受理するもの | 遷移 |
| --- | --- | --- |
| LOADING | `ready` | → READY |
| READY | `init` | → INITED |
| INITED | `start` | → RUNNING（監視タイマー開始） |
| RUNNING | `pause` → PAUSED（タイマー停止・残り時間を保存）/ `log` / `end` → ENDED / `error` → ENDED / 監視タイマー満了 → ENDED | |
| PAUSED | `resume` → RUNNING（残り時間でタイマー再開）/ `log` / `end` → ENDED / `error` → ENDED | |
| ENDED | `init` → INITED | 同じ iframe の再利用（A.6） |
| DESTROYED | なし | |

`destroy` はどの状態からも DESTROYED へ遷移する（LOADING を含む）。

```mermaid
stateDiagram-v2
    [*] --> LOADING
    LOADING --> READY: ready
    READY --> INITED: init
    INITED --> RUNNING: start（監視タイマー開始）
    RUNNING --> PAUSED: pause（タイマー停止）
    PAUSED --> RUNNING: resume（残り時間で再開）
    RUNNING --> ENDED: end / error / タイマー満了
    PAUSED --> ENDED: end / error
    ENDED --> INITED: init（試遊ページとハーネスのみ）
    LOADING --> DESTROYED: destroy
    READY --> DESTROYED: destroy
    INITED --> DESTROYED: destroy
    RUNNING --> DESTROYED: destroy
    PAUSED --> DESTROYED: destroy
    ENDED --> DESTROYED: destroy
    DESTROYED --> [*]
```

`log` は RUNNING と PAUSED で受理するだけで状態を変えないので、図には描いていない。`sfx` も同じで、受理するのは play の RUNNING だけ（PAUSED では画面が隠れているので鳴らさない）。1 秒に 20 個（暫定）を超えた分は捨てる（#389）。

`session_id` の照合: `log` / `end` / `error` / `sfx` は現在の `session_id` と一致するものだけ受理する。一致しないものは捨てる（古いセッションの遅延到着）。

`end` の受理条件: RUNNING または PAUSED、`session_id` が一致、**かつ監視タイマーが満了していない**。PAUSED 中はタイマーが止まっているので、PAUSED で届いた `end` は常に受理される。

## A.6 iframe の再利用

ENDED から `init` で INITED に戻れる。使うのは下書きの試遊ページの「もう一回」と、サーバの描画・検証ハーネスだけ。ランでは Host が次のゲームへ進むので再利用しない（`run.md`）。

PAUSED からの `init` は認めない。やり直すなら `destroy` して作り直す。

## A.7 監視タイマーと終わり方

- 長さは `time_limit ÷ (60 × speed)` 秒 ＋ 1.5 秒。`start` で始まり、`pause` で止まり、`resume` で残り時間から再開する
- 満了したら Host は ENDED へ遷移し、結果は `via: timeout`。以後その `session_id` の `end` は捨てる
- `error` を受けたときも ENDED で、結果は `via: error`
- 満了と `error` の結果は `score` も `frames` も入力ログも持たない。結果は 4 種類の直和（`scoring.md` A.1。4 つ目はセッションが始まらなかった読み込みの skip）で、下の 2 つの帳簿はそこからの写像
- SDK は `time_limit` または壁時計（A.4）で必ず `end` を送るので、満了が起きるのはゲームが固まった（無限ループ）か、`end` の前に例外で止まったときだけ。遅いだけの端末では起きない

終わり方は 3 通りで、それぞれ記録の扱いが違う（`scoring.md`、`run.md`）。

| via | ゲームの集計（`scoring.md` A.4） | 遊ぶ側のラン |
| --- | --- | --- |
| `guest` | `score` が分布に入る | 偏差値に直して成績に入る |
| `timeout` | 失敗の数に入る（固まるゲームは失敗率で検出される） | `skip`。残機も成績も触らない（遊ぶ側のせいではない） |
| `error` | 同上 | 同上 |

## A.8 `speed`

- `init.speed` は 1.0 以上 1.5 以下の 1/8 刻み（1.0, 1.125, 1.25, 1.375, 1.5）。Host が決め、Guest は変えられない（値の決め方は `run.md` A.8）
- Guest は `speed × 60` 回/秒で `onTick` を呼ぶ。論理フレームの意味（`time_limit`、`frames`、ログの `frame`）は `speed` に依存しない
- `replay` では元のセッションと同じ `speed` を渡す。入力はフレーム番号で記録されているので、実時間の長さが違っても同じ結果になる
- Host は `end` を結果の述語（`scoring.md` A.2。`score` は整数 0〜2³¹−1、`frames` は整数 0〜`time_limit` で、走っていた時間に対して多すぎない）で確かめ、満たさない `end` は捨てる（状態は変わらず、監視タイマーが満了する）。値を直して受け取ることはしない。サーバも同じ関数を使うので、Host が受け取った `end` はサーバでも通る。サーバはランの合計で同じことを確かめる（`scoring.md` A.2）

## A.9 `log` の組み立て

- `from_frame` は厳密に増加する。Host は減る・重なる `log` を捨てる（ほかの条件に外れたメッセージと同じく、起きなかったこととして扱う。セッションに印は付けない）。入力ログが欠けた結果は、再実行（`scoring.md` A.3）で点数が合わなければ `rejected` になる
- `end` の直前の `log` で、`inputs` は `end.frames` までをすべて含む。Host は `end` 受理時に、`log` の最大フレームが `end.frames` を超えていないことを検査する
- Host は `log` を連結して 1 本の入力ログにし、`seed` と `speed` と一緒に保存する。これがリプレイの材料になる

## A.10 Guest の振る舞い（SDK が保証すること）

- `ready` の前に Host のメッセージは届かない前提だが、届いても捨てる
- `init` は READY / ENDED / RUNNING(replay) で受理する。RUNNING(play) 中に `init` が来ることはない（Host が送らない）。来たら捨てる
- `start` は INITED でだけ受理。`pause` は RUNNING でだけ、`resume` は PAUSED でだけ。それ以外は捨てる
- `destroy` を受けたら音を止め、以後すべてのコールバックを呼ばない
- コールバック（`onInit` / `onStart` / `onTick` / `onDraw` / `onInput`）で例外が出たら、最初の 1 回だけ `error` を送り、以後そのセッションでは何も送らない。`end` の後の例外は無視する
- `sfx` は play の RUNNING でだけ、スキーマに合う形にして送る（無い名前は送らない。`pitch` は 0.5〜2 に丸める。1 秒に 20 個を超えた分は送らない）。`replay` では送らない（#389）
- `GF.score` は `end` を送るときに整数・0 以上・2³¹−1 以下にクランプする。数にならない値（`NaN`、`undefined`、数字でない文字列、数に直すと例外になる値）は 0、`Infinity` は上限、小数は 0 の方へ切り捨てる
- `Math.random` / `Date.now` / `performance.now` / `setTimeout` / `setInterval` / `requestAnimationFrame` / `fetch` をシード付き乱数・フレーム由来の時刻・無効化に差し替える（`game-contract.md` A.5）。差し替えは `ready` より前に行う

## A.11 試遊ページとハーネスでの使い方

- 下書きの試遊ページは play モードの Host で、デバッグ表示（フレーム、残り時間、`score`、速度スライダー、入力、例外）はこのプロトコルの観測だけで作る。速度スライダーは `init.speed` を変えて `init` し直す
- サーバの描画ハーネスは `replay` モードで `onDraw` あり、検証ハーネスは `replay` モードで `onDraw` なし（SDK の `GF_HEADLESS` フラグで切り替え）。どちらも `end.score` を受け取って終わる

## A.12 検査する性質

形式検証（`verification/Session.tla`、#68）と単体テストで確かめる性質。モデルの境界と結果は `verification/README.md`。

| ID | 性質 |
| --- | --- |
| P1 | 1 つの `session_id` につき受理される `end` は高々 1 つ |
| P2 | 受理した `end` の `session_id` は Host の現在セッションと一致し、`play` のときだけ記録になる |
| P3 | 現在セッションの `end` を Host が捨てるのは、監視タイマーが満了した後だけ |
| P4 | Guest が送ったプレイセッションの `end` は、iframe 破棄か監視タイマー満了以外で失われない |
| P11 | 監視タイマー満了で ENDED になるのは RUNNING のときだけで、満了時刻を過ぎている |
| P12 | 満了後にその `session_id` の `end` が受理されることはない |
| P13 | PAUSED の間、残り時間は減らない |
| P14 | `sfx` は、届いても届かなくても、状態・結果・`log`・監視タイマーを変えない |

---

# B. 解説（規則の理由と却下した案）

## B.1 `media` を廃止した理由

旧設計では Guest がサムネイル（`thumb`）と録画（`video`）を `media` で送っていた。プレビューと共有物はサーバが headless Chromium でリプレイを描画して作る（`product.md` 8）ので、Guest からバイナリを受け取る経路が要らなくなった。消すことで、状態機械から `media` の重複・サイズ検査が消え、iOS Safari の `captureStream` に依存しなくなる。

## B.2 `end` から `result`（勝敗）と `checkpoint` を外した理由

勝敗は点数に置き換えた（`product.md` 5.1）。`checkpoint`（ゲーム状態のハッシュ）は検証を強くするが、ゲームに状態のハッシュ計算を書かせることになり、AI が間違えやすい。検証は `score` の一致だけで行い、足りなければ後から optional で足す。

## B.3 監視タイマー満了を、ゲームの集計では失敗、ランでは `skip` にした理由

満了は SDK が `end` を送れなかったときにしか起きないので、ほぼ確実にゲーム側の不具合（無限ループ、例外）。ゲームの集計では失敗として数えて、失敗率の検査（`scoring.md` A.7）で捕まえたい。一方、遊ぶ側に残機を失わせるのは筋が違うので、ランでは `skip` にする。1 つの事象を 2 つの帳簿で別に数える、という決定。

結果そのものは `score: 0` を持たない（#162）。#162 より前は、満了を `score: 0`、`frames: time_limit` の結果として書き、分布に 0 として入れていた（分布に入れるのをやめた理由は `scoring.md` B.7）。`error` には `frames` がなく、サーバの条件（`frames` は 1 以上）と合う値を Host が作る必要があり、開始直後に例外を出すゲームの結果が拒否されて記録が止まった。結果を 4 種類の直和にして、0 は分布への写像の側で決めれば、満了と `error` に `frames` を決める必要がない。却下した案: Host が値を直して送る（`frames: 0` を 1 にする）、サーバが `error` のときだけ 0 を通す。どちらも条件ごとに例外が増える。

## B.4 PAUSED からの `init` を認めない理由

形式検証で見つけた競合（旧 `spec.md` 13 章の反例 3）。pause → resume → pause の後に古い `paused` ACK が届くと Host が誤って再初期化し、resume 後に Guest が送った `end` が旧セッションとして捨てられる。ACK を廃止し、PAUSED からの `init` を禁止することで消える。やり直したいなら `destroy` して作り直す。

## B.5 `end` を PAUSED でも受理する理由

同じく形式検証の反例 2。Host が `pause` を送るのと同時に Guest が `end` を送ると、Host は PAUSED で `end` を受け取る。RUNNING 限定にすると正当な結果が消える。PAUSED 中はタイマーが止まっているので、PAUSED で届いた `end` を無条件に受理しても満了との競合は起きない。

## B.6 `session_id` を全 Guest メッセージに載せる理由（#27）

Showcase 再生中のタップで `init(s2)` を送った直後に、遅れて届く s1 の `end` をプレイのスコアとして受理する事故（旧反例 1）を防ぐ。`end` だけでなく `log` / `error` も照合するのは、古いセッションの `log` が新しいセッションのログに混ざるのを防ぐため。`ready` はセッションの前なので載せない。

## B.7 `speed` を `init` で渡し、tick ごとのメッセージにしない理由

Host が毎フレーム `tick` を送る方式は、postMessage の遅延がそのままゲームの揺れになる。SDK が自分の `requestAnimationFrame` でループを回し、`speed` だけ Host が決める方が安定する。`speed` をセッションの途中で変えないのは、リプレイの再現に「どのフレームで速度が変わったか」を持ちたくないため。

## B.8 ワイヤ形式をフラットにした理由（#27）

`{type, payload}` の入れ子は、`type` ごとにスキーマを切り替える実装が 1 段深くなるだけで利点がない。フラットなら valibot の `variant` で 1 回の検証になる。

## B.9 Guest 側で `origin` を検査しない理由

Guest は CSP の `sandbox` で不透明オリジンになり、`event.origin` は `"null"` になる。Host の `origin` を Guest に教える手段が別に要る。`event.source === window.parent` の照合で、親以外からのメッセージは防げる。親は Host 以外ありえない（`frame-ancestors`、`security.md`）。

## B.10 効果音を Guest で鳴らさず、名前だけを Host に送る理由（#389）

- iOS の Safari では、`AudioContext` は遊ぶ側がその文書を操作した後でないと鳴らない（#191）。ランは手番ごとに iframe を作るので、Guest で鳴らすと、毎回最初のタップまで無音になる。Host の `AudioContext` なら、ランの始めに 1 回有効にすれば済む見込み（実機で確かめる。`host-design.md` 未解決）
- 音の入り切りと音量が Host の 1 か所で効く。ゲームの書き方に頼らない
- 遅れは `postMessage` 1 回ぶんで、音では気付かない見込み
- 却下した案: `init` に音量を足して Guest で鳴らす（上の無音が残る）。`log` に音を混ぜる（64 フレームごとにまとめて送るので遅れる。リプレイの材料が汚れる）
- **出す順は Host → SDK → ガイド**。古い Host は `sfx` を知らず、セッションを破棄する（A.2）。古い SDK には `GF.sfx` が無く、呼んだゲームが例外で止まる

## B.11 曲の種類を `ready` に載せる理由（#409）

- Host は `start` を送る瞬間に曲を替えるので、その前に知っている必要がある。`ready` は先読みのときに届く
- 却下した案: 計画（`POST /runs` の応答）に載せる（サーバ・DB・記録まで広がる。曲は点数にも記録にも関わらない）。`sfx` のように実行中のメッセージで送る（始まりの瞬間に遅れる）
- 出す順は B.10 と同じく Host → SDK → ガイド。古い Host は `ready` の余計なキーでセッションを破棄する（A.2）

---

## 未解決

- `log` の 64 フレームごとという間隔。`speed` が 1.5 のとき実時間で 0.7 秒ごとになる。短くする必要があるか、SDK 実装時にログの大きさと見比べて決める
