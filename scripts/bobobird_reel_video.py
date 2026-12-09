#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""BOBOBIRD（腕時計）の商品画像から、Instagram リール用の縦型動画（1080x1920）を作る。

前半（8秒・30fps）は商品画像から毎回作り、後半は共通の動画（bobobird_assets/outro.mp4・
森と BOBOBIRD のロゴ・約3秒）をつなげる。共通の動画が無いときは前半だけで投稿する。
BGM は最初から最後まで流す（後半の動画に音が無いため）。

前半の構成（文字・価格は入れない。商品の映像だけ）:
    0.0〜2.2秒  1枚目の全体 → ゆっくり寄る
    2.2〜4.4秒  1枚目の文字盤まわりに大きく寄って横に動く（木目・文字盤の質感）
    4.4〜6.2秒  2枚目（無ければ1枚目のベルトまわり）→ 少し引く
    6.2〜8.0秒  3枚目（無ければ1枚目）の全体
    シーンのつなぎは 0.4 秒のクロスフェード

【見せ方のルール】
    ・商品の色・木目・形は変えない（左右反転・色補正・フィルター・変形は使わない。拡大は縦横同じ倍率だけ）
    ・写真の中の商品の範囲（背景色と違う部分）を自動で見つけ、切れない大きさで画面に置く
    ・写真が画面より小さい部分は、写真の背景と同じ色でなめらかにつなぐ
    ・寄り（ディテール）は元の画像の 1.8 倍まで（画質が粗くならないように）
    ・動画の中に文字は入れない（商品名・価格・紹介文はキャプションに書く）

単体で試す:
    python scripts/bobobird_reel_video.py out.mp4 a.jpg b.jpg c.jpg
