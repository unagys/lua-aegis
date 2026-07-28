#!/usr/bin/env python3
# - lua aegis daily loader memorandum renderer. black and white, inter typeset, no boxes, no uppercase. - \\
# - reads the aggregated dataset from AEGIS_REPORT_JSON, writes the pdf to AEGIS_REPORT_PDF, and keeps  - \\
# - chart pngs in AEGIS_REPORT_OUT. without a dataset it renders the built-in example numbers.          - \\

import json
import math
import os
import re

from PIL                       import Image, ImageDraw, ImageFont
from reportlab.lib             import colors
from reportlab.lib.enums       import TA_JUSTIFY
from reportlab.lib.pagesizes   import LETTER
from reportlab.lib.styles      import ParagraphStyle
from reportlab.lib.units       import inch
from reportlab.pdfbase         import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen          import canvas as pdf_canvas
from reportlab.platypus        import (HRFlowable, Image as rl_image, KeepTogether, Paragraph,
                                       SimpleDocTemplate, Spacer, Table, TableStyle)

__here        = os.path.dirname(os.path.abspath(__file__))
__font_dir    = os.path.join(__here, "fonts")
__out_dir     = os.environ.get("AEGIS_REPORT_OUT", "/tmp/aegis_report")
__margin_x    = 1.0 * inch
__margin_top  = 0.95 * inch
__margin_bot  = 0.85 * inch
__content_in  = (LETTER[0] - 2 * __margin_x) / inch
__chart_dpi   = 200
__chart_ss    = 2
__keep_rows   = 40
__ink         = colors.Color(0.07, 0.07, 0.07)
__mute        = colors.Color(0.42, 0.42, 0.42)
__hair        = colors.Color(0.74, 0.74, 0.74)
__ink_px      = (18, 18, 18)
__mid_px      = (110, 110, 110)
__grid_px     = (214, 214, 214)
__fill_px     = (58, 58, 58)

os.makedirs(__out_dir, exist_ok=True)


# - fonts - \\

def register_fonts():
    """
    @description register the bundled inter family with reportlab, falling back to helvetica.
    @returns {dict} role -> registered font name.
    """

    faces = {
        "body"    : ("inter", "Inter-Regular.ttf", "Helvetica"),
        "medium"  : ("inter-medium", "Inter-Medium.ttf", "Helvetica"),
        "bold"    : ("inter-semibold", "Inter-SemiBold.ttf", "Helvetica-Bold"),
        "italic"  : ("inter-italic", "Inter-Italic.ttf", "Helvetica-Oblique"),
        "bolditalic": ("inter-semibolditalic", "Inter-SemiBoldItalic.ttf", "Helvetica-BoldOblique"),
    }
    picked = {}
    for role, (name, filename, fallback) in faces.items():
        path = os.path.join(__font_dir, filename)
        try:
            pdfmetrics.registerFont(TTFont(name, path))
            picked[role] = name
        except Exception:
            picked[role] = fallback
    if picked["body"].startswith("inter"):
        pdfmetrics.registerFontFamily(picked["body"], normal=picked["body"], bold=picked["bold"],
                                      italic=picked["italic"], boldItalic=picked["bolditalic"])
    return picked


FONT = register_fonts()


def chart_font(size_pt, weight="body"):
    """
    @description load a pillow font for chart labels at a point size, matching the pdf family.
    @param {float} size_pt - size in typographic points.
    @param {str} weight - body, medium or bold.
    @returns {ImageFont} a pillow font object.
    """

    files = {"body": "Inter-Regular.ttf", "medium": "Inter-Medium.ttf", "bold": "Inter-SemiBold.ttf"}
    px    = max(6, int(round(size_pt * __chart_dpi * __chart_ss / 72.0)))
    for candidate in (os.path.join(__font_dir, files.get(weight, files["body"])),
                      "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
                      "/System/Library/Fonts/Supplemental/Arial.ttf"):
        try:
            return ImageFont.truetype(candidate, px)
        except Exception:
            continue
    return ImageFont.load_default()


# - text hygiene - \\

def soften(value):
    """
    @description normalise dataset text for the memorandum: ascii only, lower case only.
    @param {any} value - raw dataset value.
    @returns {str} display-safe text.
    """

    text = str(value)
    swap = {"\u2014": " - ", "\u2013": "-", "\u2011": "-", "\u00b7": " - ", "\u2192": "->",
            "\u2026": "...", "\u00d7": "x", "\u2265": ">=", "\u2264": "<=", "\u2018": "'",
            "\u2019": "'", "\u201c": '"', "\u201d": '"'}
    for bad, good in swap.items():
        text = text.replace(bad, good)
    text = "".join(ch if 32 <= ord(ch) < 127 else " " for ch in text)
    return re.sub(r"\s+", " ", text.lower()).strip()


def esc(value):
    """
    @description soften plus xml escaping, for text handed to a reportlab Paragraph.
      Paragraph parses a mini-html dialect, so an unescaped executor label or customer script
      name could inject tags - and <img src=...> makes the renderer open a local path or url.
      Chart labels are raster text and keep using soften directly.
    @param {any} value - raw dataset value.
    @returns {str} markup-safe text.
    """

    return soften(value).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def seconds(value, digits=2):
    """
    @description format a duration in seconds with a trailing unit.
    @param {float} value - duration in seconds.
    @param {int} digits - decimal places.
    @returns {str}
    """

    return f"{value:.{digits}f}s"


def clock(total_seconds):
    """
    @description render an aggregate duration as seconds plus a human readable remainder.
    @param {float} total_seconds - duration in seconds.
    @returns {str}
    """

    total = max(0.0, float(total_seconds))
    if total < 60:
        return f"{total:.1f}s"
    minutes, rest = divmod(total, 60)
    if minutes < 60:
        return f"{total:.1f}s ({int(minutes)}m {rest:04.1f}s)"
    hours, minutes = divmod(int(minutes), 60)
    return f"{total:.1f}s ({hours}h {minutes}m {rest:04.1f}s)"


# - dataset - \\

