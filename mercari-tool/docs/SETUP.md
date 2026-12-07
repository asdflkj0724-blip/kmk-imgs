# 使い始めるまでの手順（月0円）

上から順に進めてください。月々の固定費はかかりません（Chromeウェブストアに載せる場合だけ、最初に1回5ドル。支払いを受けたときだけ Stripe の手数料 3.6%）。
作者（あなた）が1回だけ行う作業です。お客さん・友達は「5. 配る」の方法で入れるだけです。

---

## 1. Supabase（ログイン・データの置き場）を用意する

1. https://supabase.com で無料アカウントを作り、「New project」でプロジェクトを作る
   - Region（地域）：**Northeast Asia (Tokyo)**
   - Plan：**Free**
   - データベースのパスワードは控えておく（ふだんは使いません）
2. 左のメニューの **SQL Editor** を開き、`mercari-tool/supabase/migrations/` の中のファイルを**番号の順に1つずつ**、中身を全部貼って「Run」
   - `0001_init.sql`：表・決まり（誰が何を見られるか）・写真の置き場
   - `0002_billing.sql`：月額（3日間の無料お試し・支払いの状態・使えるかどうかの判定）。**今は実行しません**（支払いの方法は後で決めるため。7 を参照）
   - 「Success」と出ればOK
3. **Project Settings → API**（または「Connect」ボタン）で、次の2つを控える
   - Project URL（例 `https://abcdefgh.supabase.co`）
   - anon キー（または publishable キー）。公開してよいキーです
   - ※ `service_role`（secret）キーは**絶対に使わない・配らない**でください

### 無料プランの注意
- 1週間だれも使わないと、プロジェクトが一時停止します。Supabase の画面で「Restore」を押せば戻ります
- 保存できる量：データ 500MB、写真 1GB（写真は縮めて保存するので、約500商品分）
- 写真の転送：月 5GB まで（友達がコピー出品する回数で、月2,000回くらい）

---

## 2. ログイン用のメールを送れるようにする

Supabase の標準のメール送信は、プロジェクトのメンバー以外には送れません。**Gmail から送る設定**にします（無料・1日500通まで）。

1. 送信に使う Gmail アカウントで、**2段階認証**をオンにする（Google アカウント → セキュリティ）
2. Google アカウント → セキュリティ → **アプリ パスワード** で、16文字のパスワードを作る
3. Supabase の **Authentication → Emails → SMTP Settings**（Custom SMTP）をオンにして入れる
   - Sender email：その Gmail アドレス／Sender name：フリマコピー
   - Host：`smtp.gmail.com`／Port：`465`
   - Username：その Gmail アドレス／Password：2で作った16文字
4. **Authentication → Emails → Templates** で、次の2つの本文に `{{ .Token }}` を入れる（6桁のコードがメールに出るようにする）
   - 「Confirm signup」と「Magic Link」の両方
   - 例：
     ```
     <h2>フリマコピーのログイン用コード</h2>
     <p>拡張機能の画面に、次の6桁のコードを入れてください（1時間有効）。</p>
     <p style="font-size:24px;font-weight:bold">{{ .Token }}</p>
     <p>心当たりがない場合は、このメールを無視してください。</p>
     ```
5. **Authentication → Sign In / Providers → Email** がオンになっていることを確かめる

---

## 3. 拡張機能に接続先を書く

`mercari-tool/extension/src/config.js` を開き、1-3 で控えた値を入れて保存します。

```js
supabaseUrl: 'https://abcdefgh.supabase.co',
supabaseAnonKey: 'eyJhbGciOi...（anon キー）',
```

ここに入れておくと、友達は設定なしで使えます。
（入れずに配った場合は、拡張機能の「設定」画面で1人ずつ入れることもできます）

---

## 4. 自分のパソコンに入れて、試す

