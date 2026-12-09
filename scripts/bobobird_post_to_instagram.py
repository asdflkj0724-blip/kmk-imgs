#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""BOBOBIRD の BASE ショップから在庫のある商品を選び、リール動画を作って Instagram（@bobobird_jp）へ投稿する。

    1. ショップ（https://bobobird.shopselect.net/）から在庫のある商品を取り出す（scripts/bobobird_shop.py）
    2. 最近投稿していない商品を1つ選び、その商品の画像を最大3枚使う
    3. 前半（商品の映像・8秒）＋後半（共通の動画 bobobird_assets/outro.mp4）のリールを作る
       （scripts/bobobird_reel_video.py。動画の中に文字・価格は入れない）
    4. 紹介文とハッシュタグを作る（Claude。使えないときは定型文）
    5. 20:00（日本時間）に投稿し、bobobird_instagram_history.json に記録する

MAMC の仕組み（mamc_* のファイル・ワークフロー・Secrets）とは完全に別で、何も変更しない。
（BGM だけは、自社で作曲した mamc_bgm/ の曲を共用する）

使い方:
    python scripts/bobobird_post_to_instagram.py --dry-run      # 投稿せず、動画と投稿文を作って確認
    python scripts/bobobird_post_to_instagram.py --verify-auth  # トークンと権限の確認（投稿しない）
    python scripts/bobobird_post_to_instagram.py --status       # 今の投稿枠で投稿済みか（標準ライブラリのみ）
    python scripts/bobobird_post_to_instagram.py                # 実際に投稿する

1日1回の「投稿枠」: 毎日 19:30 〜 翌日 19:30（日本時間）を1枠とし、1枠につき1回だけ投稿する。
GitHub Actions の起動が遅れても、その枠のうちなら投稿する（投稿漏れを防ぐ）。

秘密情報はコードに書かず、環境変数（GitHub Secrets）から読み込む:
    BOBOBIRD_IG_ACCESS_TOKEN   Meta のアクセストークン（無ければ MAMC_IG_ACCESS_TOKEN を使う）
    BOBOBIRD_IG_USER_ID        Instagram ビジネスアカウントID（任意。無ければ自動で探す）
    ANTHROPIC_API_KEY          紹介文づくり（任意。MAMC と共通）
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import os
import random
import re
import sys
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))

JST = timezone(timedelta(hours=9))
HISTORY_JSON = ROOT / "bobobird_instagram_history.json"
PROMPT_TXT = ROOT / "bobobird_prompt.txt"
USERNAME = "bobobird_jp"
GRAPH_VERSION = os.environ.get("META_GRAPH_API_VERSION", "v23.0").strip() or "v23.0"
GRAPH_BASE = f"https://graph.facebook.com/{GRAPH_VERSION}"
RUPLOAD_BASE = f"https://rupload.facebook.com/ig-api-upload/{GRAPH_VERSION}"
MODEL = "claude-opus-5-5"

POST_HOUR = 20
EARLY_WAIT_MINUTES = 30      # 投稿枠は 19:30 から
FORCE_GUARD_MINUTES = 30     # 手動の強制投稿でも、直前30分以内に投稿があれば中止（押し間違い対策）
REEL_COVER_MS = 1000         # リールのカバーに使う位置（ミリ秒）
RECENT_ITEMS = 14            # 直近この回数の投稿で使った商品は避ける（商品が少なければ自動で減らす）

# 「プロフィール（@bobobird_jp）のリンクから」は、自動投稿かどうかの判定（二重投稿の防止）にも使う。変えないこと
SIGNATURE = f"プロフィール（@{USERNAME}）のリンクから"
FOOTER = (
    "────────────\n"
    f"🛒 ご購入は{SIGNATURE}どうぞ\n"
    "────────────"
)
BRAND_TAG = "#BOBOBIRD"
TAG_RE = re.compile(r"^#[ぁ-んァ-ヶー一-龠々〆A-Za-z0-9]+$")
NG_WORDS = re.compile(r"最安|日本一|世界一|必ず|絶対|激安|今だけ|在庫\s*\d|残り\s*\d|\d+\s*円|¥|￥|https?://")
TEXT_MIN, TEXT_MAX = 15, 90
WATCH_TAGS = ["#木製腕時計", "#ウッドウォッチ", "#木の時計", "#腕時計", "#腕時計好き", "#ペアウォッチ"]
GIFT_TAGS = ["#ギフト", "#プレゼント", "#贈り物", "#ナチュラル", "#木のぬくもり"]
FALLBACK_TEXTS = [
    "ひとつとして同じものがない木目。手もとに、自然のぬくもりを。",
    "木でできた時計は、つけるほどに手になじむ。毎日をすこしやさしく。",
    "軽くて、あたたかい。木の腕時計という選び方。",
    "いつもの服に、木の質感をひとさじ。さりげなく目を引く手もとに。",
    "木目の表情を楽しむ時計。自分用にも、大切な人への贈り物にも。",
    "自然の素材を、毎日身につける心地よさ。",
    "時間を見るたびに、ほっとする。そんな時計をそばに。",
    "シンプルな文字盤と、木のやさしい色合い。",
]