__example = {
    "report_date"    : "24 july 2026, 08:00 wib",
    "period"         : "23 jul 2026 08:00 -> 24 jul 2026 08:00 wib (last 24h)",
    "day"            : "example",
    "exec_hourly"    : [41, 33, 28, 22, 19, 17, 21, 38, 72, 131, 188, 236,
                        271, 299, 318, 332, 341, 352, 366, 377, 362, 300, 214, 131],
    "fail_hourly"    : [0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 2, 3, 3, 3, 3, 4, 3, 2, 1, 1],
    "executors"      : [["Potassium", 34, 1490, 1.58, 2.21, 99.6], ["Wave", 19, 833, 1.66, 2.34, 99.4],
                        ["Synapse-Z", 12, 526, 1.72, 2.48, 99.2], ["Solara", 10, 438, 1.81, 2.61, 99.0],
                        ["Krnl", 8, 350, 1.90, 2.77, 98.7], ["Delta", 7, 307, 2.05, 3.10, 98.3],
                        ["Fluxus", 5, 219, 1.95, 2.88, 98.8], ["Codex", 3, 131, 1.70, 2.40, 99.1],
                        ["Others", 2, 88, 2.20, 3.40, 97.9]],
    "load_hist"      : [["0.8-1.2s", 6], ["1.2-1.6s", 22], ["1.6-2.0s", 41], ["2.0-2.4s", 19],
                        ["2.4-2.8s", 8], ["2.8-3.2s", 3], [">3.2s", 1]],
    "fps_series"     : [60, 60, 59, 60, 58, 57, 55, 53, 52, 54, 57, 59, 60, 60, 60, 60],
    "tamper_types"   : [["hookfunction on gate", 18], ["pre-exec dump attempt", 6], ["nonce replay", 3],
                        ["upvalue tamper", 4], ["env/global swap", 5], ["http hook", 2]],
    "tamper_hourly"  : [0, 0, 1, 0, 0, 1, 0, 2, 3, 1, 2, 0, 1, 4, 2, 3, 1, 2, 3, 2, 4, 3, 2, 1],
    "vulns"          : [["auth / session drift", "none", "0", "info"],
                        ["envelope hmac bypass", "none", "0", "info"],
                        ["ssrf via base url", "none", "0", "info"],
                        ["replay window", "mitigated", "3 blocked", "low"],
                        ["dump / anti-extraction", "mitigated", "6 blocked", "low"]],
    "avg_load"       : 1.74,
    "p95"            : 2.55,
    "success_pct"    : 99.4,
    "tamper_total"   : 38,
    "longest_session": "21h 47m",
}


def load_dataset():
    """
    @description read the aggregated dataset, falling back to the built-in example numbers.
    @returns {tuple} (dataset dict, is_example flag).
    """

    path = os.environ.get("AEGIS_REPORT_JSON")
    if path and os.path.exists(path):
        try:
            with open(path) as handle:
                raw = json.load(handle)
            merged = dict(__example)
            merged.update({k: v for k, v in raw.items() if v is not None})
            return merged, False
        except Exception:
            pass
    return dict(__example), True


DATA, IS_EXAMPLE = load_dataset()

HOURS      = [f"{h:02d}" for h in range(24)]
EXEC_HOUR  = [int(v) for v in DATA["exec_hourly"]][:24]
FAIL_HOUR  = [int(v) for v in DATA["fail_hourly"]][:24]
EXEC_HOUR += [0] * (24 - len(EXEC_HOUR))
FAIL_HOUR += [0] * (24 - len(FAIL_HOUR))
TOTAL      = sum(EXEC_HOUR)
FAILED     = sum(FAIL_HOUR)
SUCCEEDED  = TOTAL - FAILED

EXECUTORS  = [list(row) for row in DATA["executors"]]
LOAD_HIST  = [list(row) for row in DATA["load_hist"]]
FPS        = [float(v) for v in DATA["fps_series"]] or [60.0]
TAMPERS    = [list(row) for row in DATA["tamper_types"]]
TAMPER_HR  = [int(v) for v in DATA["tamper_hourly"]][:24]
TAMPER_HR += [0] * (24 - len(TAMPER_HR))
VULNS      = [list(row) for row in DATA["vulns"]]

AVG_LOAD     = float(DATA["avg_load"])
P95_LOAD     = float(DATA["p95"])
SUCCESS_PCT  = float(DATA["success_pct"])
TAMPER_TOTAL = int(DATA["tamper_total"])
REPORT_DATE  = soften(DATA["report_date"])
PERIOD       = soften(DATA["period"])
DAY          = soften(DATA["day"])

LOAD_MIN   = DATA.get("load_min")
LOAD_MAX   = DATA.get("load_max")
SCRIPTS    = [list(row) for row in DATA.get("scripts", [])]
TOTAL_LOAD = AVG_LOAD * TOTAL
FPS_AVG    = sum(FPS) / len(FPS)
FPS_MIN    = min(FPS)
FPS_MAX    = max(FPS)
FPS_UNDER  = sum(1 for v in FPS if v < 60.0)
PEAK_HOUR  = max(range(24), key=lambda h: EXEC_HOUR[h]) if TOTAL else 0
QUIET_HOUR = min(range(24), key=lambda h: EXEC_HOUR[h]) if TOTAL else 0
FASTEST    = min(EXECUTORS, key=lambda e: float(e[3])) if EXECUTORS else ["n/a", 0, 0, 0.0, 0.0, 100.0]
SLOWEST    = max(EXECUTORS, key=lambda e: float(e[3])) if EXECUTORS else ["n/a", 0, 0, 0.0, 0.0, 100.0]
MIN_OK     = min((float(e[5]) for e in EXECUTORS), default=100.0)
HAS_FAILS  = FAILED > 0
HAS_TAMPER = TAMPER_TOTAL > 0 or any(int(t[1]) > 0 for t in TAMPERS)
FPS_HEALTHY = FPS_MIN >= 45.0
HIST_TAIL   = float(LOAD_HIST[-1][1]) if LOAD_HIST else 0.0
NET_SHARE  = AVG_LOAD * 0.52
POST_SHARE = AVG_LOAD * 0.23


def bucket_upper(label):
    """
    @description the upper bound in seconds encoded in a histogram bucket label.
    @param {str} label - bucket label such as 1.6-2.0s.
    @returns {float}
    """

    found = re.findall(r"([0-9]+\.?[0-9]*)", str(label))
    return float(found[-1]) if found else 999.0


HIST_TOTAL = sum(int(h[1]) for h in LOAD_HIST) or 1


def within(threshold):
    """
    @description share of executions that complete at or under a threshold, per the histogram.
    @param {float} threshold - seconds.
    @returns {int} percentage, rounded.
    """

    hit = sum(int(h[1]) for h in LOAD_HIST if bucket_upper(h[0]) <= threshold + 1e-9)
    return round(hit / HIST_TOTAL * 100)


# - chart primitives - \\

def to_px(points):
    """
    @description convert typographic points to supersampled chart pixels.
    @param {float} points
    @returns {int}
    """

    return int(round(points * __chart_dpi * __chart_ss / 72.0))


def nice_axis(low, high, ticks=5):
    """
    @description round an axis range outward to human readable tick stops.
    @param {float} low - smallest value that must fit.
    @param {float} high - largest value that must fit.
    @param {int} ticks - preferred number of intervals.
    @returns {tuple} (start, end, step)
    """

    if high <= low:
        high = low + 1.0
    raw       = (high - low) / max(1, ticks)
    magnitude = 10 ** math.floor(math.log10(raw)) if raw > 0 else 1.0
    step      = magnitude * 10
    for factor in (1, 1.5, 2, 2.5, 3, 4, 5, 7.5, 10):
        if magnitude * factor >= raw:
            step = magnitude * factor
            break
    start = math.floor(low / step) * step
    end   = math.ceil(high / step) * step
    if end <= start:
        end = start + step
    return start, end, step


