#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""BOBOBIRD の BASE ショップ（https://bobobird.shopselect.net/）から、在庫のある商品を取り出す。

    1. ショップのトップページ（と 2ページ目以降）から商品ページ（/items/数字）の一覧を集める
    2. 商品ページを1つずつ開き、商品名・価格・説明・画像・在庫の有無を読む
    3. 在庫のある商品だけを返す。読み取った一覧は bobobird_products.json に保存する

ショップに負担をかけないよう、ページは1件ずつ間をあけて読み、1回に読む商品数にも上限を付ける。
ショップが一時的に応答しないときは、3日以内に保存した一覧を使う（それより古ければ使わない）。

単体で試す:
    python scripts/bobobird_shop.py            # 在庫のある商品の一覧を表示
    python scripts/bobobird_shop.py --save     # 一覧を bobobird_products.json に保存
"""

from __future__ import annotations

import argparse
import html
import json
import re
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
JST = timezone(timedelta(hours=9))
SHOP_URL = "https://bobobird.shopselect.net"
CATALOG_JSON = ROOT / "bobobird_products.json"
USER_AGENT = "BOBOBIRD-autopost/1.0 (+https://github.com/asdflkj0724-blip/kmk-imgs)"

MAX_LIST_PAGES = 15      # 一覧ページを何ページまで見るか
MAX_ITEMS = 150          # 1回に開く商品ページの上限
PAUSE = 1.5              # ページを読む間隔（秒）
CACHE_MAX_AGE = timedelta(days=3)

IMG_RE = re.compile(
    r"https://baseec-img-mng\.akamaized\.net/images/item/(?:origin|\w+)/[^\"'\s<>()\\]+?\.(?:jpe?g|png|webp)",
    re.I)
SOLD_RE = re.compile(r"SOLD\s*OUT|売り切れ|在庫切れ|在庫なし|品切れ", re.I)
# 投稿の対象は BOBOBIRD の商品だけ（木製・竹製の腕時計やウォッチボックスなど）。
# ショップにある別ブランド（ANJERO の革小物など）は投稿しない。
OWN_RE = re.compile(r"BOBOBIRD|ボボバード|木製|竹製|天然木|ウッド|wood", re.I)
OTHER_BRAND_RE = re.compile(r"ANJERO|アンジェロ", re.I)
CART_RE = re.compile(r"カートに入れる|カートへ入れる|購入手続きへ|今すぐ購入|add[\s_-]?to[\s_-]?cart", re.I)


class ShopError(RuntimeError):
    pass


# --------------------------------------------------------------------------
# 通信
# --------------------------------------------------------------------------
def get(url: str, session=None, tries: int = 4) -> str:
    import requests

    s = session or requests
    last = ""
    for i in range(tries):
        try:
            resp = s.get(url, timeout=30, headers={"User-Agent": USER_AGENT,
                                                   "Accept-Language": "ja,en;q=0.5"})
        except requests.RequestException as exc:
            last = f"通信エラー: {type(exc).__name__}"
        else:
            if resp.status_code == 200:
                resp.encoding = resp.encoding or "utf-8"
                if resp.encoding.lower() in ("iso-8859-1", "ascii"):
                    resp.encoding = "utf-8"
                return resp.text
            if resp.status_code == 404:
                raise ShopError(f"ページがありません（404）: {url}")
            last = f"HTTP {resp.status_code}: {resp.text[:80].strip()}"
        if i < tries - 1:
            wait = 20 * (i + 1)
            print(f"[情報] ショップが応答しません（{last}）。{wait} 秒後に再試行します: {url}")
            time.sleep(wait)
    raise ShopError(f"ショップのページを読めませんでした（{last}）: {url}")


# --------------------------------------------------------------------------
# 読み取り
# --------------------------------------------------------------------------
def item_ids(page: str) -> list[str]:
    ids = re.findall(r"(?:shopselect\.net)?/items/(\d{4,})", page)
    return list(dict.fromkeys(ids))


def meta(page: str, prop: str) -> str:
    for pat in (rf'<meta[^>]+(?:property|name)=["\']{re.escape(prop)}["\'][^>]*content=["\']([^"\']*)',
                rf'<meta[^>]+content=["\']([^"\']*)["\'][^>]*(?:property|name)=["\']{re.escape(prop)}["\']'):
        m = re.search(pat, page, re.I)
        if m:
            return html.unescape(m.group(1)).strip()
    return ""


def json_ld(page: str) -> list[dict]:
    out = []
    for raw in re.findall(r'<script[^>]+application/ld\+json[^>]*>(.*?)</script>', page, re.S | re.I):
        try:
            data = json.loads(raw.strip())
        except ValueError:
            continue
        stack = data if isinstance(data, list) else [data]
        while stack:
            d = stack.pop()
            if isinstance(d, dict):
                out.append(d)
                for v in d.values():
                    if isinstance(v, (list, dict)):
                        stack.extend(v if isinstance(v, list) else [v])
            elif isinstance(d, list):
                stack.extend(d)
    return out


def visible_text(page: str) -> str:
    page = re.sub(r"<(script|style|noscript|template)[^>]*>.*?</\1>", " ", page, flags=re.S | re.I)
    page = re.sub(r"<[^>]+>", " ", page)
    return re.sub(r"\s+", " ", html.unescape(page))


def stock_of(page: str) -> tuple[bool | None, str]:
    """在庫があれば True・無ければ False・分からなければ None と、判定に使った手がかり。"""
    for d in json_ld(page):
        av = d.get("availability")
        if isinstance(av, str):
            if re.search(r"InStock|LimitedAvailability|PreOrder", av):
                return True, f"JSON-LD availability={av}"
            if re.search(r"OutOfStock|SoldOut|Discontinued", av):
                return False, f"JSON-LD availability={av}"
    m = re.search(r'itemprop=["\']availability["\'][^>]*(?:href|content)=["\']([^"\']+)', page, re.I)
    if m:
        return ("InStock" in m.group(1)), f"itemprop availability={m.group(1)}"
    stocks = [int(x) for x in re.findall(r'"stock"\s*:\s*"?(\d+)', page)]
    if stocks:
        return sum(stocks) > 0, f"stock={stocks}"
    text = visible_text(page)
    sold, cart = SOLD_RE.search(text), CART_RE.search(text)
    if sold and not cart:
        return False, f"文字「{sold.group(0)}」"
    if cart and not sold:
        return True, f"文字「{cart.group(0)}」"
    if cart and sold:
        return True, "カートのボタンあり（売り切れの文字も含む：バリエーションの一部が売り切れ）"
    return None, "手がかりなし"


def price_of(page: str) -> int | None:
    for d in json_ld(page):
        p = d.get("price") or d.get("lowPrice")
        if p not in (None, ""):
            try:
                return int(float(str(p).replace(",", "")))
            except ValueError:
                pass
    for prop in ("product:price:amount", "og:price:amount"):
        v = meta(page, prop)
        if v:
            try:
                return int(float(v.replace(",", "")))
            except ValueError:
                pass
    m = re.search(r"[¥￥]\s*([\d,]{3,})", visible_text(page))
    return int(m.group(1).replace(",", "")) if m else None


def parse_item(item_id: str, page: str) -> dict:
    title = meta(page, "og:title")
    if not title:
        m = re.search(r"<title>(.*?)</title>", page, re.S | re.I)
        title = html.unescape(m.group(1)).strip() if m else ""
    # 「商品名 | ショップ名」の形からショップ名を外す
    name = re.split(r"\s*[|｜]\s*", title)[0].strip() or title
    images = list(dict.fromkeys(u.replace("\\/", "/") for u in IMG_RE.findall(page.replace("\\/", "/"))))
    og = meta(page, "og:image")
    if og and og not in images:
        images.append(og)
    # 同じ写真の大きさ違いを1つにまとめる（ファイル名で比べ、origin を優先）
    by_file: dict[str, str] = {}
    for u in images:
        key = u.rsplit("/", 1)[-1].split("?")[0]
        if key not in by_file:
            by_file[key] = u
    images = list(by_file.values())
    in_stock, how = stock_of(page)
    desc = meta(page, "og:description") or meta(page, "description")
    return {
        "id": item_id,
        "url": f"{SHOP_URL}/items/{item_id}",
        "name": name,
        "price": price_of(page),
        "description": desc[:600],
        "images": images[:8],
        "in_stock": in_stock,
        "stock_hint": how,
    }


# --------------------------------------------------------------------------
# 一覧
# --------------------------------------------------------------------------
def fetch_catalog(max_items: int = MAX_ITEMS, verbose: bool = True) -> list[dict]:
    import requests

    session = requests.Session()
    ids: list[str] = []
    for n in range(1, MAX_LIST_PAGES + 1):
        url = SHOP_URL + "/" if n == 1 else f"{SHOP_URL}/?page={n}"
        try:
            page = get(url, session)
        except ShopError:
            if n == 1:
                raise
            break
        new = [i for i in item_ids(page) if i not in ids]
        if verbose:
            print(f"[ショップ] 一覧 {n}ページ目: 商品 {len(new)} 件")
        if not new:
            break
        ids += new
        if len(ids) >= max_items:
            break
        time.sleep(PAUSE)
    if not ids:
        raise ShopError("ショップのページに商品が見つかりませんでした（ページの作りが変わった可能性があります）。")

    items = []
    for item_id in ids[:max_items]:
        time.sleep(PAUSE)
        try:
            item = parse_item(item_id, get(f"{SHOP_URL}/items/{item_id}", session))
        except ShopError as exc:
            print(f"[注意] {exc}", file=sys.stderr)
            continue
        if verbose:
            mark = {True: "在庫あり", False: "売り切れ", None: "不明"}[item["in_stock"]]
            if not is_bobobird(item):
                mark += "・BOBOBIRD以外のため対象外"
            print(f"[ショップ] {item_id} {mark}（{item['stock_hint']}） 画像{len(item['images'])}枚 "
                  f"{item['price'] or '-'}円 {item['name'][:40]}")
        items.append(item)
    return items


def save_catalog(items: list[dict]) -> None:
    CATALOG_JSON.write_text(json.dumps(
        {"updated_at": datetime.now(JST).isoformat(timespec="seconds"), "items": items},
        ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def load_cached_catalog() -> list[dict]:
    """3日以内に保存した一覧（ショップが一時的に応答しないときの予備）。"""
    try:
        data = json.loads(CATALOG_JSON.read_text(encoding="utf-8"))
        updated = datetime.fromisoformat(data["updated_at"])
    except (OSError, ValueError, KeyError, TypeError):
        return []
    if datetime.now(JST) - updated > CACHE_MAX_AGE:
        print(f"[注意] 保存済みの商品一覧が古いため使いません（{updated:%m/%d %H:%M}）。", file=sys.stderr)
        return []
    print(f"[情報] {updated:%m/%d %H:%M} に保存した商品一覧を使います。")
    return data.get("items", [])


def is_bobobird(item: dict) -> bool:
    """BOBOBIRD の商品か（別ブランドの名前が無く、BOBOBIRD・木製・竹製などの言葉がある）。"""
    text = f"{item.get('name', '')} {item.get('description', '')}"
    return bool(OWN_RE.search(text)) and not OTHER_BRAND_RE.search(text)


def available(items: list[dict]) -> list[dict]:
    """在庫があり、画像のある BOBOBIRD の商品。"""
    return [i for i in items if i.get("in_stock") is True and i.get("images") and is_bobobird(i)]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--save", action="store_true", help="一覧を bobobird_products.json に保存する")
    ap.add_argument("--max-items", type=int, default=MAX_ITEMS)
    args = ap.parse_args()
    items = fetch_catalog(args.max_items)
    ok = available(items)
    unknown = [i for i in items if i.get("in_stock") is None]
    print(f"\n商品 {len(items)} 件のうち、投稿できる BOBOBIRD の商品（在庫あり）{len(ok)} 件・"
          f"在庫を判定できず {len(unknown)} 件")
    if args.save:
        save_catalog(items)
        print(f"保存しました: {CATALOG_JSON.name}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
