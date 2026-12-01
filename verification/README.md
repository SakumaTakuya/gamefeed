# 形式検証（verification）

仕様のうち並行性・状態遷移が絡む箇所を TLA+ でモデル化し、TLC で有限境界の全状態を網羅検査する。旧 `spec.md` 13 章の「別添」はリポジトリに存在したことがなく、ここにあるモデルは 2026-11-08 に新文書（`docs/protocol.md`・`run.md`・`scoring.md`・`moderation.md`・`data-model.md`）から書き起こしたもの（#68）。

`scoring_check.py` は数値の検査（`scoring.md` A.11 の S1〜S7）で、TLA+ ではない。`python3 verification/scoring_check.py` で走る。

## 実行

```sh
curl -sL -o tla2tools.jar https://github.com/tlaplus/tlaplus/releases/download/v1.8.0/tla2tools.jar
cd verification
java -cp ../tla2tools.jar tlc2.TLC -deadlock -config Session.cfg Session.tla
java -cp ../tla2tools.jar tlc2.TLC -deadlock -config Run.cfg Run.tla
java -cp ../tla2tools.jar tlc2.TLC -deadlock -config Lifecycle.cfg Lifecycle.tla
java -cp ../tla2tools.jar tlc2.TLC -deadlock -config Moderation_2u2p.cfg Moderation.tla
java -cp ../tla2tools.jar tlc2.TLC -deadlock -config RunSync_reorder.cfg RunSync.tla
java -cp ../tla2tools.jar tlc2.TLC -deadlock -config RunLog_faults.cfg RunLog.tla
```

- `-deadlock` は「デッドロックを誤りとしない」。遊ぶ側が止まれば進まない系なので、終端状態は誤りではない
- 設計の分岐は cfg の定数で切り替える。`*_noSid` / `*_noPaused` / `*_literal` / `*_norecheck` / `Lifecycle_asis` は「素朴な設計」や修正前の文言で、反例が出るのが正しい
- TLC は `states/` と `*_TTrace_*` を書く。`.gitignore` 済み

## モデル → 性質 → 要件

| モデル | 対象 | 性質 | 要件 ID |
| --- | --- | --- | --- |
| `Session.tla` | Host の状態機械（pr#A.5〜A.7）と Guest（pr#A.10）を非同期 FIFO で結ぶ。監視タイマーは離散時刻で、RUNNING でだけ進む | P1〜P4, P11〜P13（pr#A.12） | R-6.4-1 |
| `Run.tla` | スロット N〜N+2・幕間と skip・残機とミス（run#A.4〜A.7）。Host 側（F1〜F8）は現行。手番の発行とサーバの `finish` 規則（旧 F9）は #153 より前の設計 | F1〜F8（run#A.15） | R-8.2-3, R-run.A15-1, R-run.A7-2 |
| `RunSync.tla` | **#153 より前の設計**のランを Host（`run.ts`）とサーバ（`next` / `result` / `finish`、`summarizeRun`）に分け、順序の入れ替わり・消失・拒否のある通信で結ぶ（#151） | A1〜A6（下） | （#151 の判断材料） |
| `RunLog.tla` | **現行**（#151 で選んだ設計）: 計画を `POST /runs` で凍結し、サーバは次の手番の結果だけを記録に足す。`next` は無い | F9〜F13 = B1〜B7（下） | R-run.A15-2 |
| `Lifecycle.tla` | 1 投稿の校正状態（sc#A.7）× 投稿状態（mo#A.2）× 制限と、`limited → public` の昇格、`post_eligibility`（dm#A.4） | L1〜L6（この README で定義） | （R-sc.* / R-mo.* の補助） |
| `Publish.tla` | `publish_game` のトランザクションと、コミット後の R2 / KV の失敗、同じ入力の呼び直し（mc#A.6, A.7, A.10）。#254 から、作者の記録と試遊ページ（sc#A.12）、公開の条件（mc#A.6 の 7〜8） | G1〜G11（下） | （#97 の判断材料）、R-mc.A6-2、R-sc.A12-1 |
| `Moderation.tla` | 2 ユーザー・投稿 3 件の投稿状態・系譜・通報・自動制限・運営操作・ツリー制限・BAN（mo#A.2, A.4〜A.7、dm#A.4, A.5） | M1〜M10（mo#A.10） | R-mo.A10-1 |

