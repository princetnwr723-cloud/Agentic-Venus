// The video renderer that runs in the cloud computer: draws every frame of a video artifact with Pillow, pipes them into ffmpeg (H.264 + AAC),
// adds generated music and the narration voice (espeak-ng). It mirrors the in-browser player (lib/artifacts.ts) element by element.
// Written to the computer as render.py by lib/artifact-run-server.ts; scripts/tests/artifact-run.test.mjs runs it for real when python3, Pillow and ffmpeg exist.
export const VIDEO_RENDER_PY = String.raw`# AgenticVenus video renderer. Reads a normalised storyboard (spec.json), draws every frame with Pillow, pipes the frames into ffmpeg
# (H.264) together with generated music and optional narration, and writes an MP4. It mirrors the in-browser player, frame by frame.
# usage: python3 render.py spec.json out.mp4 [progress_file]
import base64, io, json, math, os, re, shutil, subprocess, sys, tempfile, wave

import numpy as np
from PIL import Image, ImageColor, ImageDraw, ImageFont

SPEC = json.load(open(sys.argv[1]))
OUT = sys.argv[2]
PROGRESS = sys.argv[3] if len(sys.argv) > 3 else None

W = int(SPEC.get("width", 1280)) // 2 * 2
H = int(SPEC.get("height", 720)) // 2 * 2
FPS = max(12, min(30, int(SPEC.get("fps", 30))))
SCENES = SPEC["scenes"]
DEFAULT_BG = SPEC.get("bg", "#0b0b10")
MUSIC = SPEC.get("music", "calm")
VOICE = bool(SPEC.get("voice", True))
SR = 44100
SCALE = W / 1280.0

starts, total = [], 0.0
for sc in SCENES:
    starts.append(total)
    total += float(sc["duration"])
NFRAMES = max(1, int(math.ceil(total * FPS)))


def progress(n, label="frames"):
    if PROGRESS:
        try:
            with open(PROGRESS, "w") as f:
                f.write("%d/%d %s" % (n, NFRAMES, label))
        except Exception:
            pass


def ease(t):
    t = max(0.0, min(1.0, t))
    return 4 * t * t * t if t < 0.5 else 1 - pow(-2 * t + 2, 3) / 2


def color(c, default="#ffffff"):
    try:
        return ImageColor.getcolor(c if isinstance(c, str) and c else default, "RGB")
    except Exception:
        return ImageColor.getcolor(default, "RGB")


def rgba(c, a=1.0, default="#ffffff"):
    r, g, b = color(c, default)
    return (r, g, b, int(max(0.0, min(1.0, a)) * 255))


# ---------------------------------------------------------------- fonts
_font_cache, _fc_cache = {}, {}
LATIN_BOLD = ["/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf", "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf", "/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf", "/System/Library/Fonts/Helvetica.ttc"]
LATIN_REG = ["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf", "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf", "/usr/share/fonts/dejavu/DejaVuSans.ttf"]


def _fc_match(cp, bold):
    key = (cp >> 7, bold)
    if key not in _fc_cache:
        path = ""
        try:
            pat = ":charset=%x%s" % (cp, ":bold" if bold else "")
            path = subprocess.run(["fc-match", "-f", "%{file}", pat], capture_output=True, text=True, timeout=5).stdout.strip()
        except Exception:
            pass
        _fc_cache[key] = path
    return _fc_cache[key]


def get_font(size, bold, text=""):
    size = max(8, int(round(size)))
    path = ""
    for ch in text:
        if ord(ch) > 0x24F:
            path = _fc_match(ord(ch), bold)
            break
    if not path:
        for p in (LATIN_BOLD if bold else LATIN_REG):
            if os.path.exists(p):
                path = p
                break
    key = (path, size)
    if key not in _font_cache:
        try:
            _font_cache[key] = ImageFont.truetype(path, size) if path else ImageFont.load_default(size)
        except Exception:
            try:
                _font_cache[key] = ImageFont.load_default(size)
            except Exception:
                _font_cache[key] = ImageFont.load_default()
    return _font_cache[key]


_dummy = ImageDraw.Draw(Image.new("RGB", (4, 4)))


def text_w(txt, font):
    return _dummy.textlength(txt, font=font)


_wrap_cache = {}


def wrap(txt, max_w, font, fkey):
    key = (txt, max_w, fkey)
    if key in _wrap_cache:
        return _wrap_cache[key]
    lines = []
    for para in str(txt).split("\n"):
        cur = ""
        for word in para.split(" "):
            t = (cur + " " + word) if cur else word
            if text_w(t, font) > max_w and cur:
                lines.append(cur)
                cur = word
            else:
                cur = t
        lines.append(cur)
    _wrap_cache[key] = lines
    return lines


# ---------------------------------------------------------------- backgrounds
_bg_cache = {}


def make_bg(b):
    key = json.dumps(b, sort_keys=True) if not isinstance(b, str) else b
    if key in _bg_cache:
        return _bg_cache[key]
    if not b:
        img = Image.new("RGB", (W, H), color(DEFAULT_BG, "#0b0b10"))
    elif isinstance(b, str):
        img = Image.new("RGB", (W, H), color(b, DEFAULT_BG))
    elif b.get("type") in ("gradient", "radial") and b.get("colors"):
        cols = [color(c) for c in b["colors"]]
        if len(cols) == 1:
            cols = cols * 2
        ys, xs = np.mgrid[0:H, 0:W].astype(np.float32)
        if b["type"] == "gradient":
            a = math.radians(float(b.get("angle", 135)))
            cx, cy = W / 2.0, H / 2.0
            r = math.sqrt(W * W + H * H) / 2.0
            dx, dy = math.cos(a) * r, math.sin(a) * r
            vx, vy = 2 * dx, 2 * dy
            t = ((xs - (cx - dx)) * vx + (ys - (cy - dy)) * vy) / max(1e-6, vx * vx + vy * vy)
        else:
            t = np.sqrt((xs - W / 2.0) ** 2 + (ys - H / 2.0) ** 2) / (max(W, H) * 0.7)
        t = np.clip(t, 0, 1)
        pos = np.linspace(0, 1, len(cols))
        chans = [np.interp(t, pos, [c[i] for c in cols]) for i in range(3)]
        img = Image.fromarray(np.stack(chans, axis=-1).astype(np.uint8), "RGB")
    else:
        img = Image.new("RGB", (W, H), color(b.get("color"), DEFAULT_BG))
    _bg_cache[key] = img
    return img


# ---------------------------------------------------------------- elements
_img_cache = {}


def load_image(src):
    if src in _img_cache:
        return _img_cache[src]
    im = None
    try:
        m = re.match(r"data:image/[^;,]+(;base64)?,(.*)", src, re.S)
        if m:
            raw = base64.b64decode(m.group(2)) if m.group(1) else m.group(2).encode()
            im = Image.open(io.BytesIO(raw)).convert("RGBA")
    except Exception:
        im = None
    _img_cache[src] = im
    return im


def anim_state(e, t):
    d = float(e.get("delay") or 0)
    u = float(e.get("dur") or 0.7)
    if t < d:
        return None
    a_name = e.get("anim") or "fade"
    k = ease((t - d) / u if u > 0 else 1)
    st = {"a": 1.0, "x": 0.0, "y": 0.0, "s": 1.0, "r": 0.0, "type": None}
    if a_name == "none":
        return st
    st["a"] = k
    if a_name == "fadeUp":
        st["y"] = (1 - k) * 40
    elif a_name == "fadeDown":
        st["y"] = -(1 - k) * 40
    elif a_name == "slideLeft":
        st["x"] = (1 - k) * -120
    elif a_name == "slideRight":
        st["x"] = (1 - k) * 120
    elif a_name == "zoom":
        st["s"] = 0.6 + 0.4 * k
    elif a_name == "pop":
        p = (t - d) / u if u > 0 else 1
        st["s"] = (1 - pow(1 - p, 3)) * 1.12 if p < 1 else 1.12 - 0.12 * min(1.0, (p - 1) * 4)
    elif a_name == "spin":
        st["r"] = (1 - k) * -90.0
        st["s"] = 0.5 + 0.5 * k
    elif a_name == "typewriter":
        st["a"] = 1.0
        st["type"] = k
    return st


def draw_text_layer(txt, size_px, weight, col, align, max_w, shadow=False, line_h=1.2):
    bold = (weight or 700) >= 600
    font = get_font(size_px, bold, txt)
    lines = wrap(txt, max_w, font, (size_px, bold, txt[:1]))
    lh = size_px * line_h
    widths = [text_w(l, font) for l in lines]
    lw = int(max(widths + [1])) + int(size_px * 0.8)
    lhh = int(lh * len(lines)) + int(size_px * 0.8)
    layer = Image.new("RGBA", (max(lw, 4), max(lhh, 4)), (0, 0, 0, 0))
    dr = ImageDraw.Draw(layer)
    pad = size_px * 0.4
    for i, l in enumerate(lines):
        w = widths[i]
        if align == "left":
            x = pad
        elif align == "right":
            x = layer.width - pad - w
        else:
            x = (layer.width - w) / 2.0
        y = pad + i * lh + (lh - size_px) / 2.0 - size_px * 0.08
        if shadow:
            dr.text((x, y + size_px * 0.08), l, font=font, fill=(0, 0, 0, 115))
        dr.text((x, y), l, font=font, fill=col)
    return layer


def element_layer(e, t):
    ty = e.get("type")
    if ty == "text":
        txt = str(e.get("text", ""))
        st = anim_state(e, t)
        if st is None:
            return None
        if st["type"] is not None:
            txt = txt[: int(math.ceil(len(txt) * st["type"]))]
        size = float(e.get("size", 64)) * SCALE
        mw = float(e.get("w", 0.8)) * W
        return draw_text_layer(txt, size, e.get("weight", 700), rgba(e.get("color"), 1.0), e.get("align", "center"), mw, bool(e.get("shadow"))) if txt else None
    if ty == "shape":
        w, h = max(2, int(float(e.get("w", 0.2)) * W)), max(2, int(float(e.get("h", 0.2)) * H))
        pad = 6
        layer = Image.new("RGBA", (w + pad * 2, h + pad * 2), (0, 0, 0, 0))
        dr = ImageDraw.Draw(layer)
        fill = rgba(e.get("color"), 1.0, "#3FC9AE")
        sh = e.get("shape", "rect")
        if sh == "circle":
            dr.ellipse([pad, pad, pad + w, pad + h], fill=fill)
        elif sh == "line":
            dr.line([pad, pad + h / 2, pad + w, pad + h / 2], fill=fill, width=int(e.get("stroke") or 4))
        else:
            r = min(w, h) / 2.0 * min(1.0, float(e.get("radius") or 0))
            dr.rounded_rectangle([pad, pad, pad + w, pad + h], radius=r, fill=fill, outline=rgba(e.get("border")) if e.get("border") else None, width=int(e.get("stroke") or 3))
        return layer
    if ty == "bar":
        bw, bh = max(2, int(float(e.get("w", 0.5)) * W)), max(2, int(float(e.get("h", 0.03)) * H))
        du = float(e.get("dur") or 1)
        pr = max(0.0, min(1.0, float(e.get("value", 0)) * ease((t - float(e.get("delay") or 0)) / (du if du > 0 else 1))))
        layer = Image.new("RGBA", (bw, bh), (0, 0, 0, 0))
        dr = ImageDraw.Draw(layer)
        dr.rectangle([0, 0, bw, bh], fill=(255, 255, 255, 38))
        if pr > 0:
            dr.rectangle([0, 0, bw * pr, bh], fill=rgba(e.get("color"), 1.0, "#3FC9AE"))
        return layer
    if ty == "counter":
        du = float(e.get("dur") or 1.5)
        a, b = float(e.get("from", 0)), float(e.get("to", 0))
        v = a + (b - a) * ease((t - float(e.get("delay") or 0)) / (du if du > 0 else 1))
        txt = "%s%s%s" % (e.get("prefix", ""), format(int(round(v)), ","), e.get("suffix", ""))
        return draw_text_layer(txt, float(e.get("size", 96)) * SCALE, e.get("weight", 800), rgba(e.get("color"), 1.0), "center", W * 2)
    if ty == "image":
        im = load_image(str(e.get("src", "")))
        if im is None:
            return None
        iw = max(2, int(float(e.get("w", 0.4)) * W))
        ih = max(2, int(iw * im.height / im.width))
        return im.resize((iw, ih), Image.LANCZOS)
    return None


def draw_element(frame, e, t):
    st = anim_state(e, t)
    if st is None or st["a"] <= 0:
        return
    layer = element_layer(e, t)
    if layer is None:
        return
    s = st["s"]
    if s != 1.0:
        layer = layer.resize((max(1, int(layer.width * s)), max(1, int(layer.height * s))), Image.BILINEAR)
    if st["r"]:
        layer = layer.rotate(st["r"], expand=True, resample=Image.BILINEAR)
    alpha = max(0.0, min(1.0, st["a"])) * float(e.get("opacity", 1) if e.get("opacity") is not None else 1)
    if alpha < 1.0:
        a = layer.getchannel("A").point(lambda v: int(v * alpha))
        layer.putalpha(a)
    cx = float(e.get("x", 0.5)) * W + st["x"]
    cy = float(e.get("y", 0.5)) * H + st["y"]
    paste_clipped(frame, layer, int(round(cx - layer.width / 2.0)), int(round(cy - layer.height / 2.0)))


def paste_clipped(frame, layer, x, y):
    x0, y0 = max(0, x), max(0, y)
    x1, y1 = min(W, x + layer.width), min(H, y + layer.height)
    if x1 <= x0 or y1 <= y0:
        return
    crop = layer.crop((x0 - x, y0 - y, x1 - x, y1 - y))
    frame.alpha_composite(crop, (x0, y0))


def draw_caption(frame, cap):
    fs = int(round(W * 0.026))
    font = get_font(fs, True, cap)
    lines = wrap(cap, W * 0.8, font, ("cap", fs, cap[:1]))
    bh = len(lines) * fs * 1.35 + fs * 0.8
    by = H - bh / 2.0 - H * 0.05
    bw = min(W * 0.86, max(text_w(l, font) for l in lines) + fs * 1.6)
    over = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    dr = ImageDraw.Draw(over)
    dr.rounded_rectangle([W / 2.0 - bw / 2.0, by - bh / 2.0, W / 2.0 + bw / 2.0, by + bh / 2.0], radius=fs * 0.5, fill=(0, 0, 0, 140))
    for i, l in enumerate(lines):
        w = text_w(l, font)
        dr.text((W / 2.0 - w / 2.0, by - bh / 2.0 + fs * 0.4 + i * fs * 1.35), l, font=font, fill=(255, 255, 255, 255))
    frame.alpha_composite(over)


def render_frame(t):
    t = max(0.0, min(total - 0.001, t))
    k = 0
    for i, s0 in enumerate(starts):
        if t >= s0:
            k = i
    sc = SCENES[k]
    lt = t - starts[k]
    frame = make_bg(sc.get("bg")).convert("RGBA")
    for e in sc.get("elements", []):
        draw_element(frame, e, lt)
    cap = sc.get("caption")
    if cap:
        draw_caption(frame, cap)
    tr = sc.get("transition") or "fade"
    if tr != "none" and lt < 0.35 and k > 0:
        a = int((1 - ease(lt / 0.35)) * 0.85 * 255)
        frame.alpha_composite(Image.new("RGBA", (W, H), (0, 0, 0, a)))
    return frame.convert("RGB")


# ---------------------------------------------------------------- audio
def synth_music(kind):
    styles = {"calm": ([0, 4, 7, 12], 70, "sine"), "upbeat": ([0, 4, 7, 9], 120, "triangle"), "cinematic": ([0, 3, 7, 10], 56, "saw")}
    notes, bpm, wave_kind = styles.get(kind, styles["calm"])
    root = 110.0 if kind == "cinematic" else 146.83
    step = 60.0 / bpm
    n_samples = int(total * SR) + SR
    sig = np.zeros(n_samples, dtype=np.float32)
    n = int(math.ceil(total / step)) + 2
    for i in range(n):
        f = root * pow(2, notes[i % len(notes)] / 12.0) * (1.122 if i % 8 >= 4 else 1.0)
        t0 = 0.05 + i * step
        s0 = int(t0 * SR)
        ln = int(step * 2 * SR)
        if s0 >= n_samples:
            break
        ln = min(ln, n_samples - s0)
        tt = np.arange(ln, dtype=np.float32) / SR
        ph = (f * tt) % 1.0
        if wave_kind == "sine":
            osc = np.sin(2 * np.pi * ph)
        elif wave_kind == "triangle":
            osc = 2 * np.abs(2 * ph - 1) - 1
        else:
            osc = 2 * ph - 1
        att = np.minimum(1.0, tt / 0.04) * 0.5
        dec = np.where(tt < 0.04, 1.0, np.exp(-(tt - 0.04) * (math.log(500) / (step * 1.8))))
        sig[s0:s0 + ln] += (osc * att * dec).astype(np.float32)
    if kind != "calm":
        for j in range(n * 2):
            if j % 2:
                continue
            t0 = 0.05 + j * step / 2
            s0 = int(t0 * SR)
            if s0 >= n_samples:
                break
            ln = min(int(0.25 * SR), n_samples - s0)
            tt = np.arange(ln, dtype=np.float32) / SR
            fr = 120 * np.power(45.0 / 120.0, np.minimum(1.0, tt / 0.12))
            ph = np.cumsum(fr) / SR
            sig[s0:s0 + ln] += (np.sin(2 * np.pi * ph) * 0.55 * np.exp(-tt * 28)).astype(np.float32)
    cutoff = 700.0 if kind == "cinematic" else 1400.0
    spec = np.fft.rfft(sig)
    freqs = np.fft.rfftfreq(len(sig), 1.0 / SR)
    spec *= 1.0 / (1.0 + (freqs / cutoff) ** 4)
    sig = np.fft.irfft(spec, len(sig)).astype(np.float32)
    peak = float(np.max(np.abs(sig))) or 1.0
    fade = np.ones_like(sig)
    fi = int(1.5 * SR)
    fade[:fi] = np.linspace(0, 1, fi)
    fo = int(0.8 * SR)
    end = int(total * SR)
    if end > fo:
        fade[end - fo:end] = np.linspace(1, 0, fo)
        fade[end:] = 0
    return sig / peak * 0.16 * fade


def read_wav_mono(path):
    with wave.open(path, "rb") as w:
        n, ch, sw, sr = w.getnframes(), w.getnchannels(), w.getsampwidth(), w.getframerate()
        raw = w.readframes(n)
    dt = {1: np.uint8, 2: np.int16, 4: np.int32}.get(sw, np.int16)
    a = np.frombuffer(raw, dtype=dt).astype(np.float32)
    if sw == 1:
        a = (a - 128) / 128.0
    else:
        a = a / float(2 ** (8 * sw - 1))
    if ch > 1:
        a = a.reshape(-1, ch).mean(axis=1)
    if sr != SR:
        x = np.linspace(0, len(a) - 1, int(len(a) * SR / float(sr)))
        a = np.interp(x, np.arange(len(a)), a).astype(np.float32)
    return a


def narration_track(tmp):
    if not VOICE or not shutil.which("espeak-ng"):
        return None
    track = np.zeros(int(total * SR) + SR * 3, dtype=np.float32)
    used = False
    for k, sc in enumerate(SCENES):
        txt = (sc.get("narration") or "").strip()
        if not txt:
            continue
        wav = os.path.join(tmp, "n%d.wav" % k)
        voice = "hi" if re.search(r"[\u0900-\u097F]", txt) else "en-us"
        try:
            subprocess.run(["espeak-ng", "-v", voice, "-s", "158", "-p", "45", "-w", wav, txt], check=True, capture_output=True, timeout=60)
            a = read_wav_mono(wav)
        except Exception:
            continue
        s0 = int((starts[k] + 0.15) * SR)
        a = a[: int((float(sc["duration"]) + 1.2) * SR)]
        track[s0:s0 + len(a)] += a[: max(0, len(track) - s0)] * 0.95
        used = True
    return track if used else None


def write_audio(path, tmp):
    mix = None
    if MUSIC != "none":
        mix = synth_music(MUSIC)
    nar = narration_track(tmp)
    if nar is not None:
        if mix is None:
            mix = nar
        else:
            n = max(len(mix), len(nar))
            m2 = np.zeros(n, dtype=np.float32)
            m2[: len(mix)] += mix * (0.55 if nar is not None else 1.0)
            m2[: len(nar)] += nar
            mix = m2
    if mix is None:
        return False
    mix = np.clip(mix[: int(total * SR)], -1, 1)
    pcm = (mix * 32767).astype(np.int16)
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    return True


# ---------------------------------------------------------------- main
def main():
    tmp = tempfile.mkdtemp(prefix="venusvid")
    progress(0, "audio")
    audio = os.path.join(tmp, "audio.wav")
    has_audio = write_audio(audio, tmp)
    cmd = ["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", "%dx%d" % (W, H), "-r", str(FPS), "-i", "-"]
    if has_audio:
        cmd += ["-i", audio]
    cmd += ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"]
    if has_audio:
        cmd += ["-c:a", "aac", "-b:a", "160k", "-shortest"]
    cmd += ["-movflags", "+faststart", OUT]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    try:
        for i in range(NFRAMES):
            fr = render_frame(i / float(FPS))
            p.stdin.write(fr.tobytes())
            if i % 5 == 0:
                progress(i)
        p.stdin.close()
    except BrokenPipeError:
        pass
    code = p.wait()
    shutil.rmtree(tmp, ignore_errors=True)
    if code != 0 or not os.path.exists(OUT):
        sys.stderr.write("ffmpeg failed (%s)\n" % code)
        sys.exit(1)
    progress(NFRAMES, "done")
    print("OK %s %.1fs %dx%d %dfps" % (OUT, total, W, H, FPS))


if __name__ == "__main__":
    main()
`;
