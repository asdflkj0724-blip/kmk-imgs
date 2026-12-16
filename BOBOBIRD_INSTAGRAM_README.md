# BOBOBIRD Instagram 自動投稿システム（リール）

BASE ショップ（https://bobobird.shopselect.net/）から**在庫のある商品を自動で選び**、
その商品の画像でリール動画を作って、**毎晩20:00（日本時間）に Instagram（@bobobird_jp）へ投稿**します。
GitHub Actions で動くので、パソコンを開いていなくても投稿されます。

> **現在の状態：毎晩20:00の自動投稿は動いています（2026-12-16 開始）。**
> 止めたいときは、下の「止めるとき」を見てください。

---

## しくみ

1. 毎日 18時台〜19時台に GitHub Actions が起動し、20:00 まで待ちます（遅れたときの予備の起動もあります）
2. ショップのページを読み、**在庫のある商品**だけを集めます（売り切れの商品は使いません）
3. **最近投稿していない商品**を1つ選び、その商品の画像を最大3枚使って動画を作ります
4. 紹介文とハッシュタグを作り、20:00 に**リール**として投稿します（フィードにも表示）
5. 結果を `bobobird_instagram_history.json` に記録します

## 動画の作り（約11秒・縦1080×1920）

| 部分 | 長さ | 内容 |
|---|---|---|
| 前半 | 8秒 | その日の商品の映像だけ（**文字・価格は入れません**）。全体 → 文字盤に寄って横に動く → 2枚目 → 3枚目 |
| 後半 | 2.9秒 | 共通の動画（森と BOBOBIRD のロゴ）`bobobird_assets/outro.mp4` |

- 商品の色・木目・形は変えません（反転・色補正・フィルター・変形なし。拡大は縦横同じ倍率だけ・元画像の1.8倍まで）
- 写真の背景色を自動で見つけ、縦長の画面になめらかにつなぎます
- BGM は自社で作曲した3曲（`mamc_bgm/`。MAMC と共用・商用利用可・クレジット不要）を順番に使い、最後まで流します
- 商品の画像が1枚しかないときは、同じ画像の別の位置（文字盤・ベルト）を映します

### 後半の共通動画について
`bobobird_assets/outro.mp4` は、いただいた画面収録（2026-12-07）から、Instagram のボタン・アカウント名・
「いいね」などが映っていない**中央部分だけを切り出し**、最後の一瞬（次のリールが映り込む部分）を除いたものです。
元の動画ファイル（画面収録ではないもの）があれば、それに差し替えるとより鮮明になります。
差し替えるときは `bobobird_assets/outro.mp4` を同じ名前で置き換えるだけです（縦長の動画なら自動で合わせます）。
後半の動画に音が入っていれば、後半はその音を使います。

## 投稿文
```
紹介文（15〜90文字）

商品名

────────────
🛒 ご購入はプロフィール（@bobobird_jp）のリンクからどうぞ
────────────

#BOBOBIRD #〇〇 #〇〇（合計3〜6個）
```
- Claude（`ANTHROPIC_API_KEY`。MAMC と共通・1回1円前後）が、商品の画像と商品ページの説明を見て紹介文とタグを作ります
- 文章のルールは `bobobird_prompt.txt` で自由に変えられます
- 価格・在庫数・URL・「最安」「必ず」などの言い切りは書かせません（自動で検査し、だめなら作り直し）
- AI が使えないときは、用意した定型文とタグから作ります（費用ゼロ）
- 「プロフィール（@bobobird_jp）のリンクから」の一文は、二重投稿の確認にも使うので消さないでください

## 同じ商品ばかりにならない工夫
- 直近14回（商品が少ないときはそれより少なく）の投稿で使った商品は選びません
- 投稿した回数の少ない商品を優先します

## 1日1回の投稿枠（投稿漏れ・二重投稿を防ぐ）
毎日 19:30 〜 翌日 19:30 を1つの「投稿枠」とし、1枠につき1回だけ投稿します。
20:00 の起動が遅れても、予備の起動が同じ枠のうちに投稿します。
すでに投稿済みなら、履歴と Instagram 上の投稿の両方で確認して、もう投稿しません。

---

## あなたにお願いしたい作業（1回だけ）

投稿には Meta（Facebook / Instagram）の「トークン（投稿用の鍵）」が必要です。いちばん手間の少ない方法は **A** です。

### A. MAMC と同じ鍵を使う（採用済み）
MAMC の自動投稿で作った「システムユーザー」に、@bobobird_jp も使えるように追加するだけです。
**新しい鍵の登録は不要**です（プログラムが自動で @bobobird_jp を探して投稿します。MAMC に投稿されることはありません）。