### 性質の対応（文書の ID → モデルの定義）

| 文書の ID | モデルでの定義 | 種類 |
| --- | --- | --- |
| P1 | `hAccepted[s] <= 1` | 不変条件 |
| P2 | 受理時に `m.sid = hSid` が常に成り立ち（`~hMismatch`）、記録になる sid は `init` で `play` を渡したもの | 不変条件 |
| P3 | `hSid \in hDropped => hSid \in hExpired \/ DESTROYED` | 不変条件 |
| P4 | 捨てた `end` の sid はすべて満了済み（または DESTROYED） | 不変条件 |
| P11 | 満了の直前の状態は RUNNING（`hExpireFrom`）。`hTimer = 0` は `HostExpire` のガード | 不変条件＋ガード |
| P12 | `hExpired` の sid の `hAccepted` は 0 | 不変条件 |
| P13 | `[][PAUSED => hTimer' >= hTimer]` | アクション性質 |
| F1 / F2 / F4 | RUNNING は高々 1 つで `cur`、生存 iframe は 3 以下 | 不変条件 |
| F3 | 生存 iframe ⊆ `{cur} ∪ Candidates`、`|Candidates| <= 2`。**スロットを手番番号でなく位置と読む**（下の穴 1） | 不変条件 |
| F5 | `[][frame'[t] = RUNNING かつ frame[t] # RUNNING => frame[t] = INITED]` | アクション性質 |
| F6 | `<>finished`（`WF_vars(Next)`） | 活性 |
| F7 | `missTurns` に `isNew` の手番がない。**モデルの `isNew` は「`miss_below` が `null` の手番」のこと**。#254 から新作枠の手番も `miss_below` を持つので、エンドレスは `isNew` が常に FALSE の場合にあたる（モデルが調べる振る舞いの一部で、F1〜F8 はそのまま成り立つ） | 不変条件 |
| F8 | `~startedAfterZero`（残機 0 で `start` を送った履歴がない）。`Cheat = FALSE` でだけ検査 | 不変条件 |
| F9 | `finish` 時、サーバの到達本数は Host の 3 回目のミスの手番を超えない（結果を送らない `Withhold`、残機を無視する `Cheat` でも）。全部送れば 3 回目のミスの手番と一致し、ミスが 3 回未満なら最後に報告した手番。未提出の手番は run#A.7 / sc#A.9 の規則（最後の結果より後は数えず、前は `miss_below` ありならミス・なしなら skip） | 不変条件 |
| A1 / B3 | 凍結した到達本数が、遊ぶ側が見た本数と同じ | 不変条件 |
| A2 / B1 | 記録に載った手番の扱い（成立・ミス・skip）が、遊ぶ側が見たものと同じ | 不変条件 |
| A3 / B3 | 終わった理由（残機切れ・上限・中断）が同じ | 不変条件 |
| A4 / B2 | ランが止まるのは残機切れ・上限・本人の中断だけ（サーバが打ち切らない）。B2 は通信エラー（読み込みの skip が規定本数）を含む | 不変条件 |
| A5 / B1 | 記録は遊ぶ側が見たものの先頭部分（A1 + A2 を弱めた最低線）。B1 は終了時でなく常に | 不変条件 |
| A6 / B6 | ランはサーバ側でいつか閉じる | 活性 |
| B4 | 記録は末尾に 1 手番ずつ足されるだけで、閉じた後は変わらない | アクション性質 |
| B5 | 規定回数目のミスより後、規定本数目の読み込みの skip より後、上限より後は、何を送られても記録されない（F9 にあたる） | 不変条件 |
| B7 | 障害がなければ、全手番がいつか記録される | 活性 |
| L1 | `invalid` は終端 | アクション性質 |
| L2 | `uncalibrated → calibrated` は `n >= 20`（`enough`）でだけ | アクション性質 |
| L3 | `normal` ⇒ `public ∧ calibrated`、`new` ⇒ `limited/public ∧ uncalibrated ∧ thumb`、それ以外は `none`（dm#A.4） | 不変条件 |
| L4 | 可視の `limited ∧ calibrated` は `upheld` を持つ（mo#A.8 表） | 不変条件。#71 より前の文言（`Lifecycle_asis.cfg`）では不成立 |
| L5 | 昇格が制限中の投稿を可視にしない（M8 の 1 投稿版）。`restore` / `restore_tree` 自身の昇格は除く | アクション性質 |
| L6 | 記録が分布に入るのは `new` 枠のときだけ | アクション性質 |
| M1 | `parent < id`、`parent` は挿入後不変 | 不変条件＋アクション性質 |
| M2 | `banned` のユーザーの行はすべて `removed` | 不変条件 |
| M3 | `removed` から出ない | アクション性質 |
| M4 / M5 | `indiv` の投稿、ロック根の子孫は不可視 | 不変条件 |
| M6 | 親の行は消えない（消えるのは子を持たない `draft` だけ） | 不変条件 |
| M7 | `unpublished` から出る先は `limited / public / removed` | アクション性質。内容はモデルにない（dm#A.5 I10 により `draft` 以外で変わらない） |
| M8 | 制限が残る投稿は、どの遷移の後も不可視 | アクション性質 |
| M9 | `indiv` が下りるのは `Restore`、ロックが消えるのは `RestoreTree` でだけ | アクション性質 |
| M10 | 運営の `restrict` 以外で `indiv` が立つのは、サインイン主体の通報が `open` のときだけ | アクション性質 |