# --------------------------------------------------------------------------
# 履歴と投稿枠
# --------------------------------------------------------------------------
def load_history() -> dict:
    try:
        data = json.loads(HISTORY_JSON.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            data.setdefault("posts", [])
            data.setdefault("errors", [])
            return data
    except (OSError, ValueError):
        pass
    return {"posts": [], "errors": []}


def save_history(history: dict) -> None:
    history["posts"] = history["posts"][-200:]
    history["errors"] = history["errors"][-50:]
    HISTORY_JSON.write_text(json.dumps(history, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def record_error(history: dict, stage: str, message: str) -> None:
    history["errors"].append({"date": datetime.now(JST).isoformat(timespec="seconds"),
                              "stage": stage, "message": message})
    save_history(history)
    print(f"::error title=BOBOBIRD Instagram投稿に失敗（{stage}）::{message}")
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as fh:
            fh.write(f"### ❌ BOBOBIRD の Instagram 投稿に失敗しました（{stage}）\n\n{message}\n\n")


def parse_date(value: str) -> datetime | None:
    try:
        dt = datetime.fromisoformat(value)
    except (TypeError, ValueError):
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=JST)


def slot_of(dt: datetime) -> date:
    """その時刻が属する投稿枠（19:30〜翌19:30）の日付。"""
    return (dt.astimezone(JST) - timedelta(hours=POST_HOUR, minutes=-EARLY_WAIT_MINUTES)).date()


def posted_in_slot(history: dict, slot: date) -> dict | None:
    for entry in reversed(history["posts"]):
        if entry.get("slot") == slot.isoformat():
            return entry
        dt = parse_date(entry.get("date", ""))
        if dt and slot_of(dt) == slot:
            return entry
    return None


def status_only() -> int:
    """この投稿枠で投稿済みかを GitHub Actions に伝える（標準ライブラリのみ）。"""
    now = datetime.now(JST)
    done = posted_in_slot(load_history(), slot_of(now))
    print(f"[情報] 投稿枠 {slot_of(now)}: " + (f"投稿済み（{done.get('date')}）" if done else "まだ投稿していません"))
    out = os.environ.get("GITHUB_OUTPUT")
    if out:
        with open(out, "a", encoding="utf-8") as fh:
            fh.write(f"done={'true' if done else 'false'}\n")
    return 0


# --------------------------------------------------------------------------
# 商品を選ぶ
# --------------------------------------------------------------------------
def get_catalog() -> list[dict]:
    import bobobird_shop as shop

    try:
        items = shop.fetch_catalog()
        shop.save_catalog(items)
    except shop.ShopError as exc:
        print(f"[注意] {exc}", file=sys.stderr)
        items = shop.load_cached_catalog()
    ok = shop.available(items)
    if not ok:
        unknown = [i for i in items if i.get("in_stock") is None]
        hint = ("（在庫の有無を判定できない商品が "
                f"{len(unknown)} 件ありました。ショップのページの作りが変わった可能性があります）") if unknown else ""
        raise RuntimeError("在庫のある商品が見つからないため、投稿しません。" + hint)
    return ok


def pick_items(items: list[dict], history: dict, seed: str) -> list[dict]:
    """最近使っていない・使った回数の少ない商品から順に並べる（先頭が第一候補）。"""
    posts = history["posts"]
    recent_n = max(0, min(RECENT_ITEMS, len(items) - 1))
    recent = {p.get("item_id") for p in posts[-recent_n:]} if recent_n else set()
    counts: dict[str, int] = {}
    for p in posts:
        counts[p.get("item_id", "")] = counts.get(p.get("item_id", ""), 0) + 1
    rng = random.Random(seed)
    order = list(items)
    rng.shuffle(order)
    order.sort(key=lambda i: (i["id"] in recent, counts.get(i["id"], 0)))
    return order


def download_images(item: dict, dest: Path, limit: int = 3) -> list[Path]:
    import requests
    from PIL import Image

    dest.mkdir(parents=True, exist_ok=True)
    out = []
    for n, url in enumerate(item["images"]):
        if len(out) >= limit:
            break
        path = dest / f"{item['id']}_{n}.jpg"
        try:
            resp = requests.get(url, timeout=60)
            resp.raise_for_status()
            with Image.open(io.BytesIO(resp.content)) as im:
                im = im.convert("RGB")
                if min(im.size) < 300:
                    print(f"[注意] 画像が小さいため使いません（{im.size[0]}x{im.size[1]}）: {url}")
                    continue
                im.save(path, quality=95)
        except Exception as exc:  # noqa: BLE001  1枚読めなくても他の画像で続ける
            print(f"[注意] 画像を読めませんでした（{type(exc).__name__}）: {url}", file=sys.stderr)
            continue
        out.append(path)
        time.sleep(0.5)
    return out


# --------------------------------------------------------------------------
# 投稿文
# --------------------------------------------------------------------------
def is_watch(item: dict) -> bool:
    return bool(re.search(r"時計|ウォッチ|watch", item.get("name", "") + item.get("description", ""), re.I))


def check_text(text: str, recent: list[str]) -> list[str]:
    problems = []
    if not (TEXT_MIN <= len(text) <= TEXT_MAX):
        problems.append(f"紹介文は{TEXT_MIN}〜{TEXT_MAX}文字にしてください（今は{len(text)}文字）")
    m = NG_WORDS.search(text)
    if m:
        problems.append(f"使えない表現「{m.group(0)}」が入っています（言い切り・価格・在庫・URL）")
    if "#" in text:
        problems.append("紹介文にハッシュタグを入れないでください")
    if text in recent:
        problems.append("最近の投稿と同じ紹介文です")
    return problems


def clean_tags(tags: list[str], item: dict) -> list[str]:
    out = []
    for t in tags:
        t = "#" + str(t).strip().lstrip("#＃").replace(" ", "")
        if TAG_RE.match(t) and len(t) <= 16 and t.upper() != BRAND_TAG and t not in out:
            out.append(t)
    if not is_watch(item):
        out = [t for t in out if not re.search(r"時計|ウォッチ", t)]
    return out[:5]


def image_block(path: Path) -> dict:
    from PIL import Image

    with Image.open(path) as im:
        im = im.convert("RGB")
        im.thumbnail((768, 768))
        buf = io.BytesIO()
        im.save(buf, format="JPEG", quality=85)
    return {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg",
                                         "data": base64.standard_b64encode(buf.getvalue()).decode()}}


SCHEMA = {
    "type": "object",
    "properties": {
        "text": {"type": "string", "description": "商品紹介文（15〜90文字・1〜2文）"},
        "tags": {"type": "array", "items": {"type": "string"},
                 "description": "ハッシュタグ候補を5〜7個（#BOBOBIRD 以外・日本語中心）。関係の強い順"},
    },
    "required": ["text", "tags"],
    "additionalProperties": False,
}


def ask_claude(item: dict, images: list[Path], recent: list[str], problems: list[str]) -> dict | None:
    api_key = os.environ.get("ANTHROPIC_API_KEY", "").strip()
    if not api_key:
        return None
    try:
        import anthropic
    except ImportError:
        return None
    rules = "\n".join(l for l in PROMPT_TXT.read_text(encoding="utf-8").splitlines()
                      if not l.startswith("#")) if PROMPT_TXT.exists() else ""
    lines = [
        "BOBOBIRD の Instagram リールに付ける、商品紹介文とハッシュタグを作ってください。",
        "画像はその商品の写真です。写真と、下の商品ページの情報から分かることだけを書いてください。",
        "",
        f"商品名: {item.get('name', '')}",
        f"商品ページの説明: {item.get('description', '')[:500]}",
        "",
        f"- 紹介文は{TEXT_MIN}〜{TEXT_MAX}文字・1〜2文。思わず手もとを想像したくなる、落ち着いた言葉で",
        "- 価格・在庫数・URL・ハッシュタグ・ブランド名は紹介文に入れない（別の行に自動で付きます）",
        "- ハッシュタグは日本語中心で、この商品に合うものを5〜7個（#BOBOBIRD は自動で付くので入れない）",
        "", "=== ブランドのルール（bobobird_prompt.txt）===", rules[:1500],
    ]
    if recent:
        lines += ["", "=== 最近の紹介文（同じ書き出し・言い回しは避ける）==="] + [f"- {t}" for t in recent]
    if problems:
        lines += ["", "=== 前回の案の問題点（直してください）==="] + [f"- {p}" for p in problems]
    content = [image_block(p) for p in images[:3]] + [{"type": "text", "text": "\n".join(lines)}]
    try:
        client = anthropic.Anthropic(api_key=api_key, timeout=90.0, max_retries=1)
        response = client.beta.messages.create(
            model=MODEL,
            max_tokens=2000,
            messages=[{"role": "user", "content": content}],
            output_config={"effort": "low", "format": {"type": "json_schema", "schema": SCHEMA}},
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
        )
    except anthropic.APIError as exc:
        print(f"[注意] Claude を使えなかったため、定型文で投稿文を作ります（{type(exc).__name__}）。",
              file=sys.stderr)
        return None
    if response.stop_reason in ("refusal", "max_tokens"):
        return None
    text = next((b.text for b in response.content if b.type == "text"), "")
    try:
        data = json.loads(text)
    except ValueError:
        return None
    return data if isinstance(data, dict) else None


def make_caption(item: dict, images: list[Path], history: dict, seed: str) -> dict:
    recent = [p.get("body", "") for p in history["posts"][-10:] if p.get("body")]
    problems: list[str] = []
    for attempt in range(2):
        data = ask_claude(item, images, recent, problems)
        if not data:
            break
        body = re.sub(r"\s+", " ", str(data.get("text", ""))).strip().strip("「」\"'")
        tags = clean_tags(list(data.get("tags", [])), item)
        problems = check_text(body, recent)
        if len(tags) < 2:
            problems.append("この商品に合うハッシュタグを日本語で5個以上ください")
        if not problems:
            return {"body": body, "tags": tags, "source": "ai"}
        print(f"[情報] 紹介文の案を作り直します（{attempt + 1}回目）: {' / '.join(problems)}")
    rng = random.Random(seed)
    texts = [t for t in FALLBACK_TEXTS if t not in recent and (is_watch(item) or "時計" not in t)]
    body = rng.choice(texts or ["自然のぬくもりを、毎日の手もとに。"])
    pool = (WATCH_TAGS if is_watch(item) else []) + GIFT_TAGS
    tags = rng.sample(pool, k=min(4, len(pool)))
    return {"body": body, "tags": tags, "source": "template"}


def build_caption(item: dict, cap: dict) -> str:
    tags = " ".join([BRAND_TAG] + cap["tags"])
    return f"{cap['body']}\n\n{item['name']}\n\n{FOOTER}\n\n{tags}"


# --------------------------------------------------------------------------
# Instagram（Meta 公式 API）
# --------------------------------------------------------------------------
class GraphError(RuntimeError):
    def __init__(self, message: str, code: int | None = None, transient: bool = False):
        super().__init__(message)
        self.code = code
        self.transient = transient


HINTS = {
    190: "アクセストークンが無効か期限切れです。BOBOBIRD_IG_ACCESS_TOKEN を作り直してください。",
    10: "権限が足りません。instagram_content_publish などの権限をトークンに付けてください。",
    200: "権限が足りません。instagram_content_publish などの権限をトークンに付けてください。",
    4: "APIの利用回数の上限に達しました。時間をおいて再実行してください。",
    17: "APIの利用回数の上限に達しました。時間をおいて再実行してください。",
    32: "APIの利用回数の上限に達しました。時間をおいて再実行してください。",
}


class Graph:
    def __init__(self, token: str):
        self.token = token

    def call(self, method: str, path: str, **params) -> dict:
        import requests

        params["access_token"] = self.token
        url = f"{GRAPH_BASE}/{path.lstrip('/')}"
        try:
            resp = (requests.get(url, params=params, timeout=60) if method == "GET"
                    else requests.post(url, data=params, timeout=120))
        except requests.RequestException as exc:
            # 例外メッセージに URL（トークン付き）が入ることがあるので伏せる
            raise GraphError(f"通信エラー: {type(exc).__name__}", transient=True) from None
        try:
            payload = resp.json()
        except ValueError:
            payload = {}
        if resp.status_code >= 400 or "error" in payload:
            err = payload.get("error", {})
            code = err.get("code")
            msg = err.get("error_user_msg") or err.get("message") or resp.text[:300]
            hint = HINTS.get(code or -1, "")
            raise GraphError(f"{msg}（code={code}）" + (f"\n→ {hint}" if hint else ""), code,
                             resp.status_code >= 500 or code in (1, 2) or bool(err.get("is_transient")))
        return payload


def with_retry(func, attempts: int = 3):
    for i in range(attempts):
        try:
            return func()
        except GraphError as exc:
            if not exc.transient or i == attempts - 1:
                raise
            time.sleep(5 * (2 ** i))


def get_token() -> str:
    token = os.environ.get("BOBOBIRD_IG_ACCESS_TOKEN", "").strip()
    if not token:
        # 同じ Meta ビジネスで @bobobird_jp も割り当てていれば、MAMC と同じトークンで投稿できる。
        # 投稿先は check_account で必ず @bobobird_jp か確かめるので、MAMC に投稿されることはない
        token = os.environ.get("MAMC_IG_ACCESS_TOKEN", "").strip()
        if token:
            print("[情報] BOBOBIRD 専用のトークンが無いため、MAMC と同じトークンで @bobobird_jp を探します。")
    if not token:
        raise SystemExit(
            "Instagram のアクセストークン（BOBOBIRD_IG_ACCESS_TOKEN）が設定されていないため、投稿を中止しました。\n"
            "手順は BOBOBIRD_INSTAGRAM_README.md を見てください。")
    return token


def check_account(graph: Graph) -> str:
    ig_id = os.environ.get("BOBOBIRD_IG_USER_ID", "").strip()
    if not ig_id:
        pages = graph.call("GET", "me/accounts", fields="name,instagram_business_account{id,username}", limit=100)
        for page in pages.get("data", []):
            acct = page.get("instagram_business_account") or {}
            if acct:
                print(f"[情報] Facebookページ「{page.get('name')}」→ Instagram @{acct.get('username')}")
            if acct.get("username", "").lower() == USERNAME:
                ig_id = acct["id"]
        if not ig_id:
            raise SystemExit(
                f"このトークンから @{USERNAME} の Instagram ビジネスアカウントが見つかりません。\n"
                "・@bobobird_jp がプロアカウントで、Facebookページと連携されているか\n"
                "・トークンにそのFacebookページへのアクセス権があるか\nを確認してください。")
    username = graph.call("GET", ig_id, fields="id,username").get("username", "")
    if username.lower() != USERNAME:
        raise SystemExit(f"投稿を中止しました。トークンのアカウントは @{username} ですが、投稿先は @{USERNAME} です。")
    print(f"[情報] 投稿先アカウントを確認しました: @{username}")
    return ig_id


def verify_auth_only() -> int:
    graph = Graph(get_token())
    try:
        ig_id = check_account(graph)
        limit = graph.call("GET", f"{ig_id}/content_publishing_limit", fields="quota_usage,config")
        usage = (limit.get("data") or [{}])[0]
        print(f"投稿の権限: OK（直近24時間のAPI投稿数: {usage.get('quota_usage', '?')}）")
    except GraphError as exc:
        raise SystemExit(f"確認に失敗しました: {exc}")
    print(f"\n@{USERNAME} へ投稿できる状態です。※このコマンドは投稿を行いません。")
    return 0


def recent_media(graph: Graph, ig_id: str, limit: int = 10) -> list[dict]:
    return graph.call("GET", f"{ig_id}/media", fields="id,caption,timestamp,permalink", limit=limit).get("data", [])


def media_time(item: dict) -> datetime | None:
    try:
        return datetime.strptime(item.get("timestamp", ""), "%Y-%m-%dT%H:%M:%S%z").astimezone(JST)
    except ValueError:
        return None


def auto_post_in_slot(graph: Graph, ig_id: str, slot: date) -> dict | None:
    for m in recent_media(graph, ig_id):
        dt = media_time(m)
        if dt and slot_of(dt) == slot and SIGNATURE in (m.get("caption") or ""):
            return m
    return None


def recent_auto_post(graph: Graph, ig_id: str, minutes: int) -> dict | None:
    limit = datetime.now(JST) - timedelta(minutes=minutes)
    for m in recent_media(graph, ig_id, 5):
        dt = media_time(m)
        if dt and dt >= limit and SIGNATURE in (m.get("caption") or ""):
            return m
    return None


def publish_reel(graph: Graph, ig_id: str, video: Path, caption: str) -> dict:
    import requests

    res = with_retry(lambda: graph.call(
        "POST", f"{ig_id}/media", media_type="REELS", upload_type="resumable",
        caption=caption, share_to_feed="true", thumb_offset=str(REEL_COVER_MS)))
    container_id = res["id"]
    url = res.get("uri") or f"{RUPLOAD_BASE}/{container_id}"
    size = video.stat().st_size
    for i in range(3):
        try:
            with video.open("rb") as fh:
                resp = requests.post(url, data=fh, timeout=600, headers={
                    "Authorization": f"OAuth {graph.token}", "offset": "0", "file_size": str(size)})
            if resp.status_code < 400:
                break
            err = f"{resp.status_code} {resp.text[:200]}"
            if resp.status_code < 500:
                raise GraphError(f"動画のアップロードに失敗しました: {err}")
        except requests.RequestException as exc:
            err = type(exc).__name__
        if i == 2:
            raise GraphError(f"動画のアップロードに失敗しました: {err}")
        time.sleep(10 * (i + 1))
    print(f"[情報] 動画をアップロードしました（{size / 1_000_000:.1f}MB）")
    for _ in range(60):
        status = graph.call("GET", container_id, fields="status_code,status")
        if status.get("status_code") == "FINISHED":
            break
        if status.get("status_code") in ("ERROR", "EXPIRED"):
            raise GraphError(f"動画の処理に失敗しました: {status.get('status')}")
        time.sleep(10)
    else:
        raise GraphError("動画の処理が10分以内に終わりませんでした。")
    try:
        media_id = graph.call("POST", f"{ig_id}/media_publish", creation_id=container_id)["id"]
    except GraphError as exc:
        # 応答がエラーでも実際には公開されていることがある。二重投稿しないよう確かめる
        time.sleep(15)
        found = next((m for m in recent_media(graph, ig_id, 5)
                      if (m.get("caption") or "").strip() == caption.strip()), None)
        if not found:
            raise
        print(f"[情報] 公開の応答はエラーでしたが、投稿は完了していました（{exc}）。")
        media_id = found["id"]
    info = graph.call("GET", media_id, fields="id,permalink")
    return {"media_id": media_id, "permalink": info.get("permalink", "")}


def wait_for_post_time(now: datetime) -> None:
    """19:30〜20:00 に起動したときだけ 20:00 まで待つ。遅れた起動はすぐ投稿する。"""
    target = now.replace(hour=POST_HOUR, minute=0, second=0, microsecond=0)
    if timedelta(0) < target - now <= timedelta(minutes=EARLY_WAIT_MINUTES):
        print(f"[情報] {POST_HOUR}:00 まで {int((target - now).total_seconds())} 秒待ちます。")
        time.sleep((target - now).total_seconds())


# --------------------------------------------------------------------------
# メイン
# --------------------------------------------------------------------------
def make_post(history: dict, now: datetime, work: Path, item_id: str | None) -> dict:
    import bobobird_reel_video as video
    from PIL import Image

    items = get_catalog()
    if item_id:
        items = [i for i in items if i["id"] == item_id] or items
    seed = slot_of(now).isoformat()
    last_error = ""
    for item in pick_items(items, history, seed)[:5]:
        print(f"\n[商品] {item['name']}（{item['url']}）")
        images = download_images(item, work / "images")
        for path in images:
            with Image.open(path) as im:
                print(f"[情報] 画像 {path.name}: {im.size[0]}x{im.size[1]}")
        if not images:
            last_error = "商品の画像を読めませんでした"
            continue
        tracks = video.bgm_tracks()
        last_bgm = next((p.get("bgm") for p in reversed(history["posts"]) if p.get("bgm")), None)
        names = [t.stem for t in tracks]
        bgm = tracks[(names.index(last_bgm) + 1) % len(tracks)] if last_bgm in names else (
            tracks[0] if tracks else None)
        out = work / "bobobird_reel.mp4"
        started = time.time()
        print(f"[情報] 画像 {len(images)} 枚で動画を作ります。")
        try:
            info = video.make_reel(images, out, bgm)
            print(f"[情報] 動画ができました（{time.time() - started:.0f}秒）: {info}")
        except (ValueError, RuntimeError, OSError) as exc:
            last_error = f"動画を作れませんでした: {exc}"
            print(f"[注意] {last_error} → 別の商品で試します", file=sys.stderr)
            continue
        started = time.time()
        cap = make_caption(item, images, history, seed)
        print(f"[情報] 投稿文ができました（{cap['source']}・{time.time() - started:.0f}秒）")
        return {"item": item, "video": out, "video_info": info, "cap": cap,
                "caption": build_caption(item, cap), "images": [str(p) for p in images]}
    raise RuntimeError(last_error or "投稿できる商品がありませんでした。")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dry-run", action="store_true", help="投稿せず、動画と投稿文を作るだけ")
    ap.add_argument("--verify-auth", action="store_true", help="トークンと権限の確認だけ")
    ap.add_argument("--status", action="store_true", help="今の投稿枠で投稿済みか")
    ap.add_argument("--scheduled", action="store_true", help="定期実行（20:00 まで待つ）")
    ap.add_argument("--force-post", action="store_true", help="この枠で投稿済みでも投稿する（手動）")
    ap.add_argument("--item", help="商品ID（/items/ のあとの数字）を指定して試す")
    ap.add_argument("--work-dir", default=os.environ.get("RUNNER_TEMP", "/tmp") + "/bobobird")
    args = ap.parse_args()

    if args.status:
        return status_only()
    if args.verify_auth:
        return verify_auth_only()

    now = datetime.now(JST)
    slot = slot_of(now)
    history = load_history()
    if not args.dry_run and not args.force_post:
        done = posted_in_slot(history, slot)
        if done:
            print(f"[情報] この投稿枠（{slot}）はすでに投稿済みです: {done.get('permalink', '')}")
            return 0

    graph = ig_id = None
    if not args.dry_run:
        # 動画を作る前に、トークンと投稿先を確かめる（長い処理のあとで失敗しないように）
        graph = Graph(get_token())
        try:
            ig_id = check_account(graph)
            dup = (recent_auto_post(graph, ig_id, FORCE_GUARD_MINUTES) if args.force_post
                   else auto_post_in_slot(graph, ig_id, slot))
        except GraphError as exc:
            record_error(history, "アカウントの確認", str(exc))
            return 1
        if dup:
            print(f"[情報] Instagram 上にすでに自動投稿があるため、投稿しません: {dup.get('permalink')}")
            return 0

    work = Path(args.work_dir)
    work.mkdir(parents=True, exist_ok=True)
    try:
        post = make_post(history, now, work, args.item)
    except RuntimeError as exc:
        if not args.dry_run:
            record_error(history, "準備", str(exc))
        else:
            print(f"[エラー] {exc}", file=sys.stderr)
        return 1

    print("\n========== 投稿内容 ==========")
    print(post["caption"])
    print("==============================")
    print(f"動画: {post['video']}（{post['video_info'].get('seconds')}秒・BGM: {post['video_info'].get('bgm')}）")
    print(f"紹介文の作り方: {post['cap']['source']}")
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as fh:
            fh.write(f"### {'🧪 テスト（投稿していません）' if args.dry_run else '📮 投稿内容'}\n\n"
                     f"商品: [{post['item']['name']}]({post['item']['url']})\n\n```\n{post['caption']}\n```\n\n")
    if args.dry_run:
        print("\n[テスト] 投稿はしていません。動画は Actions の画面の Artifacts からダウンロードできます。")
        return 0

    if args.scheduled:
        wait_for_post_time(datetime.now(JST))
    try:
        result = publish_reel(graph, ig_id, post["video"], post["caption"])
    except GraphError as exc:
        record_error(history, "投稿", str(exc))
        return 1
    history["posts"].append({
        "date": datetime.now(JST).isoformat(timespec="seconds"),
        "slot": slot.isoformat(),
        "item_id": post["item"]["id"],
        "name": post["item"]["name"],
        "url": post["item"]["url"],
        "body": post["cap"]["body"],
        "tags": post["cap"]["tags"],
        "caption_source": post["cap"]["source"],
        "bgm": post["video_info"].get("bgm"),
        "seconds": post["video_info"].get("seconds"),
        **result,
    })
    save_history(history)
    print(f"\n✅ 投稿しました: {result.get('permalink')}")
    if summary:
        with open(summary, "a", encoding="utf-8") as fh:
            fh.write(f"✅ 投稿しました: {result.get('permalink')}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