"""

from __future__ import annotations

import json
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

W, H = 1080, 1920
FPS = 30
FADE = 0.4
FRONT = 8.0                        # 前半の長さ（秒）
SCENES = (0.0, 2.2, 4.4, 6.2, FRONT)

ROOT = Path(__file__).resolve().parent.parent
OUTRO = ROOT / "bobobird_assets" / "outro.mp4"
BGM_DIR = ROOT / "mamc_bgm"        # 自社で作曲した BGM（Owned by FABMIC）を共用する

SUBJECT_TOP = 0.20                 # 商品を置く範囲（画面の高さに対する割合）。
SUBJECT_BOTTOM = 0.76              # 下は Instagram のキャプション表示と重なるので少し空ける
SUBJECT_DIFF = 30
SUBJECT_MIN_SHARE = 0.02
MAX_UPSCALE = 1.8


# --------------------------------------------------------------------------
# 写真の準備
# --------------------------------------------------------------------------
def load_rgb(path: Path) -> Image.Image:
    with Image.open(path) as im:
        im.load()
        if im.mode in ("RGBA", "LA", "P"):
            im = im.convert("RGBA")
            bg = Image.new("RGB", im.size, (255, 255, 255))
            bg.paste(im, mask=im.split()[-1])
            return bg
        return im.convert("RGB")


def edge_color(a: np.ndarray) -> np.ndarray:
    edges = np.concatenate([a[0], a[-1], a[:, 0], a[:, -1]])
    return np.median(edges, axis=0)


def subject_box(a: np.ndarray, bg: np.ndarray) -> tuple[int, int, int, int]:
    """背景色と違う部分（商品）の範囲 (x0, y0, x1, y1)。見つからなければ画像全体。"""
    h, w = a.shape[:2]
    diff = np.abs(a.astype(np.int16) - bg.astype(np.int16)).max(axis=2) > SUBJECT_DIFF
    cols = np.where(diff.mean(axis=0) > SUBJECT_MIN_SHARE)[0]
    rows = np.where(diff.mean(axis=1) > SUBJECT_MIN_SHARE)[0]
    if len(cols) < w * 0.05 or len(rows) < h * 0.05:
        return 0, 0, w, h
    return int(cols[0]), int(rows[0]), int(cols[-1]) + 1, int(rows[-1]) + 1


@dataclass
class Stage:
    """縦長（9:16）の舞台。写真を置き、周りを背景色で埋めたもの。座標は舞台の画素。"""
    img: Image.Image
    subject: tuple[float, float, float, float]
    plain_bg: bool          # 背景が無地（スタジオ写真）か
    src_scale: float        # 舞台1画素あたりの元画像の画素数（拡大の上限の計算用）


def build_stage(path: Path) -> Stage:
    src = load_rgb(path)
    a = np.asarray(src)
    bg = edge_color(a)
    edges = np.concatenate([a[0], a[-1], a[:, 0], a[:, -1]]).astype(np.int16)
    plain = float(np.abs(edges - bg).max(axis=1).mean()) < 18
    sw, sh = src.size
    x0, y0, x1, y1 = subject_box(a, bg) if plain else (0, 0, sw, sh)
    bw, bh = x1 - x0, y1 - y0
    if plain:
        # 商品を、文字の範囲より下（画面の上から SUBJECT_TOP〜SUBJECT_BOTTOM）に収める
        span = SUBJECT_BOTTOM - SUBJECT_TOP
        stage_w = max(bw / 0.84, bh / span * W / H)
        cx = (x0 + x1) / 2
        stage_h = stage_w * H / W
        # 商品の中心を、使える範囲の中心に置く
        left = cx - stage_w / 2
        top = (y0 + y1) / 2 - stage_h * (SUBJECT_TOP + span / 2)
    else:
        # 背景のある写真（着用・風景）は、写真全体が入る大きさにして上下を背景色でつなぐ
        stage_w = max(sw, sh * W / H)
        stage_h = stage_w * H / W
        left, top = (sw - stage_w) / 2, (sh - stage_h) * 0.62
    # 舞台を出力の大きさの画素で描く（写真を拡大しすぎないよう、元の解像度も考慮）
    scale = W / stage_w
    if scale > MAX_UPSCALE:
        # 商品が小さく写った写真は、拡大しすぎない（粗くなる・重くなる）。そのぶん商品は小さめに映す
        grow = scale / MAX_UPSCALE
        left -= stage_w * (grow - 1) / 2
        top -= stage_h * (grow - 1) / 2
        stage_w, stage_h = stage_w * grow, stage_h * grow
        scale = W / stage_w
    canvas = Image.new("RGB", (W, H), tuple(int(c) for c in bg))
    pw, ph = round(sw * scale), round(sh * scale)
    photo = src.resize((pw, ph), Image.LANCZOS)
    px, py = round(-left * scale), round(-top * scale)
    if not plain:
        # 写真の上下の端を背景色になじませる
        mask = Image.new("L", (pw, ph), 255)
        feather = max(1, min(80, ph // 12))
        draw = ImageDraw.Draw(mask)
        for i in range(feather):
            v = int(255 * (i + 1) / feather)
            draw.line([(0, i), (pw, i)], fill=v)
            draw.line([(0, ph - 1 - i), (pw, ph - 1 - i)], fill=v)
        canvas.paste(photo, (px, py), mask)
    else:
        canvas.paste(photo, (px, py))
    subject = ((x0 - left) * scale, (y0 - top) * scale, (x1 - left) * scale, (y1 - top) * scale)
    return Stage(canvas, subject, plain, 1 / scale)


# --------------------------------------------------------------------------
# カメラの動き（舞台の中の切り出し範囲）
# --------------------------------------------------------------------------
Rect = tuple[float, float, float, float]   # 中心x, 中心y, 幅（高さは 16:9 で決まる）, 未使用


def full_rect() -> Rect:
    return (W / 2, H / 2, W, 0)


def zoom_rect(stage: Stage, zoom: float, fx: float = 0.5, fy: float = 0.5) -> Rect:
    """商品の範囲の中の点 (fx, fy) を中心に、zoom 倍に寄る。拡大しすぎないよう上限を付ける。"""
    # 画面1画素あたりの元画像の画素数が 1/MAX_UPSCALE を下回らない範囲で寄る
    zoom = max(1.0, min(zoom, MAX_UPSCALE * stage.src_scale))
    x0, y0, x1, y1 = stage.subject
    cx, cy = x0 + (x1 - x0) * fx, y0 + (y1 - y0) * fy
    w = W / zoom
    h = w * H / W
    cx = min(max(cx, w / 2), W - w / 2)
    cy = min(max(cy, h / 2), H - h / 2)
    return (cx, cy, w, 0)


def lerp(a: Rect, b: Rect, u: float) -> Rect:
    return tuple(x + (y - x) * u for x, y in zip(a, b))  # type: ignore[return-value]


def ease(t: float) -> float:
    t = min(max(t, 0.0), 1.0)
    return t * t * (3 - 2 * t)


def shoot(stage: Stage, r: Rect) -> Image.Image:
    cx, cy, w, _ = r
    h = w * H / W
    return stage.img.resize((W, H), Image.BICUBIC, box=(cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2))


# --------------------------------------------------------------------------
# 動画（前半：商品の映像だけ。文字・価格は入れない）
# --------------------------------------------------------------------------
@dataclass
class Shot:
    stage: Stage
    a: Rect
    b: Rect
    t0: float
    t1: float


class Reel:
    def __init__(self, images: list[Path]):
        stages = [build_stage(p) for p in images[:3]]
        s1 = stages[0]
        s2 = stages[1] if len(stages) > 1 else s1
        s3 = stages[2] if len(stages) > 2 else s1
        t = SCENES
        # 文字盤は商品の範囲の中央付近にあることが多い。寄って左右にゆっくり動く
        self.shots = [
            Shot(s1, full_rect(), zoom_rect(s1, 1.12), t[0], t[1] + FADE),
            Shot(s1, zoom_rect(s1, 1.75, 0.42, 0.5), zoom_rect(s1, 1.75, 0.58, 0.5), t[1], t[2] + FADE),
            Shot(s2, zoom_rect(s2, 1.3) if s2 is not s1 else zoom_rect(s1, 1.5, 0.5, 0.75),
                 full_rect() if s2 is not s1 else zoom_rect(s1, 1.2, 0.5, 0.6), t[2], t[3] + FADE),
            Shot(s3, zoom_rect(s3, 1.08), full_rect(), t[3], t[4]),
        ]

    def frame(self, t: float) -> Image.Image:
        frame = None
        for sh in self.shots:
            if sh.t0 - 1e-6 <= t < sh.t1 or (sh is self.shots[-1] and t >= sh.t0):
                u = ease((t - sh.t0) / max(sh.t1 - sh.t0, 1e-6))
                img = shoot(sh.stage, lerp(sh.a, sh.b, u))
                if frame is None:
                    frame = img
                else:
                    k = min(max((t - sh.t0) / FADE, 0.0), 1.0)
                    frame = Image.blend(frame, img, k)
        return frame if frame is not None else shoot(self.shots[-1].stage, self.shots[-1].b)

    def check(self) -> list[str]:
        """投稿前の検証。問題があれば内容を返す。"""
        problems = []
        for t in (0.3, 3.0, 5.2, 7.6):
            a = np.asarray(self.frame(t).convert("L"), dtype=np.float32)
            if a.std() < 4:
                problems.append(f"{t}秒の画面がほぼ1色です（商品が写っていない可能性）")
        return problems

    def encode(self, out: Path) -> None:
        cmd = ["ffmpeg", "-y", "-nostdin", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
               "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
               "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", str(out)]
        proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
        assert proc.stdin
        for i in range(int(round(FRONT * FPS))):
            proc.stdin.write(self.frame(i / FPS).tobytes())
        proc.stdin.close()
        if proc.wait() != 0:
            raise RuntimeError("動画の書き出し（ffmpeg）に失敗しました。")


# --------------------------------------------------------------------------
# 音楽と後半の共通動画
# --------------------------------------------------------------------------
def bgm_tracks() -> list[Path]:
    try:
        data = json.loads((BGM_DIR / "tracks.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    ok = {"Owned by FABMIC", "CC0-1.0", "Public Domain"}
    return [BGM_DIR / t["file"] for t in data.get("tracks", [])
            if t.get("license") in ok and (BGM_DIR / t["file"]).exists()]


def probe(path: Path) -> dict:
    res = subprocess.run(["ffprobe", "-v", "error", "-show_entries",
                          "format=duration:stream=codec_type,width,height", "-of", "json", str(path)],
                         capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"動画を読めませんでした: {path.name}")
    return json.loads(res.stdout)


def finish(front: Path, out: Path, bgm: Path | None, outro: Path | None) -> dict:
    """前半に後半の共通動画をつなげ、全体に BGM を付けて、Instagram 用の1本にする。

    後半の動画に音が入っていれば、後半はその音を使う（BGM は前半の終わりでフェードアウト）。
    音が無ければ、BGM を最後まで流す。
    """
    inputs = ["-i", str(front)]
    graph = ["[0:v]setsar=1,fps=30,format=yuv420p[fv]"]
    info: dict = {"bgm": bgm.stem if bgm else None, "outro": None}
    total = FRONT
    outro_audio = False
    if outro:
        meta = probe(outro)
        odur = float(meta["format"]["duration"])
        outro_audio = any(s.get("codec_type") == "audio" for s in meta.get("streams", []))
        inputs += ["-i", str(outro)]
        graph.append(f"[1:v]scale={W}:{H}:force_original_aspect_ratio=decrease,"
                     f"pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=30,format=yuv420p[ov]")
        graph.append("[fv][ov]concat=n=2:v=1:a=0[v]")
        total = FRONT + odur
        info["outro"] = {"file": outro.name, "seconds": round(odur, 2), "audio": outro_audio}
    else:
        graph.append("[fv]null[v]")
    music_len = FRONT if outro_audio else total
    if bgm:
        bi = len(inputs) // 2
        # 曲の繰り返し（-stream_loop）は ffmpeg の版によって終わらなくなるので使わない。
        # 曲が短いときは無音で長さを足す（apad）
        inputs += ["-i", str(bgm)]
        graph.append(f"[{bi}:a]apad,atrim=0:{music_len:.3f},asetpts=PTS-STARTPTS,afade=t=in:d=0.2,"
                     f"afade=t=out:st={max(0.0, music_len - 1.0):.3f}:d=1.0,"
                     "aformat=sample_rates=44100:channel_layouts=stereo[m]")
    else:
        graph.append(f"anullsrc=r=44100:cl=stereo,atrim=0:{music_len:.3f}[m]")
    if outro_audio:
        graph.append("[1:a]aformat=sample_rates=44100:channel_layouts=stereo[oa]")
        graph.append("[m][oa]concat=n=2:v=0:a=1[a]")
    else:
        graph.append("[m]anull[a]")
    cmd = ["ffmpeg", "-y", "-nostdin", "-loglevel", "error", *inputs, "-filter_complex", ";".join(graph),
           "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-preset", "medium", "-crf", "20",
           "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-ar", "44100",
           "-t", f"{total:.3f}", "-movflags", "+faststart", str(out)]
    try:
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
    except subprocess.TimeoutExpired:
        raise RuntimeError("動画の仕上げ（BGM・後半の動画）が5分以内に終わりませんでした。") from None
    if res.returncode != 0:
        raise RuntimeError(f"動画の仕上げ（BGM・後半の動画）に失敗しました: {res.stderr[-400:]}")
    meta = probe(out)
    v = next(s for s in meta["streams"] if s.get("codec_type") == "video")
    info["seconds"] = round(float(meta["format"]["duration"]), 2)
    if (v.get("width"), v.get("height")) != (W, H):
        raise RuntimeError(f"動画の大きさが {v.get('width')}x{v.get('height')} です（1080x1920 のはず）。")
    if not (3 <= info["seconds"] <= 90):
        raise RuntimeError(f"動画の長さが {info['seconds']} 秒です（リールは3〜90秒）。")
    return info


def make_reel(images: list[Path], out: Path, bgm: Path | None = None, use_outro: bool = True) -> dict:
    reel = Reel(images)
    problems = reel.check()
    if problems:
        raise ValueError(" / ".join(problems))
    front = out.with_name(out.stem + "_front.mp4")
    reel.encode(front)
    outro = OUTRO if use_outro and OUTRO.exists() else None
    try:
        return finish(front, out, bgm, outro)
    finally:
        front.unlink(missing_ok=True)


if __name__ == "__main__":
    if len(sys.argv) < 3:
        print(__doc__)
        sys.exit(2)
    tracks = bgm_tracks()
    print(make_reel([Path(p) for p in sys.argv[2:]], Path(sys.argv[1]), tracks[0] if tracks else None))