## 結果（2026-11-08、tla2tools 1.8.0、Java 21、1 CPU / 3 GB）

| cfg | 設計 | 結果 | 状態数（distinct） |
| --- | --- | --- | --- |
| `Session.cfg` | 採用（sid 照合あり、PAUSED で `end` 受理）。MaxSid 3、チャネル長 3、タイマー 2 | **反例なし** | 105,984 |
| `Session_noSid.cfg` | sid 照合なし | **P2 / P12 違反**（13 手）。満了で ENDED → `init(2)` の後、遅れて届いた `end(1)` を現在セッションとして受理 | — |
| `Session_noPaused.cfg` | RUNNING でだけ `end` 受理 | **P3 違反**（9 手）。Guest の `end` と Host の `pause` が交差し、PAUSED で届いた `end` を捨てる | — |
| `Run.cfg` | 採用。Cap 6、Lives 2 | **反例なし**（F6 含む） | 153,724 |
| `Run_withhold.cfg` | `result` を送らないことがある Host（run#A.7 の `abandoned` 規則、#74） | **反例なし** | 3,681,729 |
| `Run_cheat.cfg` | 残機 0 を無視する Host（F9 用） | **反例なし** | 223,769 |
| `Run_cheat_withhold.cfg` | 残機無視＋未提出 | **反例なし** | 6,155,229 |
| `Run_firstwait.cfg` | run#A.6 を文字どおり（最初の手番は読み込みの skip にしない）で、手番 1 の読み込みが終わらない（#175） | **F6 違反**。手番 1・2 を作る → 2 は INITED → 1 が LOADING のまま、スタートも skip もできず停止 | — |
| `Run_stuck.cfg` | 手番 1 の読み込みが終わらない。最初の手番も読み込みの skip にできる（`Run.tla` の既定） | **反例なし** | 65,671 |
| `Run_stuck_all.cfg` | どの手番の読み込みも終わらない | **反例なし** | 505 |
| `Run_literal.cfg` | A.5 step 6 / 7 を文字どおり（`cur + 2` より先を発行しない） | **F6 違反**。`start(1)` → `end` → 2 を skip → 3 を skip で候補が尽き、発行規則がなく停止 | — |
| `Lifecycle.cfg` | `moderation.md` A.7 どおり（`restore` / `restore_tree` で昇格、#71） | **反例なし** | 1,723 |
| `Lifecycle_asis.cfg` | #71 より前の文言（`RestorePromotes = FALSE`） | **L4 違反**（6 手）。下の穴 2 | — |
| `Moderation_norecheck.cfg` | 挿入時に `users.status` を再確認しない | **M2 違反**（3 手）。`Check(u1)` → `Ban(u1)` → `Insert(u1)`。旧反例 4 | — |
| `Moderation_2u2p.cfg` | 採用。2 ユーザー・投稿 2 件（`restore_tree` の昇格を含む、#78） | **反例なし** | 2,712,272（3 分 53 秒） |
| `Moderation_1u3p.cfg` | 採用。1 ユーザー・投稿 3 件 | **未完走**。20 分で 1.4 億状態生成 / 1,290 万 distinct でキューが増え続け、以後進まなくなった（メモリ 3 GB の限界） | — |
| `Moderation.cfg` | 採用。2 ユーザー・投稿 3 件 | **未完走**。1 CPU で 1,400 万状態生成 / 260 万 distinct の時点で中断。別環境（複数 CPU・メモリ 8 GB 以上）か、`open` を 2 値にする・`RestrictUser` を外すなどの削減が要る | — |