1. Chrome で `chrome://extensions` を開き、右上の「デベロッパー モード」をオンにする
2. 「パッケージ化されていない拡張機能を読み込む」で `mercari-tool/extension` フォルダを選ぶ
3. ツールバーのパズルのマークから「フリマコピー」をピン留めし、押すと画面の右側に出ます
4. メールアドレスを入れて「ログイン用のコードを送る」→ メールの6桁を入れて「ログイン」
5. メルカリで**出品中の自分の商品ページ**を開き、「登録」タブ →「このページを読み取る」→ 内容を確かめて「ライブラリに登録する」
6. 「友達」タブ →「招待コードを作る」（コード1つで1人・7日間有効。友達は3人まで。自動でコピーされます）

---

## 5. 配る（どちらか）

### A. フォルダを渡す（無料）
1. `mercari-tool/extension` フォルダを ZIP にして友達に渡す
2. 友達は ZIP を展開し、4-1〜4-3 と同じ手順で読み込む
3. 友達はメールのコードでログインし、「友達」タブの「招待コードで参加する」にコードを入れる

※ 新しい版を作ったら、フォルダを配り直して、友達に `chrome://extensions` の更新ボタンを押してもらいます。

### B. Chrome ウェブストアに「限定公開」で載せる（最初に1回5ドル）
- URL を知っている人だけが入れられます。更新は自動で友達に届きます
- 審査があります（数日）。拡張機能の説明と、プライバシーポリシーのページが必要です

---

## 6. Googleログイン（任意）

メールのコードだけで使えます。Googleでもログインしたい場合だけ設定してください。
**フォルダを渡す方法（5-A）では、人ごとに拡張機能のIDが変わるため、Googleログインは持ち主のパソコンでしか動きません。** 友達もGoogleで入るなら 5-B を使います。

1. Google Cloud Console で OAuth クライアント（ウェブアプリケーション）を作る（無料）
   - 承認済みのリダイレクト URI：Supabase の **Authentication → Sign In / Providers → Google** に出ている URL
2. Supabase の同じ画面で Google をオンにし、クライアントIDと秘密の値を入れる
3. 拡張機能の「設定」画面に出ている `https://〈ID〉.chromiumapp.org/` を、Supabase の **Authentication → URL Configuration → Redirect URLs** に足す

---

## 7. 月額の支払いを受け取る（Stripe）【後で行う】

> **今は行いません。** 支払いの方法は後で決めます。`0002_billing.sql` を実行しなければ、拡張機能は支払いなしで、今までどおり使えます。
> 下は Stripe を使う場合の手順の案です（作りはできていて、テストも通っています）。`0002_billing.sql` を実行すると、その時点から全員に3日間のお試しが始まり、そのあとは払った人だけが使えるようになるので、**支払いの受け取り（2〜9）を整えてから**実行してください。

固定費は0円です（支払いを受けたときだけ手数料 3.6%）。最初は「テストモード」で試し、うまくいったら本番に切り替えます。

1. https://stripe.com でアカウントを作る（本番で受け取るには、本人確認と口座の登録が必要）
2. **商品カタログ → 商品を追加**：名前「フリマコピー 月額」、料金は**継続**・**月次**、金額を決める
3. **支払いリンク**を作る（その商品を選ぶ）
   - 「支払い後」の画面：「確認ページを表示する」で、例「お支払いありがとうございます。拡張機能に戻って『お支払いが済んだので、確かめる』を押してください」
   - できた URL（`https://buy.stripe.com/...`）を控える
   - ※ 無料お試しは拡張機能の側で3日間付けているので、Stripe の「無料トライアル」は付けないでください（付けると、お試しが二重になります）
4. **設定 → Billing → カスタマーポータル** を有効にする（カードの変更・解約をお客さん自身でできる画面）
   - 「解約」をオンにする。できたログイン用 URL（`https://billing.stripe.com/p/login/...`）を控える