1. @bobobird_jp が「**ビジネス**」または「**クリエイター**」アカウントで、BOBOBIRD の Facebookページと連携していることを確認
2. https://business.facebook.com/settings を開く（MAMC と同じビジネスポートフォリオ）
   ※ BOBOBIRD は別のビジネス（【SHOP】BOBOBIRD正規代理店）なので、先にそちらの「パートナー」から
   mamc_jp（ID 1042736877793804）へ、ページと @bobobird_jp を貸し出しています（2026-12-16 済み）
3. 左メニュー「ユーザー」→「システムユーザー」→ `mamcautopost01` を選ぶ
4. 「・・・」→「**アセットを割り当てる**」（「トークンを取り消す」は押さないこと。MAMC も止まります）
   - 「ページ」→ BOBOBIRD の Facebookページ → **フルコントロール**
   - 「Instagramアカウント」→ @bobobird_jp → **フルコントロール**

> BOBOBIRD の Facebookページが別のビジネスポートフォリオにある場合は、B の方法になります。

### B. BOBOBIRD 専用の鍵を作る
`MAMC_INSTAGRAM_README.md` の「ステップ1〜2」と同じ手順で、@bobobird_jp 用のトークンを作り、
https://github.com/asdflkj0724-blip/kmk-imgs/settings/secrets/actions に
Name：`BOBOBIRD_IG_ACCESS_TOKEN` として登録してください。

### テスト（投稿はされません）
1. https://github.com/asdflkj0724-blip/kmk-imgs/actions → 左の「**BOBOBIRD Instagram Auto Post**」
2. 「Run workflow」→「**トークンと権限の確認だけを行う**」にチェック → Run
   → ログに「@bobobird_jp へ投稿できる状態です」と出ればOK
3. もう一度「Run workflow」（「テスト実行」にチェックが入ったまま）→ Run
   → 終わったら画面下の「Artifacts」から**動画をダウンロード**して確認できます。ログに投稿文も出ます

### 止めるとき
https://github.com/asdflkj0724-blip/kmk-imgs/settings/variables/actions →「New repository variable」
- Name：`BOBOBIRD_IG_POSTING_ENABLED`　Value：`false`

再開するときは、この変数を削除するか、値を `true` にしてください。

---

## 設定の一覧

| 種類 | 名前 | 内容 |
|---|---|---|
| Secret（任意） | `BOBOBIRD_IG_ACCESS_TOKEN` | BOBOBIRD 専用のトークン。無ければ `MAMC_IG_ACCESS_TOKEN` を使う |
| Secret（任意） | `BOBOBIRD_IG_USER_ID` | Instagram ビジネスアカウントID（未設定なら自動検出） |
| Secret（任意） | `ANTHROPIC_API_KEY` | MAMC と共通。紹介文づくりに使用 |
| Variable（任意） | `BOBOBIRD_IG_POSTING_ENABLED` | `false` で毎日の自動投稿を止める（未設定なら動く） |

| ファイル | 内容 |
|---|---|
| `scripts/bobobird_shop.py` | ショップから在庫のある商品を取り出す |
| `scripts/bobobird_reel_video.py` | リール動画を作る |
| `scripts/bobobird_post_to_instagram.py` | 商品選び・投稿文・投稿 |
| `.github/workflows/bobobird-instagram-post.yml` | 毎日の起動 |
| `bobobird_assets/outro.mp4` | 後半の共通動画 |
| `bobobird_prompt.txt` | 投稿文のルール（自由に編集可） |
| `bobobird_instagram_history.json` | 投稿履歴・失敗ログ（自動） |
| `bobobird_products.json` | 最後に読んだ商品一覧（自動。ショップが一時的に応答しないときの予備・3日以内のものだけ使う） |

## 困ったときは

| ログの内容 | 対処 |
|---|---|
| @bobobird_jp の Instagram ビジネスアカウントが見つかりません | 上の「A」の割り当て、または Facebookページと Instagram の連携を確認 |
| code=190 トークンが無効か期限切れ | トークンを作り直して Secret を更新 |
| 在庫のある商品が見つからないため、投稿しません | ショップに在庫のある商品があるか確認。あるのにこの表示なら、ショップのページの作りが変わった可能性があります（ログの「判定できず」の件数を見てください） |
| ショップのページを読めませんでした | ショップが一時的に応答していません。3日以内に読んだ一覧があればそれで投稿します。次の予備の起動で再挑戦します |