旧 13 章の 6 つの欠陥との対応: 反例 1・2・4 は上のとおり「素朴」設定で再現し、採用設計では出ない。反例 3（`paused` ACK）は新プロトコルに ACK がなく、PAUSED からの `init` も `HostInit` に含めていないので構造的に起きない。反例 5・6（可視性の導出）は `Moderation.tla` の `Status` が導出値で、M4 / M5 が成立することで確認している。

## モデルが指した仕様の穴（2026-11-08 にオーナー承認、#71 / #75 / #76 / #77 で文書を直した。以下は発見時の記述）

1. **run#A.5 step 6 / 7: 先読み 2 枚が続けて skip になると次の手番を発行する規則がない。** step 7 は「`start` を送ったら新しい N+2 を取る」とだけ書き、step 6 の skip の後に補充する記述がない。A.15 F3「N〜N+2 の部分集合」を手番番号で読むと、skip の後に `cur + 3` を発行できず、`Run_literal.cfg` で F6（ランは必ず終わる）が破れる。`Run.tla` はスロットを「表示中＋先読み 2 枚」の位置と読み、skip で空いた位置に次の手番を発行する。文書に「skip で空いたスロットは `next` で埋める」を足し、F3 を「生存 iframe は表示中の手番と、その次に出す手番 2 本まで」と言い換えることを提案する。
2. **mo#A.2 / A.7 / A.8: `limited` かつ `calibrated` の投稿が永久に `limited` に取り残される。** 経路: 自動制限（`indiv_restricted`、通報は `open` のまま）→ 校正済みになる（制限中なので昇格しない）→ 運営の `restore`（`indiv` を下ろし、通報は `dismissed`）。このとき投稿は可視・`calibrated`・`upheld` なし・制限なしだが `limited` のままで、A.7 の操作一覧に昇格させる操作がない（A.2 の「復帰は運営」に対応する操作が存在しない）。A.8 表の「起きていれば制限か `upheld` がある投稿」は成り立たない（`Lifecycle.cfg` の L4 違反）。提案: `restore`（と `restore_tree`）で、対象が `limited ∧ calibrated ∧ upheld なし` なら同じトランザクションで `public` に昇格する（`Lifecycle_fix.cfg`、`RestorePromotes = TRUE` で全性質成立）。`calibration_confirm`（`review → calibrated`）が昇格するかは A.2 の「`calibrated` になる遷移」に含まれると読み、モデルはそう書いた。文書に明記したい。
3. **mo#A.5 の BAN「`removed` でない投稿をすべて `removed`」は `draft` を含むか。** A.2 / B.6 は `draft` を `removed` にしないので、`Moderation.tla` は BAN で `draft` を削除（行を消す）として扱った。I3 の文言（「投稿はすべて `removed`」）とどちらかに揃えたい。
4. **run#A.7 / sc#A.9 の `finish`: `result` を送らなかった手番の扱い。** 到達手番数は「3 回目のミスが起きた手番まで」だが、3 回目のミスの `result` を送らず遊び続けるクライアントではその手番が `open`（期限切れ後は `abandoned`）のまま残る。`abandoned` を到達数に含めるか、ミスとみなすかが書かれていない。`Run.tla` の F9 は「結果はすべて届く」前提で検査している（`Cheat = TRUE` は残機の無視だけ）。 → #77 で規則を決め、`Run_withhold.cfg` で再検査した（#78）。