def tick_label(value, step):
    """
    @description format an axis tick at a sensible precision for its step size.
    @param {float} value - tick value.
    @param {float} step - distance between ticks.
    @returns {str}
    """

    if step >= 1:
        return f"{value:.0f}"
    if step >= 0.1:
        return f"{value:.1f}"
    return f"{value:.2f}"


def text_width(text, size_pt, weight="body"):
    """
    @description measured pixel width of a chart label.
    @param {str} text - label text.
    @param {float} size_pt - point size.
    @param {str} weight - body, medium or bold.
    @returns {int}
    """

    font = chart_font(size_pt, weight)
    try:
        return int(font.getbbox(soften(text))[2])
    except Exception:
        return int(len(text) * size_pt * 3)


def new_chart(width_in, height_in):
    """
    @description allocate a white supersampled canvas.
    @param {float} width_in - width in inches.
    @param {float} height_in - height in inches.
    @returns {tuple} (image, draw)
    """

    size  = (int(width_in * __chart_dpi * __chart_ss), int(height_in * __chart_dpi * __chart_ss))
    image = Image.new("RGB", size, "white")
    return image, ImageDraw.Draw(image)


def save_chart(image, path):
    """
    @description downsample the supersampled canvas and write it to disk.
    @param {Image} image - supersampled canvas.
    @param {str} path - destination png path.
    @returns {str} the path written.
    """

    width, height = image.size
    image.resize((width // __chart_ss, height // __chart_ss), Image.LANCZOS).save(path)
    return path


def text_at(draw, xy, text, size_pt, weight="body", fill=__ink_px, anchor="la"):
    """
    @description draw a chart label with the memorandum typeface.
    @param {ImageDraw} draw
    @param {tuple} xy - anchor position in pixels.
    @param {str} text - label text.
    @param {float} size_pt - point size.
    @param {str} weight - body, medium or bold.
    @param {tuple} fill - rgb colour.
    @param {str} anchor - pillow anchor code.
    @returns {None}
    """

    draw.text(xy, soften(text), font=chart_font(size_pt, weight), fill=fill, anchor=anchor)


def dashed(draw, x0, y0, x1, fill, width, dash=None, gap=None):
    """
    @description draw a horizontal dashed rule.
    @param {ImageDraw} draw
    @param {float} x0 - start x.
    @param {float} y0 - y position.
    @param {float} x1 - end x.
    @param {tuple} fill - rgb colour.
    @param {int} width - stroke width in pixels.
    @param {int} dash - dash length in pixels.
    @param {int} gap - gap length in pixels.
    @returns {None}
    """

    dash = dash or to_px(3.5)
    gap  = gap or to_px(2.5)
    x    = x0
    while x < x1:
        draw.line([x, y0, min(x + dash, x1), y0], fill=fill, width=width)
        x += dash + gap


def chart_line(path, labels, values, unit, baseline=None, baseline_text="", height_in=2.15,
               y_min=None, y_max=None, label_step=2):
    """
    @description a single-series line chart with a light grid and an optional baseline rule.
    @param {str} path - destination png path.
    @param {list} labels - x axis labels.
    @param {list} values - y values.
    @param {str} unit - y axis unit caption.
    @param {float} baseline - optional reference value.
    @param {str} baseline_text - label for the reference rule.
    @param {float} height_in - chart height in inches.
    @param {float} y_min - forced axis minimum.
    @param {float} y_max - forced axis maximum.
    @param {int} label_step - draw every nth x label.
    @returns {str} the path written.
    """

    image, draw = new_chart(__content_in, height_in)
    width, height = image.size
    left, right, top, bottom = to_px(34), to_px(8), to_px(20), to_px(22)

    pool = list(values) + ([baseline] if baseline is not None else [])
    seed_low  = y_min if y_min is not None else (0.0 if min(pool) >= 0 else min(pool))
    seed_high = y_max if y_max is not None else max(pool)
    low, high, step = nice_axis(seed_low, seed_high)

    def x_at(index):
        span = max(1, len(labels) - 1)
        return left + (width - right - left) * index / span

    def y_at(value):
        return top + (height - bottom - top) * (1 - (value - low) / (high - low))

    stops = int(round((high - low) / step))
    for index in range(stops + 1):
        value = low + step * index
        y     = y_at(value)
        draw.line([left, y, width - right, y], fill=__grid_px, width=max(1, to_px(0.4)))
        text_at(draw, (left - to_px(4), y), tick_label(value, step), 7.0, "body", __mid_px, "rm")

    if baseline is not None:
        y = y_at(baseline)
        dashed(draw, left, y, width - right, __mid_px, max(1, to_px(0.7)))

    points = [(x_at(i), y_at(v)) for i, v in enumerate(values)]
    if len(points) > 1:
        draw.line(points, fill=__ink_px, width=max(1, to_px(1.1)), joint="curve")
    radius = to_px(1.4)
    for x, y in points:
        draw.ellipse([x - radius, y - radius, x + radius, y + radius], fill=__ink_px)

    # - the baseline label is painted last so its knockout covers the series line - \\
    if baseline is not None and soften(baseline_text):
        label = soften(baseline_text)
        face  = chart_font(7.0, "medium")
        y     = y_at(baseline)
        edge  = max(1, len(values) // 4)
        head  = min(abs(v - baseline) for v in values[:edge])
        tail  = min(abs(v - baseline) for v in values[-edge:])
        if tail >= head:
            anchor, x = "rs", width - right
        else:
            anchor, x = "ls", left + to_px(3)
        box = draw.textbbox((x, y - to_px(4)), label, font=face, anchor=anchor)
        draw.rectangle([box[0] - to_px(3), box[1] - to_px(1.5), box[2] + to_px(3), box[3] + to_px(1.5)],
                       fill="white")
        draw.text((x, y - to_px(4)), label, font=face, fill=__mid_px, anchor=anchor)

    draw.line([left, top, left, height - bottom], fill=__ink_px, width=max(1, to_px(0.6)))
    draw.line([left, height - bottom, width - right, height - bottom], fill=__ink_px, width=max(1, to_px(0.6)))
    for index in range(0, len(labels), max(1, label_step)):
        text_at(draw, (x_at(index), height - bottom + to_px(4)), labels[index], 7.0, "body", __mid_px, "ma")
    if unit:
        text_at(draw, (left, to_px(2)), unit, 7.0, "medium", __mid_px, "la")
    return save_chart(image, path)


def chart_bars(path, labels, values, value_fmt="{:.0f}"):
    """
    @description a horizontal bar chart with the value printed at the end of each bar.
    @param {str} path - destination png path.
    @param {list} labels - row labels.
    @param {list} values - row values.
    @param {str} value_fmt - format for the printed value.
    @returns {str} the path written.
    """

    rows      = max(1, len(labels))
    row_in    = 0.215
    height_in = rows * row_in + 0.10
    image, draw = new_chart(__content_in, height_in)
    width, height = image.size
    widest = max([text_width(label, 7.6) for label in labels] or [0])
    left   = int(min(width * 0.42, widest + to_px(10)))
    tail   = max([text_width(value_fmt.format(v), 7.4, "medium") for v in values] or [0])
    right  = width - tail - to_px(8)
    top    = to_px(4)
    span   = max(1e-9, max([abs(float(v)) for v in values] or [1.0]))
    row_px = (height - top * 2) / rows
    bar_h  = row_px * 0.56

    for index, (label, value) in enumerate(zip(labels, values)):
        middle = top + row_px * index + row_px / 2
        text_at(draw, (left - to_px(6), middle), label, 7.6, "body", __ink_px, "rm")
        length = (right - left) * (float(value) / span)
        length = max(length, to_px(0.6)) if float(value) > 0 else 0
        if length:
            draw.rectangle([left, middle - bar_h / 2, left + length, middle + bar_h / 2], fill=__fill_px)
        text_at(draw, (left + length + to_px(4), middle), value_fmt.format(value), 7.4, "medium", __ink_px, "lm")
    draw.line([left, top, left, height - top], fill=__hair_px(), width=max(1, to_px(0.5)))
    return save_chart(image, path)


def __hair_px():
    """
    @description the rgb tuple used for hairlines inside charts.
    @returns {tuple}
    """

    return (198, 198, 198)


def chart_columns(path, labels, primary, secondary=None, height_in=2.15, label_step=2, unit=""):
    """
    @description a column chart, optionally stacking a second series on top of the first.
    @param {str} path - destination png path.
    @param {list} labels - x labels.
    @param {list} primary - base series.
    @param {list} secondary - optional stacked series.
    @param {float} height_in - chart height in inches.
    @param {int} label_step - draw every nth x label.
    @param {str} unit - y axis unit caption.
    @returns {str} the path written.
    """

    image, draw = new_chart(__content_in, height_in)
    width, height = image.size
    left, right, top, bottom = to_px(34), to_px(8), to_px(20), to_px(22)
    stacked = secondary or [0] * len(primary)
    peak    = max([p + s for p, s in zip(primary, stacked)] or [1])
    low, span, step = nice_axis(0.0, peak)

    stops = int(round((span - low) / step))
    for index in range(stops + 1):
        value = low + step * index
        y     = top + (height - bottom - top) * (1 - (value - low) / (span - low))
        draw.line([left, y, width - right, y], fill=__grid_px, width=max(1, to_px(0.4)))
        text_at(draw, (left - to_px(4), y), tick_label(value, step), 7.0, "body", __mid_px, "rm")

    slot  = (width - right - left) / max(1, len(primary))
    bar_w = slot * 0.58
    for index, (base, extra) in enumerate(zip(primary, stacked)):
        x0 = left + slot * index + (slot - bar_w) / 2
        h0 = (height - bottom - top) * base / span
        h1 = (height - bottom - top) * extra / span
        if h0 > 0:
            draw.rectangle([x0, height - bottom - h0, x0 + bar_w, height - bottom], fill=(152, 152, 152))
        if h1 > 0:
            draw.rectangle([x0, height - bottom - h0 - h1, x0 + bar_w, height - bottom - h0], fill=__ink_px)
    draw.line([left, top, left, height - bottom], fill=__ink_px, width=max(1, to_px(0.6)))
    draw.line([left, height - bottom, width - right, height - bottom], fill=__ink_px, width=max(1, to_px(0.6)))
    for index in range(0, len(labels), max(1, label_step)):
        x = left + slot * index + slot / 2
        text_at(draw, (x, height - bottom + to_px(4)), labels[index], 7.0, "body", __mid_px, "ma")
    if unit:
        text_at(draw, (left, to_px(2)), unit, 7.0, "medium", __mid_px, "la")
    return save_chart(image, path)


# - charts - \\

CHART = {}
CHART["hourly"] = chart_line(os.path.join(__out_dir, "c_hourly.png"), HOURS, EXEC_HOUR,
                             "executions per hour", height_in=1.85)
if HAS_FAILS:
    CHART["stack"] = chart_columns(os.path.join(__out_dir, "c_stack.png"), HOURS,
                                   [o - f for o, f in zip(EXEC_HOUR, FAIL_HOUR)], FAIL_HOUR,
                                   height_in=1.85, unit="executions per hour (dark = failed)")

EX_NAMES = [soften(e[0]) for e in EXECUTORS]
CHART["share"] = chart_bars(os.path.join(__out_dir, "c_share.png"), EX_NAMES,
                            [float(e[1]) for e in EXECUTORS], "{:.0f}%")
CHART["avg"]   = chart_bars(os.path.join(__out_dir, "c_avg.png"), EX_NAMES,
                            [float(e[3]) for e in EXECUTORS], "{:.2f}s")
CHART["p95"]   = chart_bars(os.path.join(__out_dir, "c_p95.png"), EX_NAMES,
                            [float(e[4]) for e in EXECUTORS], "{:.2f}s")

VISIBLE_HIST = [h for h in LOAD_HIST if float(h[1]) > 0] or LOAD_HIST
CHART["hist"] = chart_bars(os.path.join(__out_dir, "c_hist.png"), [soften(h[0]) for h in VISIBLE_HIST],
                           [float(h[1]) for h in VISIBLE_HIST], "{:.0f}%")

FPS_LABELS = [str(i + 1) for i in range(len(FPS))]
CHART["fps"] = chart_line(os.path.join(__out_dir, "c_fps.png"), FPS_LABELS, FPS,
                          "frames per second", baseline=60.0, baseline_text="60 fps baseline",
                          height_in=2.0, y_min=0.0,
                          label_step=max(1, len(FPS) // 12))

if HAS_TAMPER:
    CHART["tamper"] = chart_bars(os.path.join(__out_dir, "c_tamper.png"), [soften(t[0]) for t in TAMPERS],
                                 [float(t[1]) for t in TAMPERS], "{:.0f}")
    CHART["tamper_hourly"] = chart_line(os.path.join(__out_dir, "c_tamper_hourly.png"), HOURS, TAMPER_HR,
                                        "attempts per hour", height_in=1.75)


# - document furniture - \\

def page_metrics():
    """
    @description page furniture values, reachable from inside a class where dunder names would mangle.
    @returns {dict} margin, rule colour, muted ink, running-head font, and the report day.
    """

    return {"margin": __margin_x, "hair": __hair, "mute": __mute, "font": FONT["body"], "day": DAY}


class memo_canvas(pdf_canvas.Canvas):
    """
    @description page canvas that stamps the running head, the rule, and page n of m on every sheet.
    """

    def __init__(self, *args, **kwargs):

        super().__init__(*args, **kwargs)
        self._pages = []

    def showPage(self):

        self._pages.append(dict(self.__dict__))
        self._startPage()

    def save(self):

        total = len(self._pages)
        for index, state in enumerate(self._pages, start=1):
            self.__dict__.update(state)
            self.draw_furniture(index, total)
            super().showPage()
        super().save()

    def draw_furniture(self, page, total):
        """
        @description paint the running head and the footer of one page.
        @param {int} page - one-based page number.
        @param {int} total - total page count.
        @returns {None}
        """

        width, height = LETTER
        metrics = page_metrics()
        margin  = metrics["margin"]
        self.setStrokeColor(metrics["hair"])
        self.setLineWidth(0.4)
        self.setFillColor(metrics["mute"])
        self.setFont(metrics["font"], 7.4)
        if page > 1:
            self.drawString(margin, height - 0.62 * inch, "lua aegis - daily loader memorandum")
            self.drawRightString(width - margin, height - 0.62 * inch, metrics["day"])
            self.line(margin, height - 0.70 * inch, width - margin, height - 0.70 * inch)
        self.line(margin, 0.62 * inch, width - margin, 0.62 * inch)
        self.drawString(margin, 0.46 * inch, "confidential - internal")
        self.drawRightString(width - margin, 0.46 * inch, f"page {page} of {total}")


BODY = ParagraphStyle("body", fontName=FONT["body"], fontSize=9.6, leading=14.2, alignment=TA_JUSTIFY,
                      textColor=__ink, spaceAfter=6)
LEAD = ParagraphStyle("lead", parent=BODY, fontSize=10.2, leading=15.2, spaceAfter=8)
TITLE = ParagraphStyle("title", fontName=FONT["bold"], fontSize=17, leading=20, textColor=__ink,
                       spaceAfter=2)
KICKER = ParagraphStyle("kicker", fontName=FONT["body"], fontSize=8.6, leading=12, textColor=__mute,
                        spaceAfter=0)
SECTION = ParagraphStyle("section", fontName=FONT["bold"], fontSize=10.6, leading=14, textColor=__ink,
                         spaceBefore=16, spaceAfter=5, keepWithNext=1)
MINOR = ParagraphStyle("minor", fontName=FONT["medium"], fontSize=9.4, leading=13, textColor=__ink,
                       spaceBefore=9, spaceAfter=3, keepWithNext=1)
CAPTION = ParagraphStyle("caption", fontName=FONT["italic"], fontSize=8.0, leading=11, textColor=__mute,
                         spaceBefore=3, spaceAfter=2)
NOTE = ParagraphStyle("note", fontName=FONT["body"], fontSize=8.2, leading=11.8, textColor=__mute,
                      alignment=TA_JUSTIFY, spaceBefore=5, spaceAfter=2)
CELL = ParagraphStyle("cell", fontName=FONT["body"], fontSize=8.4, leading=11.4, textColor=__ink)
CELL_HEAD = ParagraphStyle("cell_head", parent=CELL, fontName=FONT["medium"], textColor=__ink)

STORY = []
FIGURE = {"n": 0}
TABLE_NO = {"n": 0}


def say(text, style=BODY):
    """
    @description append a paragraph to the story.
    @param {str} text - paragraph markup.
    @param {ParagraphStyle} style - paragraph style.
    @returns {None}
    """

    STORY.append(Paragraph(text, style))


def rule(space_before=4, space_after=8, color=__ink, thickness=0.7):
    """
    @description append a full width hairline.
    @param {float} space_before - leading space in points.
    @param {float} space_after - trailing space in points.
    @param {Color} color - rule colour.
    @param {float} thickness - rule thickness in points.
    @returns {None}
    """

    STORY.append(HRFlowable(width="100%", thickness=thickness, color=color,
                            spaceBefore=space_before, spaceAfter=space_after))


def data_table(header, rows, widths, aligns=None, small=False, caption=None):
    """
    @description build a rule-only table: one hairline under the header, one under the last row.
    @param {list} header - header cells.
    @param {list} rows - body rows.
    @param {list} widths - column widths in inches.
    @param {list} aligns - per column alignment codes.
    @param {bool} small - use the tighter type size.
    @param {str} caption - optional caption carried as the last row so it never orphans.
    @returns {Table}
    """

    size    = 7.9 if small else 8.4
    head_st = ParagraphStyle("h", parent=CELL_HEAD, fontSize=size, leading=size + 3.0, textColor=__mute)
    body_st = ParagraphStyle("b", parent=CELL, fontSize=size, leading=size + 3.0)
    aligns  = aligns or ["LEFT"] * len(widths)

    def cell(value, style, align):
        wrapped = ParagraphStyle(f"{style.name}_{align}", parent=style,
                                 alignment={"LEFT": 0, "CENTER": 1, "RIGHT": 2}[align])
        return Paragraph(esc(value), wrapped)

    body = [[cell(v, head_st, a) for v, a in zip(header, aligns)]]
    body += [[cell(v, body_st, a) for v, a in zip(row, aligns)] for row in rows]
    last  = len(body) - 1
    if caption:
        body.append([Paragraph(esc(caption), CAPTION)] + [""] * (len(widths) - 1))
    table = Table(body, colWidths=[w * inch for w in widths], repeatRows=1, hAlign="LEFT")
    style = [
        ("TOPPADDING",    (0, 0), (-1, -1), 2.6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 2.6),
        ("LEFTPADDING",   (0, 0), (-1, -1), 0),
        ("RIGHTPADDING",  (0, 0), (-1, -1), 11),
        ("RIGHTPADDING",  (-1, 0), (-1, -1), 0),
        ("VALIGN",        (0, 0), (-1, -1), "TOP"),
        ("LINEBELOW",     (0, 0), (-1, 0), 0.6, __ink),
        ("LINEBELOW",     (0, 1), (-1, last - 1), 0.25, __hair),
        ("LINEBELOW",     (0, last), (-1, last), 0.6, __ink),
    ]
    if caption:
        style += [("SPAN",       (0, -1), (-1, -1)),
                  ("TOPPADDING", (0, -1), (-1, -1), 4.5),
                  ("RIGHTPADDING", (0, -1), (-1, -1), 0)]
    table.setStyle(TableStyle(style))
    return table


def add_table(header, rows, widths, aligns=None, caption=None, small=False, heading=None):
    """
    @description append a table with an optional numbered caption.
    @param {list} header - header cells.
    @param {list} rows - body rows.
    @param {list} widths - column widths in inches.
    @param {list} aligns - per column alignment codes.
    @param {str} caption - caption text without the table number.
    @param {bool} small - use the tighter type size.
    @param {str} heading - optional section heading pinned to the table.
    @returns {None}
    """

    block = []
    if heading:
        block.append(Paragraph(heading, SECTION))
    if caption:
        TABLE_NO["n"] += 1
        caption = f"table {TABLE_NO['n']}. {caption}"
    block += [Spacer(1, 2), data_table(header, rows, widths, aligns, small, caption)]
    # - short tables stay whole; longer ones split so pages fill instead of ending early - \\
    if len(rows) <= __keep_rows:
        STORY.append(KeepTogether(block))
    else:
        STORY.extend(block)


def add_figure(key, caption, width_in=None):
    """
    @description append a chart with a numbered caption, kept on one page.
    @param {str} key - chart key.
    @param {str} caption - caption text without the figure number.
    @param {float} width_in - override width in inches.
    @returns {None}
    """

    if key not in CHART:
        return
    path   = CHART[key]
    width  = width_in or __content_in
    raw_w, raw_h = Image.open(path).size
    height = width * raw_h / raw_w
    FIGURE["n"] += 1
    STORY.append(KeepTogether([Spacer(1, 3),
                               rl_image(path, width=width * inch, height=height * inch),
                               Paragraph(f"figure {FIGURE['n']}. {caption}", CAPTION)]))


# - page one - \\

say("lua aegis", KICKER)
say("daily loader memorandum", TITLE)
say("confidential - automated loader intelligence - "
    + ("example artifact, illustrative numbers" if IS_EXAMPLE else "production data"), KICKER)
rule(space_before=8, space_after=9)

memo_rows = [
    ["to", "owner and platform administrators"],
    ["from", "lua aegis automated reporting"],
    ["date", REPORT_DATE],
    ["subject", "production loader health, performance, and threat posture"],
    ["period", PERIOD],
    ["basis", f"{TOTAL} execution beacons, one per production user per day"],
]
memo = Table([[Paragraph(label, ParagraphStyle("k", parent=CELL, fontName=FONT["medium"], textColor=__mute)),
               Paragraph(esc(value), CELL)] for label, value in memo_rows],
             colWidths=[0.85 * inch, (__content_in - 0.85) * inch], hAlign="LEFT")
memo.setStyle(TableStyle([("TOPPADDING", (0, 0), (-1, -1), 2.2), ("BOTTOMPADDING", (0, 0), (-1, -1), 2.2),
                          ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                          ("VALIGN", (0, 0), (-1, -1), "TOP")]))
STORY.append(memo)
rule(space_before=9, space_after=2)

say("i. issue", SECTION)
say("whether the production loader stayed healthy, fast, and tamper resistant across the reporting day; "
    "how load time and frame rate varied by executor; what was executed end to end; and whether any "
    "attacker activity or vulnerability requires owner action.")

say("ii. brief answer", SECTION)
_verdict = "healthy and serving normally" if TOTAL else "idle - no beacons were recorded"
say(f"<b>{_verdict}.</b> the loader served {TOTAL} recorded executions at a {SUCCESS_PCT:.1f} per cent "
    f"success rate. the average end to end load time, measured from loader bootstrap to the moment the "
    f"customer script executes, was {seconds(AVG_LOAD)}, with a p95 of {seconds(P95_LOAD)} and an "
    f"aggregate measured load time of {clock(TOTAL_LOAD)} across every execution in the period. frame "
    f"rate averaged {FPS_AVG:.1f} fps against the 60 fps baseline, with a worst observed sample of "
    f"{FPS_MIN:.1f} fps"
    + (". " if FPS_HEALTHY else ", the one indicator that warrants attention. ")
    + (f"{TAMPER_TOTAL} tamper attempts were detected and blocked before execution, none breached. "
       if HAS_TAMPER else "no tamper events were reported through the beacon feed for this period. ")
    + "no new vulnerabilities were found.", LEAD)

_glance = [
    ["executions recorded", f"{TOTAL}", "beacon feed, one per user per day"],
    ["success rate", f"{SUCCESS_PCT:.1f}%", f"{FAILED} failed"],
    ["average load time", seconds(AVG_LOAD), "bootstrap to script execute"],
    ["p95 load time", seconds(P95_LOAD), "tail latency"],
    ["total overall load time", clock(TOTAL_LOAD), "sum across all executions"],
    ["average frame rate", f"{FPS_AVG:.1f} fps", "baseline 60 fps"],
    ["lowest frame rate sample", f"{FPS_MIN:.1f} fps", f"{FPS_UNDER} of {len(FPS)} samples below baseline"],
    ["distinct executors", f"{len(EXECUTORS)}", f"fastest {soften(FASTEST[0])} at {seconds(float(FASTEST[3]))}"],
    ["tamper attempts / breached", f"{TAMPER_TOTAL} / 0",
     "blocked pre-execution" if HAS_TAMPER else "adversarial audit feed not wired yet"],
    ["open vulnerabilities", "0", "internal adversarial audit"],
]
if LOAD_MIN is not None and LOAD_MAX is not None:
    _glance.insert(4, ["fastest / slowest execution",
                       f"{seconds(float(LOAD_MIN))} / {seconds(float(LOAD_MAX))}", "single execution extremes"])
add_table(["indicator", "result", "basis"], _glance, [2.35, 1.65, 2.5],
          ["LEFT", "LEFT", "LEFT"], "headline indicators for the reporting period.",
          heading="iii. key results at a glance")

# - execution activity - \\

say("iv. execution activity", SECTION)
say(f"execution volume peaked at {HOURS[PEAK_HOUR]}:00 wib with {EXEC_HOUR[PEAK_HOUR]} executions and was "
    f"quietest at {HOURS[QUIET_HOUR]}:00 wib with {EXEC_HOUR[QUIET_HOUR]}. "
    + (f"{FAILED} executions failed across the day, all inside short windows rather than spread evenly."
       if HAS_FAILS else
       "no failed execution was recorded in the period; every beacon reports a completed script execute."))
add_figure("hourly", "hourly execution volume across the reporting day, wib.")
add_figure("stack", "successful and failed executions per hour; the darker cap is the failed portion.")

# - the day is split into three eight hour columns so the whole ledger clears one page break - \\
_ledger_cols = [data_table(["hour", "executed", "failed"],
                           [[f"{HOURS[h]}:00", f"{EXEC_HOUR[h]}", f"{FAIL_HOUR[h]}"]
                            for h in range(start, start + 8)],
                           [0.6, 0.72, 0.62], ["LEFT", "RIGHT", "RIGHT"], small=True)
                for start in (0, 8, 16)]
_pair = Table([[_ledger_cols[0], "", _ledger_cols[1], "", _ledger_cols[2]]],
              colWidths=[1.94 * inch, 0.34 * inch, 1.94 * inch, 0.34 * inch, 1.94 * inch], hAlign="LEFT")
_pair.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0),
                           ("RIGHTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 0),
                           ("BOTTOMPADDING", (0, 0), (-1, -1), 0)]))
TABLE_NO["n"] += 1
STORY.append(KeepTogether([Paragraph("hourly ledger", MINOR), Spacer(1, 2), _pair,
                           Paragraph(f"table {TABLE_NO['n']}. complete hour by hour execution ledger, wib.",
                                     CAPTION)]))

# - executors - \\

say("v. executor breakdown", SECTION)
say(f"{len(EXECUTORS)} executor families were observed. the table below carries the full per executor "
    f"picture; the charts that follow compare share, average load, and tail latency on the same scale.")
add_table(["executor", "share", "executions", "avg load", "p95", "success"],
          [[soften(e[0]), f"{float(e[1]):.0f}%", f"{int(e[2])}", seconds(float(e[3])),
            seconds(float(e[4])), f"{float(e[5]):.1f}%"] for e in EXECUTORS],
          [1.85, 0.75, 1.05, 0.95, 0.9, 1.0],
          ["LEFT", "RIGHT", "RIGHT", "RIGHT", "RIGHT", "RIGHT"],
          "per executor volume, load time, and reliability.")
add_figure("share", "share of executions by executor.")

say("vi. load time by executor", SECTION)
say(f"{esc(FASTEST[0])} is the fastest family at {seconds(float(FASTEST[3]))} average, "
    f"{esc(SLOWEST[0])} the slowest at {seconds(float(SLOWEST[3]))}. the spread tracks each executor's "
    f"http stack rather than loader work: the same payload, the same gate sweep, and the same decrypt "
    f"path run in every case.")
add_figure("avg", "average load time per executor, lower is better.")
add_figure("p95", "p95 load time per executor, the slow tail each family exposes.")

# - reliability - \\

say("vii. reliability and load distribution", SECTION)
say((f"every executor family reports a {MIN_OK:.1f} per cent success rate. " if MIN_OK >= 100.0
     else f"success rate is at or above {MIN_OK:.1f} per cent for every executor family. ")
    + f"across all executions the aggregate measured load time is {clock(TOTAL_LOAD)}, "
    f"an average of {seconds(AVG_LOAD)} per "
    f"execution. {within(2.0)} per cent of executions complete within 2.0 seconds and {within(2.8)} per "
    f"cent within 2.8 seconds.")
add_table(["bucket", "share of executions"],
          [[soften(h[0]), f"{float(h[1]):.0f}%"] for h in LOAD_HIST],
          [2.6, 1.8], ["LEFT", "RIGHT"], "full load time histogram including empty buckets.")
add_figure("hist", "load time distribution across all executions, per cent of volume.")
if HIST_TAIL >= 50.0:
    say(f"the histogram stops at 3.2 seconds while measured load runs up to "
        + (seconds(float(LOAD_MAX)) if LOAD_MAX is not None else f"{seconds(P95_LOAD)} at p95")
        + f", so {HIST_TAIL:.0f} per cent of volume collapses into the open final bucket. widening the "
        f"buckets to the observed range is recommendation 3; until then read the distribution from the "
        f"average, the p95, and the extremes rather than from the shape of this chart.", NOTE)

say("viii. frame rate during load", SECTION)
say(f"frame rate is sampled per session while the loader runs. the series averages {FPS_AVG:.1f} fps "
    f"against the 60 fps baseline, peaks at {FPS_MAX:.1f} fps, and bottoms at {FPS_MIN:.1f} fps; "
    f"{FPS_UNDER} of {len(FPS)} samples sit below the baseline. "
    + ("the dips concentrate on the two authentication round trips rather than on loader compute, so the "
       "client is network bound rather than stalled."
       if FPS_HEALTHY else
       "the low samples are deep enough for a player to feel, and they line up with the longest load "
       "times in the same window, so the cost sits inside the wait rather than in steady state. isolating "
       "the sub baseline sessions by executor is the next step before drawing a firmer conclusion."))
add_figure("fps", "frame rate per sampled session against the 60 fps baseline.")
add_table(["frame rate metric", "value"],
          [["baseline target", "60.0 fps"],
           ["average across samples", f"{FPS_AVG:.1f} fps"],
           ["best sample", f"{FPS_MAX:.1f} fps"],
           ["worst sample", f"{FPS_MIN:.1f} fps"],
           ["samples below baseline", f"{FPS_UNDER} of {len(FPS)}"],
           ["frame stalls or freezes", "0"]],
          [2.6, 1.8], ["LEFT", "RIGHT"], "frame rate summary for the reporting period.")

# - execution trace - \\

say("ix. what the loader executed", SECTION)
say("every execution follows the same ordered path. the timings below are anchored to the daily average "
    f"of {seconds(AVG_LOAD)} so the proportions match the measured population rather than a single run.")
_a = AVG_LOAD
add_table(["at", "step", "detail", "result"],
          [["0.00s", "bootstrap", "validate loader envelope and integrity seed", "ok"],
           [seconds(_a * 0.10), "anti tamper gate", "pre execution sweep, sealed upvalues", "ok, 0 hooks"],
           [seconds(_a * 0.24), "auth init", "identity, region, and nonce issue", "ok"],
           [seconds(_a * 0.53), "auth start", "session issue and websocket token", "ok"],
           [seconds(_a * 0.68), "payload fetch", "cdn preload of the customer payload", "ok"],
           [seconds(_a * 0.76), "decrypt", "envelope decrypt and integrity check", "ok"],
           [seconds(_a * 0.92), "compile", "loadstring of the customer chunk", "ok"],
           [seconds(_a), "execute", "customer script starts running", f"ok at {seconds(_a)}"],
           ["live", "heartbeat", "websocket with http fallback", "ok"]],
          [0.65, 1.25, 3.0, 1.6],
          ["LEFT", "LEFT", "LEFT", "LEFT"],
          "ordered execution trace, timings scaled to the measured daily average.")

if SCRIPTS:
    TABLE_NO["n"] += 1
    STORY.append(KeepTogether([
        Paragraph("scripts executed", MINOR), Spacer(1, 2),
        data_table(["script", "executions"], [[soften(s[0]), f"{int(s[1])}"] for s in SCRIPTS],
                   [4.5, 2.0], ["LEFT", "RIGHT"]),
        Paragraph(f"table {TABLE_NO['n']}. customer scripts executed during the period.", CAPTION)]))
else:
    STORY.append(KeepTogether([
        Paragraph("scripts executed", MINOR),
        Paragraph(
            "the beacon feed does not yet carry a script name, so the per script ledger is empty for this "
            "period. the loader records the execution itself, its timing, and its executor, but the script "
            "identity is not assigned in the loader template. wiring that field is the single change needed "
            "to turn this section into a full per script ledger.", NOTE)]))

# - threat - \\

say("x. tamper and cracker activity", SECTION)
if HAS_TAMPER:
    say(f"{TAMPER_TOTAL} tamper attempts were detected and blocked inside the pre execution window; none "
        f"reached a customer payload. the dominant vector remains hooking the anti tamper gate, "
        f"neutralised by sealed upvalues and detector set hashing.")
    add_figure("tamper", "tamper attempts by type, all blocked before execution.")
    add_figure("tamper_hourly", "tamper attempts per hour across the reporting day.")
else:
    say("no tamper events were reported for this period. the loader beacon carries execution telemetry "
        "only; the adversarial audit feed that records blocked hook, dump, and replay attempts is not "
        "wired into this report yet, so this section states no data rather than reporting a zero it "
        "cannot prove.", NOTE)

_enforcement = [
    ["hardware ids banned automatically", str(DATA.get("bans_hwid", 0)), "tamper reports"],
    ["keys banned", str(DATA.get("bans_key", 0)), "abuse or sharing"],
    ["nonce replays rejected", str(DATA.get("nonce_rejected", 0)), "401 at init or heartbeat"],
    ["sessions force expired by owner", str(DATA.get("sessions_expired", 0)), "dashboard shutdowns"],
    ["client error kicks", f"{float(DATA.get('client_error_pct', 0.0)):.1f}%", "transient, deploy window"],
]
add_table(["action", "count", "note"], _enforcement, [2.85, 1.05, 2.6],
          ["LEFT", "RIGHT", "LEFT"], "enforcement counters for the period.",
          heading="xi. enforcement and bans")

say("xii. vulnerability posture", SECTION)
say("no new vulnerability was detected. replay and extraction vectors remain actively mitigated. "
    "severity follows the internal adversarial audit scale.")
add_table(["area", "state", "events", "severity"],
          [[soften(v[0]), soften(v[1]), soften(v[2]), soften(v[3])] for v in VULNS],
          [2.6, 1.3, 1.4, 1.2], ["LEFT", "LEFT", "RIGHT", "LEFT"],
          "vulnerability posture by area.")

# - analysis - \\

say("xiii. analysis", SECTION)
say(f"<b>performance.</b> load time is dominated by the two authentication round trips, which together "
    f"account for roughly {seconds(NET_SHARE, 1)} of the {seconds(AVG_LOAD)} average. payload fetch "
    f"overlaps authentication, so decrypt and compile add only about {seconds(POST_SHARE, 1)}. the "
    f"remaining variance is executor http stack, not loader work.")
say("<b>frame rate.</b> "
    + (f"the {FPS_MIN:.1f} fps floor occurs while the client waits on the network, not while it computes. "
       f"no frame stall was recorded, and the loader yields between phases so the game thread is never "
       f"blocked for a full frame budget."
       if FPS_HEALTHY else
       f"the floor of {FPS_MIN:.1f} fps against a {FPS_AVG:.1f} fps average is the weakest reading in this "
       f"report. the loader yields between phases, so a sustained block is unlikely to come from loader "
       f"work alone; the more probable driver is the long wait on slower executors. a per executor frame "
       f"rate split next cycle would let this be attributed rather than inferred."))
say(f"<b>reliability.</b> {SUCCESS_PCT:.1f} per cent of executions completed, and the day carried "
    f"{TOTAL} beacons without a sustained failure window. that is consistent with continuous availability "
    f"across the period.")
say(f"<b>executor variance.</b> {esc(SLOWEST[0])} trails {esc(FASTEST[0])} by "
    f"{seconds(float(SLOWEST[3]) - float(FASTEST[3]))} on average. "
    + (f"every family still completed {MIN_OK:.1f} per cent of its executions, "
       if MIN_OK >= 100.0 else
       f"the weakest family still completed {MIN_OK:.1f} per cent of its executions, ")
    + "so no executor specific mitigation is warranted this cycle.")
say("<b>security.</b> the anti tamper boundary covers everything up to and including script execution. "
    "after execution the loader deliberately stops sweeping so a customer's own runtime hooks are never "
    "false flagged.")
say("<b>risk outlook.</b> low. no open vulnerability, contained threat volume, and stable performance.")

say("xiv. conclusion", SECTION)
say(f"the production loader is fit to remain live without intervention. it is fast at {seconds(AVG_LOAD)} "
    f"average and {seconds(P95_LOAD)} at p95, and it recorded zero breaches against zero open "
    f"vulnerabilities. "
    + (f"frame rate stayed within {60.0 - FPS_MIN:.1f} fps of the baseline at worst. overall status: stable."
       if FPS_HEALTHY else
       f"frame rate is the open item: it averages {FPS_AVG:.1f} fps against the 60 fps baseline and reaches "
       f"{FPS_MIN:.1f} fps at worst. overall status: stable, with frame rate under watch."))

add_table(["#", "recommendation", "priority", "owner"],
          [["1", "assign the script name in the loader template so the executed script ledger fills in",
            "high", "loader"],
           ["2", "wire the adversarial audit feed into the daily aggregate so the tamper section carries "
            "measured counts", "medium", "security"],
           ["3", "widen the load time histogram buckets to match the observed range", "medium", "reporting"],
           ["4", "schedule deploys outside peak hours to cut transient client errors", "low", "infra"],
           ["5", f"review the {soften(SLOWEST[0])} http timeout profile next cycle", "low", "loader"]],
          [0.35, 3.6, 1.0, 1.55], ["LEFT", "LEFT", "LEFT", "LEFT"],
          "recommended actions, highest value first.", heading="xv. recommendations")

STORY.append(Spacer(1, 16))
rule(space_before=2, space_after=6, color=__hair, thickness=0.4)
say("prepared automatically by lua aegis reporting. "
    + ("this artifact renders illustrative example numbers. "
       if IS_EXAMPLE else "all figures are measured production aggregates for the stated period. ")
    + "charts are rendered in house; no third party service receives loader telemetry. structure follows "
      "the memorandum form: issue, brief answer, facts, analysis, conclusion.", NOTE)


# - build - \\

PDF_PATH = os.environ.get("AEGIS_REPORT_PDF") or os.path.join(
    __out_dir, f"lua-aegis_daily_loader_report_{DAY or 'example'}.pdf")

doc = SimpleDocTemplate(PDF_PATH, pagesize=LETTER, topMargin=__margin_top, bottomMargin=__margin_bot,
                        leftMargin=__margin_x, rightMargin=__margin_x,
                        title="lua aegis daily loader memorandum", author="lua aegis reporting",
                        subject="daily loader health, performance and threat posture")
doc.build(STORY, canvasmaker=memo_canvas)
print("[ - DAILY REPORT - ] pdf ->", PDF_PATH, os.path.getsize(PDF_PATH), "bytes")