5. 支払いの知らせを受け取る部分を Supabase に置く（パソコンに Supabase CLI を入れて、`mercari-tool` フォルダで）
   ```bash
   supabase login
   supabase link --project-ref 〈1-3 の URL の abcdefgh の部分〉
   supabase functions deploy stripe-webhook --no-verify-jwt
   ```
   - `--no-verify-jwt` は必要です（Stripe はログインせずに送ってくるため。代わりに Stripe の署名で確かめています）
6. Stripe の **開発者 → Webhook → エンドポイントを追加**
   - URL：`https://〈abcdefgh〉.supabase.co/functions/v1/stripe-webhook`
   - 送るイベント：`checkout.session.completed`、`customer.subscription.created`、`customer.subscription.updated`、`customer.subscription.deleted`
   - できた「署名シークレット」（`whsec_...`）を控える
7. Supabase に秘密の値を入れる（Stripe の **開発者 → APIキー** のシークレットキー `sk_...` と、6 の `whsec_...`）
   ```bash
   supabase secrets set STRIPE_SECRET_KEY=sk_... STRIPE_WEBHOOK_SECRET=whsec_...
   ```
   - この2つは**拡張機能には絶対に書かない**でください（Supabase の中だけに置きます）
8. `extension/src/config.js` に、3 と 4 の URL を入れる（どちらも公開してよい値です）
   ```js
   paymentLinkUrl: 'https://buy.stripe.com/...',
   customerPortalUrl: 'https://billing.stripe.com/p/login/...',
   ```
9. 試す：テストモードで、拡張機能の「お支払いに進む」→ カード番号 `4242 4242 4242 4242`（期限は未来の日付・ほかは何でも）で払う → 拡張機能に戻ると「ご利用中」になる
   - ならないとき：Stripe の Webhook の画面で、送った知らせが「成功」になっているか。Supabase の **Edge Functions → stripe-webhook → Logs**
10. 本番に切り替えたら、2〜8 を本番モードでもう一度行う（テストモードの値は本番では使えません）

### 作者（あなた）自身を無料で使えるようにする
SQL Editor で次を実行します（メールアドレスは自分のもの）。
```sql
update public.billing set status = 'free'
where user_id = (select id from auth.users where email = 'あなたのメールアドレス');
```
戻すときは `status = 'none'` にします。

### しくみ（参考）
- 拡張機能は、支払いリンクに**ログインしている人の ID**（`client_reference_id`）を付けて開きます。Stripe から「支払いが済んだ」と届くと、その人の支払いの状態が「ご利用中」になります
- 毎月の更新・支払いの失敗・解約も Stripe から届き、自動で反映されます（更新の知らせが遅れても止まらないよう、1日だけ猶予があります）
- 持ち主も友達も、それぞれ自分で払います。友達が使えるかどうかは友達自身の支払いだけで決まります
- 使えない間も、登録したデータは消えません

---

## うまくいかないとき

| 症状 | 確かめること |
|---|---|
| 「接続先が設定されていません」 | 3 の config.js、または設定画面の値 |
| コードのメールが届かない | 2 の SMTP の設定。迷惑メールフォルダ。短い時間に何度も送ると少し待つ必要があります |
| メールにコードがなくリンクだけ | 2-4 のテンプレートに `{{ .Token }}` を入れる |
| 「この操作をする権限がありません」 | 友達は商品の変更・削除はできません（持ち主だけ） |
| 払ったのに「ご利用期間が終わっています」のまま | 少し待って「お支払いが済んだので、確かめる」。だめなら 7-9 の確かめ方。別のメールアドレスで払っていても、拡張機能から開いた支払いリンクなら本人に結び付きます |
| 「お支払いの準備中です」と出る | 7-8 の config.js の paymentLinkUrl |
| 出品画面で欄が入らない | メルカリの画面が変わった可能性。入らなかった項目はお知らせに出ます。作者に連絡してください（設定画面の「目印の上書き」で直せることがあります） |