## ランのモデルの作り直し（2026-11-15、#151）

#141〜#149 で未記載点が 45 件出たので、現行のランを通信込みで書き直して（`RunSync.tla`）検査した。`Run.tla` は `result` と `finish` を原子的に扱い、Host を唯一の主体としていたので、下の反例は見えていなかった。Cap 4、Lives 2、再送 1 回。

| cfg | 設定 | 結果 | 状態数（distinct） |
| --- | --- | --- | --- |
| `RunSync.cfg` | 現行。通信は順序が入れ替わるだけ、中断あり | A1〜A3・A6 は**反例なし** | 268,241 |
| `RunSync_reorder.cfg` | 同上（中断なし） | **A4 違反**（13 手）。手番 1 の `{skipped: true}` より手番 2 のミスの `result` が先に届く → `next` が手番 1 を「後ろに結果のある未提出」としてミスに数え（#143 の 5）`{done: true}` → Host は残機 1 のまま終わる。`done` は Host で戻らない（`serverDone`） | — |
| `RunSync_loss.cfg` | `result` が消える（再送しても届かない） | **A5 違反**（16 手）。読み込みの skip が成績表ではミスになり、残機 1 で `ended = lives` | — |
| `RunSync_reject.cfg` | サーバが結果を拒否する（期限切れ） | **A3 違反**（12 手）。Host は残機切れ、成績表は `abandoned` | — |
| `RunSync_vanish.cfg` | ページを閉じる | **A6 違反**。`finish` が来ないランは閉じない | — |
| `RunSync_prefix_reliable.cfg` | 最小修正案（`PrefixRule`: 記録は最初の未提出の手番で打ち切る）。通信は順序だけ | A1〜A4・A6 は**反例なし** | 265,295 |
| `RunSync_prefix.cfg` | 最小修正案、消失と中断あり | A4・A5 は**反例なし**（活性 A6 は状態数が大きく検査していない） | 8,186,150 |
| `RunSync_prefix_reject.cfg` | 最小修正案、拒否あり | **A3 違反**（現行と同じ） | — |
| `RunLog.cfg` | 作り直し案。重複と順序の入れ替わり。読み込みの skip 2 本で通信エラー（Fails 2） | B1〜B5・B7 は**反例なし** | 1,118,368 |
| `RunLog_faults.cfg` | 作り直し案。消失・重複・順序・中断・ページを閉じる・期限 | B1〜B6 は**反例なし** | 5,274,720（約 25 分） |
| `RunLog_cheat.cfg` | 作り直し案。任意の結果がいつでもサーバに届く（Cap 3） | B4〜B6 は**反例なし**。読み込みの skip を偽っても、規定本数より後は記録されない | 5,443,120 |

原因は、進行を Host が決めている（run#B.2）のに、サーバが `sessions` の行の集まりから進行を推測し直すこと。`next` の残機の数え方（#143 の 5）は run#B.2 の「残機と進行は Host の手元で決まる」と両立しない。作り直し案はサーバが推測をやめ、届いた順に記録を足すだけにする。最小修正案は A4 / A5 を直すが、`next`・`runs.cursor`・先読みで発行したまま捨てる手番・拒否と終わり方の食い違い・閉じないランは残る。オーナーは 2026-11-15 に作り直し案を選んだ（#151）。

`RunLog.tla` が持たないもの: 読み込みの skip になった山札の位置を以後の周回で飛ばす規則（山札の位置を持たない）、スロット（F1〜F5 は Host の中だけの話になり、`Run.tla` の Host 側がそのまま当てはまる）、実時間の検査、偏差値、出せなくなった投稿（読み込みの skip `noload` として `HostSkipLoad` に含まれる）。文書の改訂（#153）は 2026-11-15 に入った。`RunSync.tla` と、`Run.tla` のサーバ側（F9、`Withhold`、`Run_withhold.cfg` / `Run_cheat*.cfg`）は #153 より前の設計の記録で、現行の文書には対応しない。`Run.tla` の Host 側（F1〜F8）は現行。ただし幕間の延長（`SkipLoad` の前の待ち）はモデルに元から無く、読み込みの skip を待たずに決める変更の影響は受けない。

## `publish_game` の呼び直し（2026-11-16、#97）

#97 の穴は Codex のレビューで見つかった。`Lifecycle.tla` / `Moderation.tla` は公開を 1 つの原子的な遷移として持ち、内容（ハッシュ）・`post_id` の有無・R2 / KV・呼び直しを持たないので、TLC では見えなかった。`Publish.tla` は作者 1 人の `publish_game` を、トランザクション（mc#A.6 の 2〜10）→ R2（11）→ KV（12）に分け、11 / 12 がコミットの後に失敗しうるものとして書く。`storage_failed` を受けたクライアントは同じ入力で呼び直す（mc#A.10）。間に `unpublish_game` が入りうる。投稿 2 件、内容 2 種類、失敗 2 回まで。

```sh
java -cp ../tla2tools.jar tlc2.TLC -deadlock -config Publish_asis.cfg Publish.tla
java -cp ../tla2tools.jar tlc2.TLC -deadlock -config Publish.cfg Publish.tla
```

| ID | 性質 | 種類 |
| --- | --- | --- |
| G1 | 同じ入力の呼び直しは拒まれない（結果は成功か `storage_failed`） | 不変条件 |
| G2 | 呼び直し待ちの呼び出しが無いとき、すべての投稿で R2 と KV が DB と一致する（公開したのに配れない投稿が残らない） | 不変条件 |
| G3 | 成功で返った投稿は R2 と KV にある | 不変条件 |
| G4 | 公開後は内容が変わらない（dm#A.5 I10） | アクション性質 |
| G5 | 呼び直しは行を増やさず、失敗した呼び出しが公開していないものを公開しない | アクション性質 |
| G6 | 失敗した呼び出しはいつか片がつく（失敗の回数が有限なら） | 活性 |
| G7 | 冪等: 失敗した呼び出しの呼び直しは DB を変えない（変わるのは R2 / KV だけ） | アクション性質 |
| G8 | 冪等: 成功した呼び出しと同じ入力をもう一度呼んでも DB は変わらない（間に `unpublish_game` があっても再公開しない） | アクション性質 |

| cfg | 設計 | 結果 | 状態数（distinct） |
| --- | --- | --- | --- |
| `Publish_asis.cfg` | mc#A.6 の 2 を文字どおり（`post_id` の投稿が `draft` 以外なら `invalid_state`） | **G1 / G2 違反**（4 手）。下書きを作る → `post_id` と `publish: true` で公開、KV が失敗して `storage_failed` → 同じ入力の呼び直しが `invalid_state`。投稿は公開済みで KV は `draft` のまま | — |
| `Publish.cfg` | #97 の案 D（`post_id` の投稿が `draft` 以外でも、内容が同じなら何も変えずにその投稿を返して 11 へ） | **反例なし**（G1〜G8） | 3,033 |

`Publish.tla` が持たないもの: `updated_at`（下書きへの呼び直しは進める）と応答の `reused`（呼び直しで `true` になりうる）。冪等なのは DB の投稿の状態と内容で、応答と `updated_at` は含まない。ほかに `limited` と `public` の区別、`title` / `prompt`、上限、静的検査、`removed` と `restricted`、`unpublish_game` 自身の KV の失敗、同時の呼び出し（mc#A.6 の 12 の直列化）、同一内容の投稿が複数あるときの `updated_at` の順（どれに戻ってもよいものとして検査）。

## 公開の条件と作者の記録（2026-12-02、#254）

#254 は「作者が試遊ページで遊んだ記録が無ければ公開できない」を足した。`Publish.tla` に、作者の記録（`rec` = `posts.author_score` が非 NULL）、開いたままの試遊ページ（`tab`。`play-token` が伝えた `game_hash` と、配信が実際に返した内容の 2 つを持つ）、`PUT /posts/{id}/author-play` を足した。`recOf` は検査用の変数で、その記録を作ったときに作者が実際に遊んだ内容。作者の点の値・速度・0 点の規則と、#254 より前に公開された投稿（記録なし）は持たない。

ほかのモデルは変えていない。#254 は `Run.tla` に手番の種類を足さず（上の F7）、`Lifecycle.tla` / `Moderation.tla` には公開の遷移に条件を足すだけ（振る舞いが減るだけなので、安全性の性質はそのまま成り立つ）。`Run.cfg` と、変更前の `Publish.cfg` は 2026-12-02 に走らせ直して、表と同じ状態数（153,724 / 3,033）で反例なし。

| ID | 性質 | 種類 |
| --- | --- | --- |
| G9 | 公開された投稿には作者の記録がある（mc#A.12 の C8、dm I18） | 不変条件 |
| G10 | `not_played` で断った呼び出しは何も書かない | アクション性質 |
| G11 | 公開された投稿の記録は、公開された内容を遊んだもの（作者が遊んだのは、遊ぶ側に届くのと同じ内容） | 不変条件 |

G7 / G8（冪等）は `rec` も含めて検査する。

| cfg | 設計 | 結果 | 状態数（distinct） |
| --- | --- | --- | --- |
| `Publish.cfg` | PR #255 の文書どおり（置き換えで記録を消す、`stale` の検査あり） | G1〜G10 は**反例なし** | 34,059 |
| `Publish_asis.cfg` | #97 より前の文言（上の表と同じ） | **G1 / G2 違反**（6 手。記録を作る 2 手が増えただけで、同じ反例） | — |
| `Publish_noclear.cfg` | 置き換えで記録を消さない | **G11 違反**（5 手）。h1 を遊ぶ → `post_id` + h2 + `publish: true` で、遊んでいない h2 が公開される | — |
| `Publish_nostale.cfg` | `stale` の検査なし | **G11 違反**（6 手）。試遊ページを開く（h1）→ AI が h2 に置き換え → 開いたままのページで「もう一回」→ h1 の結果が h2 の記録になる → 公開 | — |
| `Publish_lag.cfg` | **PR #255 の文書どおり**で G11 を検査 | **G11 違反**（7 手）。h2 への置き換えで KV の書き込みが失敗（配信はまだ h1）→ 試遊ページを開く。`play-token` は DB の h2 を伝え、配信は h1 を返す → 呼び直しで KV が h2 になる → 遊んだ結果（中身は h1）が `game_hash = h2` で届き、受理される → 公開 | — |
| `Publish_pin.cfg` | 直す案: 配信は、`play-token` が伝えた内容を持っているときだけ下書きを返す（`PinServed`） | G1〜G11 は**反例なし** | 10,163 |

**`Publish_lag.cfg` が指した穴**: `stale` の検査は「ページが知らされたハッシュ」と DB を比べるが、ページが実際に読み込むのは配信（KV）が返した内容で、この 2 つは KV の書き込みが失敗している間ずれる。モデルは失敗で表しているが、実際は失敗が無くても、KV の反映（最大 60 秒）と `Cache-Control`（60 秒）の間は同じことが起きる（se#A.5）。置き換えの直後に試遊ページを開いて遊ぶと、古い内容の結果が新しい内容の記録になりうる。sc#A.12 と sc の未解決に書いた。直す案（`PinServed`）は、試遊トークンに内容のハッシュを入れ、Worker が KV のハッシュと違えば配信しない、というもの（se#A.5 の変更になるので、オーナーの判断待ち）。

## 境界と限界

- 有限境界。Session は sid 3・チャネル長 3・タイマー 2 tick、Run は手番 6・残機 2、Moderation は投稿 2〜3 件。境界を超えて初めて現れる誤りは見つけられないが、性質は構造的で境界に依存しにくい
- `Session.tla` は `log` を運ばない（状態を変えないので、`from_frame` の検査は単体テスト）。Guest の壁時計は「`end` を送る／送らない」の非決定で表す
- `Run.tla` は pause / resume（run#A.9）と速度を持たない。Session 側で検査している
- `Moderation.tla` は通報の重みを持たない。自動制限は「サインイン主体の `open` な通報があるとき起きうる」非決定で、閾値の値は検査しない。信頼スコアは「30 以上か」の 2 値
- `Run.tla` は Host が `result` の応答を待ってから `finish` を呼ぶ（run#A.7）を原子的に扱い、`result` と `finish` の到着順の入れ替わりは検査しない
- 活性は F6 だけ。他は安全性
- モデルと実装は別物。反例トレース（上の表の手数）は実装の integration テストのシナリオにできる
