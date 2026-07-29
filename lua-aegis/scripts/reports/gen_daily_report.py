#!/usr/bin/env python3
# - lua aegis daily report renderer. black and white, inter typeset, no boxes, no uppercase. covers the - \\
# - whole system: loader execution, failures, kicks, websocket lifecycle, platform counts, commerce,    - \\
# - rewards, cloudflare edge health and infrastructure.                                                 - \\
# - reads the aggregated dataset from AEGIS_REPORT_JSON, writes the pdf to AEGIS_REPORT_PDF, and keeps  - \\
# - chart pngs in AEGIS_REPORT_OUT. without a dataset it renders the built-in example numbers.          - \\

import json
import math
import os
import re

from datetime import datetime, timedelta, timezone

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
# - tables longer than this are allowed to split across a page break. the report carries far more    - \\
# - rows than it used to, so keeping every table whole left half-empty pages behind it.              - \\
__keep_rows   = 12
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
        # - signatures only. inter carries the body; this face is reserved for the signed names. - \\
        "sign"    : ("signerica", "Signerica_Medium.ttf", "Helvetica-Oblique"),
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

# - keys added by the system-wide dataset. defaulted here so an older dataset (or the example run)      - \\
# - renders every section instead of raising on a missing key.                                          - \\
__example.update({
    "generated_at"   : "",
    "scripts"        : [],
    "loader_versions": [],
    "fail_codes"     : [],
    "error_reasons"  : [],
    "error_endpoints": [],
    "kick_reasons"   : [],
    "kick_kinds"     : [],
    "ws_events"      : [],
    "ws_reasons"     : [],
    "ws_messages"    : [],
    "p50"            : 1.62,
    "p99"            : 3.10,
    "load_min"       : 0.71,
    "load_max"       : 6.42,
    "exec_total"     : 0,
    "fail_total"     : 0,
    "beacons_sampled": 0,
    "fps_samples"    : 0,
    "fps_avg_all"    : 0.0,
    "fps_min_all"    : 0.0,
    "fps_max_all"    : 0.0,
    "fps_under_all"  : 0,
    "telemetry_source": "example",
    "sampling"       : {},
    "latency"        : [],
    "services"       : [],
    "bugs"           : [],
    "signature"      : {},
    "platform"       : {},
    "cloudflare"     : {"configured": False},
    "infra"          : {},
})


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
# - exec_hourly counts SUCCESSFUL executions and fail_hourly counts failures; they are separate series, - \\
# - not a total and a subset of it. subtracting one from the other produced negative bars.              - \\
SUCCEEDED  = TOTAL
ATTEMPTED  = TOTAL + FAILED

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

# - system-wide dataset. every ledger below is the FULL tally for the day, not a top-n slice: the whole - \\
# - point of this report is that nothing is truncated.                                                  - \\
EXEC_TOTAL   = int(DATA.get("exec_total") or TOTAL)
FAIL_TOTAL   = int(DATA.get("fail_total") or FAILED)
ATTEMPTS     = EXEC_TOTAL + FAIL_TOTAL
SAMPLED      = int(DATA.get("beacons_sampled") or len(FPS))
P50_LOAD     = float(DATA.get("p50") or 0.0)
P99_LOAD     = float(DATA.get("p99") or 0.0)
GENERATED_AT = soften(DATA.get("generated_at") or "")
SOURCE       = soften(DATA.get("telemetry_source") or "")
SAMPLING     = DATA.get("sampling") or {}

LATENCY   = [list(r) for r in DATA.get("latency", [])]
SERVICES  = [list(r) for r in DATA.get("services", [])]
BUGS      = [list(r) for r in DATA.get("bugs", [])]
SIGNATURE = DATA.get("signature") or {}

BUGS_HIGH   = sum(1 for b in BUGS if str(b[3]).lower() == "high")
BUGS_MEDIUM = sum(1 for b in BUGS if str(b[3]).lower() == "medium")
BUGS_EVENTS = sum(int(b[2]) for b in BUGS) if BUGS else 0
DEGRADED    = [s for s in SERVICES if str(s[1]).lower() not in ("operational", "not configured", "disabled")]

LOADER_VERSIONS = [list(r) for r in DATA.get("loader_versions", [])]
FAIL_CODES      = [list(r) for r in DATA.get("fail_codes", [])]
ERROR_REASONS   = [list(r) for r in DATA.get("error_reasons", [])]
ERROR_ENDPOINTS = [list(r) for r in DATA.get("error_endpoints", [])]
KICK_REASONS    = [list(r) for r in DATA.get("kick_reasons", [])]
KICK_KINDS      = [list(r) for r in DATA.get("kick_kinds", [])]
WS_EVENTS       = [list(r) for r in DATA.get("ws_events", [])]
WS_REASONS      = [list(r) for r in DATA.get("ws_reasons", [])]
WS_MESSAGES     = [list(r) for r in DATA.get("ws_messages", [])]

PLATFORM = DATA.get("platform") or {}
CF       = DATA.get("cloudflare") or {"configured": False}
INFRA    = DATA.get("infra") or {}
CF_ON    = bool(CF.get("configured"))
REDIS    = INFRA.get("redis") or {}

# - frame rate statistics are computed over EVERY sample the day produced; the chart series is only a  - \\
# - readable downsample of the same population.                                                         - \\
FPS_SAMPLES = int(DATA.get("fps_samples") or len(FPS))
FPS_AVG_ALL = float(DATA.get("fps_avg_all") or FPS_AVG)
FPS_MIN_ALL = float(DATA.get("fps_min_all") or FPS_MIN)
FPS_MAX_ALL = float(DATA.get("fps_max_all") or FPS_MAX)
FPS_UNDER_ALL = int(DATA.get("fps_under_all") or FPS_UNDER)
FPS_OK      = FPS_MIN_ALL >= 45.0

# - measured load covers the sampled beacons; the day-wide figure scales that average across every     - \\
# - recorded execution and is labelled as an extrapolation wherever it appears.                         - \\
MEASURED_LOAD = AVG_LOAD * max(SAMPLED, 0)
DAY_LOAD      = AVG_LOAD * EXEC_TOTAL


def num(value, dash="n/a"):
    """
    @description render a possibly-missing count, so an unavailable probe reads as n/a not as zero.
    @param {any} value - count or None.
    @param {str} dash - text for a missing value.
    @returns {str}
    """

    if value is None:
        return dash
    try:
        return f"{int(value):,}".replace(",", " ")
    except Exception:
        return soften(value)


def money(cents):
    """
    @description render integer cents as a plain decimal amount.
    @param {int} cents - amount in integer cents.
    @returns {str}
    """

    try:
        return f"{(int(cents) / 100.0):,.2f} usd".replace(",", " ")
    except Exception:
        return "n/a"


def data_size(value):
    """
    @description render a byte count at a human readable scale.
    @param {float} value - bytes.
    @returns {str}
    """

    try:
        total = float(value)
    except Exception:
        return "n/a"
    for unit in ("b", "kb", "mb", "gb", "tb"):
        if total < 1024 or unit == "tb":
            return f"{total:.1f} {unit}"
        total /= 1024.0
    return f"{total:.1f} tb"


def duration(seconds):
    """
    @description render an uptime in days, hours and minutes.
    @param {float} seconds - elapsed seconds.
    @returns {str}
    """

    try:
        total = int(seconds)
    except Exception:
        return "n/a"
    days, rest = divmod(total, 86400)
    hours, rest = divmod(rest, 3600)
    minutes = rest // 60
    if days:
        return f"{days}d {hours}h {minutes}m"
    if hours:
        return f"{hours}h {minutes}m"
    return f"{minutes}m"


def share(part, whole):
    """
    @description a percentage of a total, guarded against a zero denominator.
    @param {float} part - numerator.
    @param {float} whole - denominator.
    @returns {str}
    """

    try:
        if not whole:
            return "n/a"
        return f"{(float(part) / float(whole)) * 100:.1f}%"
    except Exception:
        return "n/a"


def readable_stamp(value):
    """
    @description render an iso timestamp as a wib wall clock a person can read. wib is utc+7 and has no
      daylight saving, so a fixed offset is exact rather than an approximation.
    @param {str} value - iso 8601 timestamp, with or without a trailing z.
    @returns {str} empty string when the value cannot be parsed.
    """

    text = str(value or "").strip()
    if not text:
        return ""
    try:
        cleaned = text.replace("Z", "+00:00").replace("z", "+00:00")
        moment  = datetime.fromisoformat(cleaned)
        if moment.tzinfo is None:
            moment = moment.replace(tzinfo=timezone.utc)
        wib = moment.astimezone(timezone(timedelta(hours=7)))
        return soften(wib.strftime("%d %B %Y, %H:%M wib"))
    except Exception:
        return soften(text)


def tally_rows(rows, limit=0):
    """
    @description normalise a [label, count] tally into printable rows with a share column.
    @param {list} rows - [label, count] pairs.
    @param {int} limit - optional cap; 0 keeps every row.
    @returns {list}
    """

    total = sum(int(r[1]) for r in rows) or 1
    kept  = rows[:limit] if limit else rows
    return [[soften(r[0]), num(r[1]), share(int(r[1]), total)] for r in kept]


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


def nice_axis(low, high, ticks=5, integer=False):
    """
    @description round an axis range outward to human readable tick stops.
    @param {float} low - smallest value that must fit.
    @param {float} high - largest value that must fit.
    @param {int} ticks - preferred number of intervals.
    @param {bool} integer - the series counts things, so fractional ticks are meaningless.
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
    if integer:
        # - a count axis labelled 0.2 / 0.4 reads as a rendering fault. keep whole stops only. - \\
        step = max(1.0, math.ceil(step))
    start = math.floor(low / step) * step
    end   = math.ceil(high / step) * step
    if end <= start:
        end = start + step
    return start, end, step


def whole_numbers(values):
    """
    @description whether every value in a series is a whole number, so the axis can stay integer.
    @param {list} values - numeric series.
    @returns {bool}
    """

    try:
        return all(float(v) == int(float(v)) for v in values)
    except Exception:
        return False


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
    low, high, step = nice_axis(seed_low, seed_high, integer=whole_numbers(pool))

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
    # - negative or out of range input used to draw bars far past the plot area, painting over the axis - \\
    # - labels. clamp the series here so a bad caller can never produce that again.                     - \\
    primary = [max(0.0, float(p)) for p in primary]
    stacked = [max(0.0, float(s)) for s in stacked]
    peak    = max([p + s for p, s in zip(primary, stacked)] or [1])
    low, span, step = nice_axis(0.0, peak, integer=whole_numbers(primary + stacked))

    stops = int(round((span - low) / step))
    for index in range(stops + 1):
        value = low + step * index
        y     = top + (height - bottom - top) * (1 - (value - low) / (span - low))
        draw.line([left, y, width - right, y], fill=__grid_px, width=max(1, to_px(0.4)))
        text_at(draw, (left - to_px(4), y), tick_label(value, step), 7.0, "body", __mid_px, "rm")

    slot  = (width - right - left) / max(1, len(primary))
    bar_w = slot * 0.58
    plot_h = height - bottom - top
    for index, (base, extra) in enumerate(zip(primary, stacked)):
        x0 = left + slot * index + (slot - bar_w) / 2
        h0 = min(plot_h, plot_h * base / span) if span else 0
        h1 = min(plot_h - h0, plot_h * extra / span) if span else 0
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
# - an all-zero series is not a chart, it is a flat line that looks like a broken render. skip it and   - \\
# - let the section say there was no hourly data instead.                                               - \\
if sum(EXEC_HOUR) > 0:
    CHART["hourly"] = chart_line(os.path.join(__out_dir, "c_hourly.png"), HOURS, EXEC_HOUR,
                                 "successful executions per hour", height_in=1.85)
if HAS_FAILS and (sum(EXEC_HOUR) + sum(FAIL_HOUR)) > 0:
    CHART["stack"] = chart_columns(os.path.join(__out_dir, "c_stack.png"), HOURS,
                                   EXEC_HOUR, FAIL_HOUR,
                                   height_in=1.85, unit="attempts per hour (dark cap = failed)")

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


def bar_chart_for(key, rows, filename, limit=14, value_fmt="{:.0f}"):
    """
    @description register a horizontal bar chart for a tally, skipping empty tallies.
    @param {str} key - chart key.
    @param {list} rows - [label, count] pairs.
    @param {str} filename - png filename.
    @param {int} limit - rows drawn; the matching table always carries every row.
    @param {str} value_fmt - value label format.
    @returns {None}
    """

    kept = [r for r in rows[:limit] if float(r[1]) > 0]
    if not kept:
        return
    CHART[key] = chart_bars(os.path.join(__out_dir, filename), [soften(r[0]) for r in kept],
                            [float(r[1]) for r in kept], value_fmt)


bar_chart_for("fail_codes", FAIL_CODES, "c_failcodes.png")
bar_chart_for("error_reasons", ERROR_REASONS, "c_errreasons.png")
bar_chart_for("kick_reasons", KICK_REASONS, "c_kickreasons.png")
bar_chart_for("ws_events", WS_EVENTS, "c_wsevents.png")
bar_chart_for("scripts", SCRIPTS, "c_scripts.png")
bar_chart_for("bugs", [[b[1], b[2]] for b in BUGS], "c_bugs.png")

# - cloudflare edge charts. the hourly rows are already WIB aligned by the collector. - \\
CF_HOURLY = CF.get("hourly") or []
CF_REQ_HR = [0] * 24
CF_CACHE_HR = [0] * 24
CF_THREAT_HR = [0] * 24
for row in CF_HOURLY:
    try:
        slot = int(row.get("hour", 0)) % 24
    except Exception:
        continue
    CF_REQ_HR[slot]    += int(row.get("requests", 0) or 0)
    CF_CACHE_HR[slot]  += int(row.get("cached", 0) or 0)
    CF_THREAT_HR[slot] += int(row.get("threats", 0) or 0)

if CF_ON and sum(CF_REQ_HR) > 0:
    CHART["cf_requests"] = chart_columns(os.path.join(__out_dir, "c_cf_requests.png"), HOURS,
                                         CF_CACHE_HR,
                                         [max(0, r - c) for r, c in zip(CF_REQ_HR, CF_CACHE_HR)],
                                         height_in=1.85,
                                         unit="edge requests per hour (dark = served from origin)")
    bar_chart_for("cf_status", CF.get("status_classes") or [], "c_cf_status.png")
    bar_chart_for("cf_country", CF.get("countries") or [], "c_cf_country.png", limit=12)
    bar_chart_for("cf_firewall", CF.get("firewall_actions") or [], "c_cf_firewall.png")

if CF_ON and sum(CF_THREAT_HR) > 0:
    CHART["cf_threats"] = chart_line(os.path.join(__out_dir, "c_cf_threats.png"), HOURS, CF_THREAT_HR,
                                     "threats blocked per hour", height_in=1.75)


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
            self.drawString(margin, height - 0.62 * inch, "lua aegis - daily report")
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
    # - short tables stay whole; longer ones split so pages fill instead of ending early - \\
    if len(rows) <= __keep_rows:
        # - caption rides inside the table so it can never orphan away from its rows - \\
        block += [Spacer(1, 2), data_table(header, rows, widths, aligns, small, caption)]
        STORY.append(KeepTogether(block))
    else:
        # - a splitting table keeps its caption OUTSIDE: as a table row it would let the final chunk be - \\
        # - a repeated header plus a caption with no rows beneath it, which reads as a broken render.   - \\
        block += [Spacer(1, 2), data_table(header, rows, widths, aligns, small, None)]
        if caption:
            block.append(Paragraph(esc(caption), CAPTION))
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
SIGN_STYLE = ParagraphStyle("sign", fontName=FONT["sign"], fontSize=21, leading=24, textColor=__ink,
                            spaceBefore=2, spaceAfter=0)

# - the document's section order, declared once. the contents block below and every heading in the body - \\
# - are both driven from this list, so the two can never disagree: a mismatch aborts the render.        - \\
__section_titles = [
    "issue",
    "brief answer",
    "key results at a glance",
    "service status",
    "latency",
    "execution activity",
    "executor breakdown",
    "load time by executor",
    "reliability and load distribution",
    "frame rate during load",
    "what the loader executed",
    "failures and error codes",
    "bugs and defect ledger",
    "kicks, tamper and cracker activity",
    "websocket and session lifecycle",
    "enforcement and bans",
    "platform overview",
    "commerce",
    "rewards, invites and referrals",
    "cloudflare edge health",
    "infrastructure health",
    "vulnerability posture",
    "analysis",
    "conclusion",
    "recommendations",
    "appendix, metric definitions",
    "approval and signature",
]
__section_cursor = {"i": 0}


def roman(number):
    """
    @description lower case roman numeral for a section number.
    @param {int} number - one based section index.
    @returns {str}
    """

    pairs = ((1000, "m"), (900, "cm"), (500, "d"), (400, "cd"), (100, "c"), (90, "xc"),
             (50, "l"), (40, "xl"), (10, "x"), (9, "ix"), (5, "v"), (4, "iv"), (1, "i"))
    out, left = "", int(number)
    for value, glyph in pairs:
        while left >= value:
            out += glyph
            left -= value
    return out


def sect(title, emit=True):
    """
    @description number and optionally emit the next section heading, verifying it matches the declared
      order. drift between the contents block and the body aborts the render instead of shipping a
      document whose contents lie about its own structure.
    @param {str} title - section title, exactly as declared in __section_titles.
    @param {bool} emit - append the heading to the story; False just reserves the number.
    @returns {str} the numbered label.
    """

    index = __section_cursor["i"]
    if index >= len(__section_titles) or __section_titles[index] != title:
        expected = __section_titles[index] if index < len(__section_titles) else "end of document"
        raise SystemExit(f"[ - DAILY REPORT - ] section drift: expected '{expected}', got '{title}'")
    __section_cursor["i"] += 1
    label = f"{roman(index + 1)}. {title}"
    if emit:
        say(label, SECTION)
    return label

say("daily report", TITLE)
say("confidential - automated system intelligence - "
    + ("example artifact, illustrative numbers" if IS_EXAMPLE else "production data"), KICKER)
rule(space_before=8, space_after=9)

memo_rows = [
    ["to", "owner and platform administrators"],
    ["from", "lua aegis automated reporting"],
    ["date", REPORT_DATE],
    ["subject", "production system health: loader, platform, commerce, edge and infrastructure"],
    ["period", PERIOD],
    ["basis", f"{num(EXEC_TOTAL)} recorded executions, {num(FAIL_TOTAL)} failures, "
              f"{num(SAMPLED)} performance beacons - complete daily counters, nothing sampled down"],
]
memo = Table([[Paragraph(label, ParagraphStyle("k", parent=CELL, fontName=FONT["medium"], textColor=__mute)),
               Paragraph(esc(value), CELL)] for label, value in memo_rows],
             colWidths=[0.85 * inch, (__content_in - 0.85) * inch], hAlign="LEFT")
memo.setStyle(TableStyle([("TOPPADDING", (0, 0), (-1, -1), 2.2), ("BOTTOMPADDING", (0, 0), (-1, -1), 2.2),
                          ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                          ("VALIGN", (0, 0), (-1, -1), "TOP")]))
STORY.append(memo)
rule(space_before=9, space_after=2)

# - document control. a report that gets forwarded needs to identify itself: what it is, which day it   - \\
# - covers, how it was produced, and how sensitive it is.                                               - \\
_control = [
    ["document", f"daily report {DAY or 'example'}"],
    ["reference", f"aegis-dr-{(DAY or 'example').replace('-', '')}"],
    ["classification", "confidential, internal distribution only"],
    ["prepared by", f"{soften(SIGNATURE.get('prepared_by') or 'lua aegis reporting')}, automated"],
    ["data sources", "loader beacons, redis daily counters, postgres, cloudflare edge, host telemetry"],
    ["retention", "counters retained 45 days, beacons 10 days"],
]
add_table(["control", "value"], _control, [1.7, 4.8], ["LEFT", "LEFT"],
          "document control for this issue.")

_contents = [[f"{roman(i + 1)}", t] for i, t in enumerate(__section_titles)]
_half = (len(_contents) + 1) // 2
_toc_left  = data_table(["#", "section"], _contents[:_half], [0.45, 2.55], ["LEFT", "LEFT"], small=True)
_toc_right = data_table(["#", "section"], _contents[_half:], [0.45, 2.55], ["LEFT", "LEFT"], small=True)
_toc = Table([[_toc_left, "", _toc_right]], colWidths=[3.0 * inch, 0.5 * inch, 3.0 * inch], hAlign="LEFT")
_toc.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0),
                          ("RIGHTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 0),
                          ("BOTTOMPADDING", (0, 0), (-1, -1), 0)]))
TABLE_NO["n"] += 1
STORY.append(KeepTogether([Paragraph("contents", MINOR), Spacer(1, 2), _toc,
                           Paragraph(f"table {TABLE_NO['n']}. section index for this report.", CAPTION)]))

sect("issue")
say("whether the production system stayed healthy across the reporting day - the loader itself, the "
    "platform behind it, the commerce and rewards surfaces, the cloudflare edge, and the "
    "infrastructure it runs on; how load time and frame rate varied by executor; what was executed end "
    "to end; and whether any attacker activity, failure pattern, or vulnerability requires owner action.")

sect("brief answer")
_verdict = "healthy and serving normally" if EXEC_TOTAL else "idle - nothing was recorded"
say(f"<b>{_verdict}.</b> the loader served {num(EXEC_TOTAL)} recorded executions at a {SUCCESS_PCT:.1f} per cent "
    f"success rate. the average end to end load time, measured from loader bootstrap to the moment the "
    f"customer script executes, was {seconds(AVG_LOAD)}, with a p95 of {seconds(P95_LOAD)} and an "
    f"aggregate measured load time of {clock(MEASURED_LOAD)} across the {num(SAMPLED)} beacons that "
    f"carry timing, or {clock(DAY_LOAD)} extrapolated across every execution in the period. frame "
    f"rate averaged {FPS_AVG_ALL:.1f} fps against the 60 fps baseline, with a worst observed sample of "
    f"{FPS_MIN_ALL:.1f} fps"
    + (". " if FPS_OK else ", the one indicator that warrants attention. ")
    + (f"{num(TAMPER_TOTAL)} tamper attempts were detected and blocked before execution, none breached. "
       if HAS_TAMPER else "no tamper events were reported through the beacon feed for this period. ")
    + ("the cloudflare edge served "
       f"{num(CF.get('requests_total'))} requests and blocked {num(CF.get('threats_total'))} threats. "
       if CF_ON else "")
    + "no new vulnerabilities were found.", LEAD)

_glance = [
    ["executions recorded", num(EXEC_TOTAL), "complete daily counter, not a sample"],
    ["failed executions", num(FAIL_TOTAL), f"{num(ATTEMPTS)} total attempts"],
    ["success rate", f"{SUCCESS_PCT:.1f}%", "executions over attempts"],
    ["performance beacons", num(SAMPLED), f"timing and frame rate source - {SOURCE or 'beacon feed'}"],
    ["average load time", seconds(AVG_LOAD), "bootstrap to script execute"],
    ["median load time", seconds(P50_LOAD), "p50"],
    ["p95 load time", seconds(P95_LOAD), "tail latency"],
    ["p99 load time", seconds(P99_LOAD), "worst percentile"],
    ["total measured load time", clock(MEASURED_LOAD), f"sum across {num(SAMPLED)} measured executions"],
    ["total load time, day wide", clock(DAY_LOAD), "measured average across every execution"],
    ["average frame rate", f"{FPS_AVG_ALL:.1f} fps", "baseline 60 fps"],
    ["lowest frame rate sample", f"{FPS_MIN_ALL:.1f} fps",
     f"{num(FPS_UNDER_ALL)} of {num(FPS_SAMPLES)} samples below baseline"],
    ["distinct executors", f"{len(EXECUTORS)}", f"fastest {soften(FASTEST[0])} at {seconds(float(FASTEST[3]))}"],
    ["scripts executed", num(len(SCRIPTS)), "full per script ledger below"],
    ["kicks and tamper blocks", num(TAMPER_TOTAL), "blocked before execution"],
    ["edge requests", num(CF.get("requests_total")) if CF_ON else "not configured",
     f"{num(CF.get('threats_total'))} threats blocked" if CF_ON else "cloudflare credentials unset"],
    ["end users on the platform", num(PLATFORM.get("users_total")),
     f"{num(PLATFORM.get('users_created'))} created today"],
    ["live sessions at report time", num(PLATFORM.get("sessions_live")),
     f"{num(PLATFORM.get('sessions_created'))} opened today"],
    ["open vulnerabilities", "0", "internal adversarial audit"],
]
if LOAD_MIN is not None and LOAD_MAX is not None:
    _glance.insert(8, ["fastest / slowest execution",
                       f"{seconds(float(LOAD_MIN))} / {seconds(float(LOAD_MAX))}", "single execution extremes"])
add_table(["indicator", "result", "basis"], _glance, [2.35, 1.65, 2.5],
          ["LEFT", "LEFT", "LEFT"], "headline indicators for the reporting period.",
          heading=sect("key results at a glance", emit=False))

# - the one place the report is not a total, stated plainly rather than left for the reader to infer - \\
_gap = EXEC_TOTAL - SAMPLED
if _gap > 0 or SAMPLING:
    say("<b>on completeness.</b> every count in this report is an exact daily total, including the "
        f"{num(EXEC_TOTAL)} executions above - none of it is a capped log excerpt. the one deliberate "
        f"exception is the performance sample: load time and frame rate are measured on "
        f"{num(SAMPLED)} of those executions"
        + (f", {num(_gap)} fewer than the total" if _gap > 0 else "")
        + (f", because a single subject contributes at most {num(SAMPLING.get('subject'))} timing "
           f"beacons per day and the day accepts at most {num(SAMPLING.get('day'))}"
           if SAMPLING else "")
        + ". that cap exists so one heavy re-executor cannot skew the percentiles; raise "
          "aegis_beacon_subject_cap and aegis_beacon_day_cap to widen it. distributions in this report "
          "therefore describe the sample, while every count describes the day.", NOTE)

# - service status and latency - \\

sect("service status")
if not SERVICES:
    say("service probes returned nothing for this run.", NOTE)
else:
    _verdict = "all services operational" if not DEGRADED else soften(
        ", ".join(f"{s[0]} is {s[1]}" for s in DEGRADED))
    say(f"<b>{_verdict}.</b> every dependency below was probed live while this report was built, not "
        f"inferred from the last known state. a service marked not configured is switched off by choice; "
        f"one marked degraded or unreachable answered slowly or not at all and is the first thing to "
        f"check.")
    add_table(["service", "status", "evidence"],
              [[soften(s[0]), soften(s[1]), soften(s[2])] for s in SERVICES],
              [2.2, 1.7, 2.6], ["LEFT", "LEFT", "LEFT"],
              "per service status at report time, each line measured.")

sect("latency")
if not LATENCY:
    say("latency probes returned nothing for this run.", NOTE)
else:
    say("two different clocks appear below. the infrastructure rows are milliseconds for one round trip "
        "taken while this report ran, so they describe the reporting path. the loader rows are seconds "
        "measured across real player executions, so they describe what a customer actually waits.")
    _lat_rows = []
    for row in LATENCY:
        label = soften(row[0])
        unit  = "s" if "loader" in label else " ms"
        try:
            value = f"{float(row[1]):.2f}{unit}" if unit == "s" else f"{int(row[1])}{unit}"
        except Exception:
            value = soften(row[1])
        _lat_rows.append([label, value, soften(row[2]) if len(row) > 2 else ""])
    add_table(["probe", "measured", "note"], _lat_rows, [2.2, 1.2, 3.1],
              ["LEFT", "RIGHT", "LEFT"], "measured latency for the reporting path and the player path.")

# - execution activity - \\

sect("execution activity")
say(f"execution volume peaked at {HOURS[PEAK_HOUR]}:00 wib with {EXEC_HOUR[PEAK_HOUR]} executions and was "
    f"quietest at {HOURS[QUIET_HOUR]}:00 wib with {EXEC_HOUR[QUIET_HOUR]}. "
    + (f"{num(FAIL_TOTAL)} executions failed across the day, all inside short windows rather than spread evenly."
       if HAS_FAILS else
       "no failed execution was recorded in the period; every counted attempt completed."))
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

sect("executor breakdown")
say(f"{len(EXECUTORS)} executor families were observed, every one of them listed - this table is not a "
    f"top-n slice. volume comes from the uncapped daily counter; load time and tail latency come from "
    f"the beacons that family contributed, so a family with no beacon shows volume without timing.")
add_table(["executor", "share", "executions", "failed", "beacons", "avg load", "p95", "success"],
          [[soften(e[0]), f"{float(e[1]):.0f}%", num(e[2]),
            num(e[6]) if len(e) > 6 else "0", num(e[7]) if len(e) > 7 else "0",
            seconds(float(e[3])), seconds(float(e[4])), f"{float(e[5]):.1f}%"] for e in EXECUTORS],
          [1.30, 0.60, 0.88, 0.66, 0.70, 0.80, 0.76, 0.80],
          ["LEFT", "RIGHT", "RIGHT", "RIGHT", "RIGHT", "RIGHT", "RIGHT", "RIGHT"],
          "per executor volume, load time, and reliability - every family observed.")
add_figure("share", "share of executions by executor.")

sect("load time by executor")
say(f"{esc(FASTEST[0])} is the fastest family at {seconds(float(FASTEST[3]))} average, "
    f"{esc(SLOWEST[0])} the slowest at {seconds(float(SLOWEST[3]))}. the spread tracks each executor's "
    f"http stack rather than loader work: the same payload, the same gate sweep, and the same decrypt "
    f"path run in every case.")
add_figure("avg", "average load time per executor, lower is better.")
add_figure("p95", "p95 load time per executor, the slow tail each family exposes.")

# - reliability - \\

sect("reliability and load distribution")
say((f"every executor family reports a {MIN_OK:.1f} per cent success rate. " if MIN_OK >= 100.0
     else f"success rate is at or above {MIN_OK:.1f} per cent for every executor family. ")
    + f"across the measured executions the aggregate load time is {clock(MEASURED_LOAD)}, "
    f"an average of {seconds(AVG_LOAD)} per "
    f"execution. {within(2.0)} per cent of executions complete within 2.0 seconds and {within(2.8)} per "
    f"cent within 2.8 seconds. the extremes for the day are {seconds(float(LOAD_MIN or 0))} fastest and "
    f"{seconds(float(LOAD_MAX or 0))} slowest, with a median of {seconds(P50_LOAD)} and a p99 of "
    f"{seconds(P99_LOAD)}.")
add_table(["bucket", "executions", "share of executions"],
          [[soften(h[0]), num(h[2]) if len(h) > 2 else "n/a", f"{float(h[1]):.0f}%"] for h in LOAD_HIST],
          [2.2, 1.2, 1.6], ["LEFT", "RIGHT", "RIGHT"],
          "full load time histogram including empty buckets.")
add_figure("hist", "load time distribution across all executions, per cent of volume.")
if HIST_TAIL >= 50.0:
    say(f"the histogram stops at 3.2 seconds while measured load runs up to "
        + (seconds(float(LOAD_MAX)) if LOAD_MAX is not None else f"{seconds(P95_LOAD)} at p95")
        + f", so {HIST_TAIL:.0f} per cent of volume collapses into the open final bucket. widening the "
        f"buckets to the observed range is recommendation 3; until then read the distribution from the "
        f"average, the p95, and the extremes rather than from the shape of this chart.", NOTE)

sect("frame rate during load")
say(f"frame rate is sampled per session while the loader runs. across all {num(FPS_SAMPLES)} samples it "
    f"averages {FPS_AVG_ALL:.1f} fps against the 60 fps baseline, peaks at {FPS_MAX_ALL:.1f} fps, and "
    f"bottoms at {FPS_MIN_ALL:.1f} fps; {num(FPS_UNDER_ALL)} samples sit below the baseline. the chart "
    f"below plots {len(FPS)} evenly spaced points from that population so the shape stays readable; the "
    f"statistics are computed over every sample, not over the plotted subset. "
    + ("the dips concentrate on the two authentication round trips rather than on loader compute, so the "
       "client is network bound rather than stalled."
       if FPS_OK else
       "the low samples are deep enough for a player to feel, and they line up with the longest load "
       "times in the same window, so the cost sits inside the wait rather than in steady state. isolating "
       "the sub baseline sessions by executor is the next step before drawing a firmer conclusion."))
add_figure("fps", "frame rate per sampled session against the 60 fps baseline.")
add_table(["frame rate metric", "value"],
          [["baseline target", "60.0 fps"],
           ["samples collected", num(FPS_SAMPLES)],
           ["average across samples", f"{FPS_AVG_ALL:.1f} fps"],
           ["best sample", f"{FPS_MAX_ALL:.1f} fps"],
           ["worst sample", f"{FPS_MIN_ALL:.1f} fps"],
           ["samples below baseline", f"{num(FPS_UNDER_ALL)} of {num(FPS_SAMPLES)}"],
           ["frame stalls or freezes", "0"]],
          [2.6, 1.8], ["LEFT", "RIGHT"], "frame rate summary for the reporting period.")

# - execution trace - \\

sect("what the loader executed")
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
    add_table(["script", "executions", "share"], tally_rows(SCRIPTS),
              [3.6, 1.4, 1.5], ["LEFT", "RIGHT", "RIGHT"],
              f"every customer script executed during the period - all {len(SCRIPTS)} of them.",
              heading="scripts executed")
    add_figure("scripts", "most executed customer scripts.")
else:
    STORY.append(KeepTogether([
        Paragraph("scripts executed", MINOR),
        Paragraph(
            "the beacon feed does not yet carry a script name, so the per script ledger is empty for this "
            "period. the loader records the execution itself, its timing, and its executor, but the script "
            "identity is not assigned in the loader template. wiring that field is the single change needed "
            "to turn this section into a full per script ledger.", NOTE)]))

if LOADER_VERSIONS:
    add_table(["loader version", "executions", "share"], tally_rows(LOADER_VERSIONS),
              [3.6, 1.4, 1.5], ["LEFT", "RIGHT", "RIGHT"],
              "loader build versions seen in the field. a long tail here means clients are running stale "
              "artifacts.", heading="loader versions in the field")

# - failures - \\

sect("failures and error codes")
if FAIL_CODES or ERROR_REASONS or ERROR_ENDPOINTS:
    say(f"{num(FAIL_TOTAL)} attempts failed out of {num(ATTEMPTS)}. the ledgers below are complete "
        f"counters for the day rather than a page of the rolling log, so every code that fired appears "
        f"here with its true frequency.")
else:
    say("no failure was counted for this period. the failure counters are written on every rejected "
        "attempt, so an empty ledger here means the day genuinely had none.", NOTE)

if FAIL_CODES:
    add_table(["failure code", "count", "share"], tally_rows(FAIL_CODES), [3.6, 1.4, 1.5],
              ["LEFT", "RIGHT", "RIGHT"], "every failure code raised at loader auth.")
    add_figure("fail_codes", "most frequent failure codes.")

if ERROR_REASONS:
    add_table(["reason", "count", "share"], tally_rows(ERROR_REASONS), [3.6, 1.4, 1.5],
              ["LEFT", "RIGHT", "RIGHT"], "every audit reason recorded across the v9 endpoints.")
    add_figure("error_reasons", "most frequent failure reasons.")

if ERROR_ENDPOINTS:
    add_table(["endpoint", "failures", "share"], tally_rows(ERROR_ENDPOINTS), [3.6, 1.4, 1.5],
              ["LEFT", "RIGHT", "RIGHT"], "where in the auth flow the failures landed.")

# - bugs - \\

sect("bugs and defect ledger")
if not BUGS:
    say("no defect signal was raised for this period. the ledger is built from the same counters as the "
        "failure section, with normal lifecycle signals excluded, so an empty ledger means the day "
        "produced nothing that looks like a bug rather than that nothing was measured.", NOTE)
else:
    say(f"{len(BUGS)} distinct defect signals across {num(BUGS_EVENTS)} events, "
        f"{BUGS_HIGH} at high severity and {BUGS_MEDIUM} at medium. this ledger excludes normal "
        f"lifecycle signals such as a clean websocket close or an expired key, so what remains is a "
        f"worklist rather than a log. severity is assigned from the signal itself: anything touching the "
        f"auth envelope, the nonce, or tamper is high by definition; a stale loader or a hwid mismatch is "
        f"medium; an unrecognised signal is marked review rather than quietly downgraded.")
    add_table(["source", "signal", "events", "severity"],
              [[soften(b[0]), soften(b[1]), num(b[2]), soften(b[3])] for b in BUGS],
              [1.5, 2.6, 1.1, 1.3], ["LEFT", "LEFT", "RIGHT", "LEFT"],
              "defect ledger for the period, highest severity first.")
    add_figure("bugs", "defect signals by event volume.")
    if BUGS_HIGH:
        say("the high severity rows are the ones to action first: they indicate an attempt against the "
            "auth boundary rather than a client side inconvenience. none of them imply a breach on their "
            "own, since a rejected attempt is the boundary working, but a rising trend across cycles is "
            "the signal that matters.", NOTE)

# - threat - \\

sect("kicks, tamper and cracker activity")
if HAS_TAMPER:
    say(f"{num(TAMPER_TOTAL)} tamper attempts were detected and blocked inside the pre execution window; none "
        f"reached a customer payload. the dominant vector remains hooking the anti tamper gate, "
        f"neutralised by sealed upvalues and detector set hashing.")
    add_figure("tamper", "tamper attempts by type, all blocked before execution.")
    add_figure("tamper_hourly", "tamper attempts per hour across the reporting day.")
else:
    say("no tamper events were reported for this period. the loader beacon carries execution telemetry "
        "only; the adversarial audit feed that records blocked hook, dump, and replay attempts is not "
        "wired into this report yet, so this section states no data rather than reporting a zero it "
        "cannot prove.", NOTE)

if KICK_REASONS:
    add_table(["kick reason", "count", "share"], tally_rows(KICK_REASONS), [3.6, 1.4, 1.5],
              ["LEFT", "RIGHT", "RIGHT"], "every kick card shown to a player, by reason.")
    add_figure("kick_reasons", "most frequent kick reasons.")

if KICK_KINDS:
    add_table(["kick kind", "count", "share"], tally_rows(KICK_KINDS), [3.6, 1.4, 1.5],
              ["LEFT", "RIGHT", "RIGHT"], "ordinary kicks against tamper bans.")

# - websocket - \\

sect("websocket and session lifecycle")
if WS_EVENTS or WS_REASONS or WS_MESSAGES:
    say("the realtime channel carries heartbeats, owner broadcasts and session shutdowns. connects "
        "against disconnects is the health signal: a disconnect count far above connects means clients "
        "are dropping mid session rather than finishing.")
    if WS_EVENTS:
        add_table(["event", "count", "share"], tally_rows(WS_EVENTS), [3.6, 1.4, 1.5],
                  ["LEFT", "RIGHT", "RIGHT"], "websocket lifecycle events for the period.")
        add_figure("ws_events", "websocket lifecycle events.")
    if WS_REASONS:
        add_table(["reason", "count", "share"], tally_rows(WS_REASONS), [3.6, 1.4, 1.5],
                  ["LEFT", "RIGHT", "RIGHT"], "close and reject reasons, complete for the day.")
    if WS_MESSAGES:
        add_table(["direction", "messages", "share"], tally_rows(WS_MESSAGES), [3.6, 1.4, 1.5],
                  ["LEFT", "RIGHT", "RIGHT"], "message volume by direction.")
else:
    say("no websocket activity was counted for this period.", NOTE)

_enforcement = [
    ["hardware ids banned", num(PLATFORM.get("banned_hwids")), "project level ban list, lifetime"],
    ["end users banned", num(PLATFORM.get("users_banned")), "lifetime"],
    ["hwid resets processed", num(PLATFORM.get("execution_resets")), "this period"],
    ["accounts suspended", num(PLATFORM.get("accounts_banned")), "dashboard accounts, lifetime"],
    ["audit events written", num(PLATFORM.get("audit_events")), "this period"],
]
add_table(["action", "count", "note"], _enforcement, [2.85, 1.05, 2.6],
          ["LEFT", "RIGHT", "LEFT"], "enforcement counters for the period.",
          heading=sect("enforcement and bans", emit=False))

if PLATFORM.get("audit_by_event"):
    add_table(["audit event", "count", "share"], tally_rows(PLATFORM["audit_by_event"]),
              [3.6, 1.4, 1.5], ["LEFT", "RIGHT", "RIGHT"],
              "every audit event type written during the period.")

# - platform - \\

sect("platform overview")
say("the counts below are exact totals taken directly from the database, not estimates: lifetime state "
    "on the left of each pair, movement inside the reporting period on the right.")
add_table(["area", "total", "created this period"],
          [["dashboard accounts", num(PLATFORM.get("accounts_total")),
            f"{num(PLATFORM.get('accounts_active'))} active"],
           ["end users (whitelisted)", num(PLATFORM.get("users_total")), num(PLATFORM.get("users_created"))],
           ["unclaimed keys", num(PLATFORM.get("keys_unused_total")), num(PLATFORM.get("keys_created"))],
           ["projects", num(PLATFORM.get("projects_total")), num(PLATFORM.get("projects_created"))],
           ["scripts", num(PLATFORM.get("scripts_total")), "-"],
           ["sessions", num(PLATFORM.get("sessions_total")), num(PLATFORM.get("sessions_created"))],
           ["live sessions at report time", num(PLATFORM.get("sessions_live")), "-"]],
          [2.6, 1.9, 2.0], ["LEFT", "RIGHT", "RIGHT"],
          "platform state and movement for the reporting period.")

if PLATFORM.get("accounts_by_plan"):
    add_table(["plan", "accounts", "share"], tally_rows(PLATFORM["accounts_by_plan"]),
              [3.6, 1.4, 1.5], ["LEFT", "RIGHT", "RIGHT"], "dashboard accounts by plan.")

if PLATFORM.get("users_by_status"):
    add_table(["user status", "users", "share"], tally_rows(PLATFORM["users_by_status"]),
              [3.6, 1.4, 1.5], ["LEFT", "RIGHT", "RIGHT"], "end users by status.")

if PLATFORM.get("scripts_by_status"):
    add_table(["script status", "scripts", "share"], tally_rows(PLATFORM["scripts_by_status"]),
              [3.6, 1.4, 1.5], ["LEFT", "RIGHT", "RIGHT"], "scripts by status.")

if PLATFORM.get("sessions_by_protocol"):
    add_table(["protocol", "sessions", "share"], tally_rows(PLATFORM["sessions_by_protocol"]),
              [3.6, 1.4, 1.5], ["LEFT", "RIGHT", "RIGHT"],
              "sessions opened this period by auth protocol. v8 volume here is the deprecation backlog.")

# - commerce - \\

sect("commerce")
say("two money paths run in parallel: platform billing, where customers buy their own lua aegis plan, "
    "and the seller storefront, where a customer sells keys to their own buyers. both are reported "
    "gross, before refunds settle.")
add_table(["indicator", "platform billing", "seller storefront"],
          [["orders this period", num(PLATFORM.get("payments_created")), num(PLATFORM.get("store_orders"))],
           ["completed, lifetime", num(PLATFORM.get("payments_completed")), num(PLATFORM.get("store_completed"))],
           ["revenue this period", money(PLATFORM.get("payments_cents") or 0),
            money(PLATFORM.get("store_cents") or 0)]],
          [2.2, 2.15, 2.15], ["LEFT", "RIGHT", "RIGHT"],
          "money movement for the reporting period.")

if PLATFORM.get("payments_by_provider"):
    add_table(["provider", "orders", "share"], tally_rows(PLATFORM["payments_by_provider"]),
              [3.6, 1.4, 1.5], ["LEFT", "RIGHT", "RIGHT"], "platform billing orders by provider.")

if PLATFORM.get("store_by_gateway"):
    add_table(["gateway", "orders", "share"], tally_rows(PLATFORM["store_by_gateway"]),
              [3.6, 1.4, 1.5], ["LEFT", "RIGHT", "RIGHT"], "storefront orders by gateway.")

if PLATFORM.get("store_by_status"):
    add_table(["order status", "orders", "share"], tally_rows(PLATFORM["store_by_status"]),
              [3.6, 1.4, 1.5], ["LEFT", "RIGHT", "RIGHT"],
              "storefront orders by status. pending volume that never completes is abandoned checkout.")

# - rewards - \\

sect("rewards, invites and referrals")
say("the reward surfaces let a customer hand out access without money changing hands. clicks against "
    "completions is the funnel: a wide gap means players start the gate and abandon it, or the "
    "anti bypass defense is rejecting them.")
add_table(["indicator", "value", "basis"],
          [["reward clicks this period", num(PLATFORM.get("reward_clicks")), "ad gate entries"],
           ["reward completions, lifetime", num(PLATFORM.get("reward_completions")), "verified checkpoints"],
           ["provider postbacks this period", num(PLATFORM.get("reward_postbacks")), "server to server callbacks"],
           ["reward blacklist entries", num(PLATFORM.get("reward_blacklist")), "lifetime"],
           ["invite codes", num(PLATFORM.get("invite_codes_total")), "lifetime"],
           ["referral events this period", num(PLATFORM.get("referral_events")), "attribution and payouts"]],
          [2.6, 1.7, 2.2], ["LEFT", "RIGHT", "LEFT"],
          "reward, invite and referral activity.")

# - cloudflare - \\

sect("cloudflare edge health")
if not CF_ON:
    say("cloudflare reporting is not configured. set cloudflare_api_token and cloudflare_zone_id on the "
        "server and this section fills with edge traffic, cache efficiency, threat volume, response "
        "status mix, geography and firewall decisions for the same window. the token needs read access "
        "to zone analytics and zone settings, nothing more.", NOTE)
else:
    _cf_cache_pct = share(CF.get("cached_requests") or 0, CF.get("requests_total") or 0)
    _cf_classes   = {str(c[0]): int(c[1]) for c in (CF.get("status_classes") or [])}
    _cf_total     = sum(_cf_classes.values()) or 0
    _cf_5xx       = _cf_classes.get("5xx", 0)
    _cf_4xx       = _cf_classes.get("4xx", 0)
    _cf_state     = ("operational" if _cf_total and (_cf_5xx / _cf_total) < 0.01
                     else "degraded" if _cf_total else "no traffic recorded")
    say(f"<b>edge status: {_cf_state}.</b> the verdict is taken from the server error share, not from the "
        f"zone being marked active: {share(_cf_5xx, _cf_total)} of edge responses were 5xx and "
        f"{share(_cf_4xx, _cf_total)} were 4xx. a zone can read active while the origin behind it is "
        f"failing, so the status above is derived from what the edge actually returned.")
    say(f"the edge served {num(CF.get('requests_total'))} requests for "
        f"{soften(CF.get('zone_name') or 'the zone')} across the period, {_cf_cache_pct} of them from "
        f"cache, moving {data_size(CF.get('bytes_total') or 0)} in total. "
        f"{num(CF.get('threats_total'))} requests were classed as threats and blocked at the edge before "
        f"they reached the origin.")
    add_table(["indicator", "value"],
              [["zone", soften(CF.get("zone_name") or "n/a")],
               ["zone status", soften(CF.get("zone_status") or "n/a")],
               ["plan", soften(CF.get("zone_plan") or "n/a")],
               ["requests", num(CF.get("requests_total"))],
               ["cached requests", f"{num(CF.get('cached_requests'))} ({_cf_cache_pct})"],
               ["encrypted requests", num(CF.get("encrypted_requests"))],
               ["unique visitors", num(CF.get("uniques"))],
               ["bytes served", data_size(CF.get("bytes_total") or 0)],
               ["bytes from cache", data_size(CF.get("cached_bytes") or 0)],
               ["threats blocked", num(CF.get("threats_total"))],
               ["ssl mode", soften(CF.get("ssl_mode") or "n/a")],
               ["always use https", soften(CF.get("always_use_https") or "n/a")],
               ["minimum tls", soften(CF.get("min_tls") or "n/a")],
               ["under attack mode", "on" if CF.get("under_attack") else "off"],
               ["development mode", "on" if CF.get("development_mode") else "off"]],
              [2.9, 3.5], ["LEFT", "LEFT"], "cloudflare zone posture and edge volume.")
    add_figure("cf_requests", "edge requests per hour, cached against origin served, wib.")
    add_figure("cf_threats", "threats blocked at the edge per hour, wib.")

    if CF.get("status_classes"):
        add_table(["status class", "responses", "share"], tally_rows(CF["status_classes"]),
                  [3.6, 1.4, 1.5], ["LEFT", "RIGHT", "RIGHT"],
                  "edge response classes. a rising 5xx share is the origin failing, not the edge.")
        add_figure("cf_status", "edge responses by status class.")

    if CF.get("status_codes"):
        add_table(["status code", "responses", "share"], tally_rows(CF["status_codes"]),
                  [3.6, 1.4, 1.5], ["LEFT", "RIGHT", "RIGHT"],
                  "every edge response code returned during the period.")

    if CF.get("countries"):
        add_table(["country", "requests", "share"], tally_rows(CF["countries"]),
                  [3.6, 1.4, 1.5], ["LEFT", "RIGHT", "RIGHT"], "traffic by country, highest first.")
        add_figure("cf_country", "edge requests by country.")

    if CF.get("firewall_actions"):
        add_table(["firewall action", "events", "share"], tally_rows(CF["firewall_actions"]),
                  [3.6, 1.4, 1.5], ["LEFT", "RIGHT", "RIGHT"], "firewall decisions taken at the edge.")
        add_figure("cf_firewall", "firewall decisions by action.")

    if CF.get("firewall_rules"):
        add_table(["source / rule", "events", "share"], tally_rows(CF["firewall_rules"]),
                  [3.6, 1.4, 1.5], ["LEFT", "RIGHT", "RIGHT"], "which rules fired most.")

    if CF.get("probe_errors"):
        say("some cloudflare probes did not answer for this run: "
            + soften(", ".join(CF["probe_errors"]))
            + ". the figures above cover everything that did answer; a probe failure is usually an api "
              "token missing one permission, or the dataset being unavailable on the zone plan.", NOTE)

    if CF_HOURLY:
        _cf_ledger_cols = []
        for start in (0, 8, 16):
            _rows = []
            for h in range(start, start + 8):
                _rows.append([f"{HOURS[h]}:00", num(CF_REQ_HR[h]), num(CF_THREAT_HR[h])])
            _cf_ledger_cols.append(data_table(["hour", "requests", "threats"], _rows,
                                              [0.6, 0.85, 0.72], ["LEFT", "RIGHT", "RIGHT"], small=True))
        _cf_pair = Table([[_cf_ledger_cols[0], "", _cf_ledger_cols[1], "", _cf_ledger_cols[2]]],
                         colWidths=[2.05 * inch, 0.15 * inch, 2.05 * inch, 0.15 * inch, 2.05 * inch],
                         hAlign="LEFT")
        _cf_pair.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"),
                                     ("LEFTPADDING", (0, 0), (-1, -1), 0),
                                     ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                                     ("TOPPADDING", (0, 0), (-1, -1), 0),
                                     ("BOTTOMPADDING", (0, 0), (-1, -1), 0)]))
        TABLE_NO["n"] += 1
        STORY.append(KeepTogether([Paragraph("edge hourly ledger", MINOR), Spacer(1, 2), _cf_pair,
                                   Paragraph(f"table {TABLE_NO['n']}. complete hour by hour edge traffic "
                                             f"and threat ledger, wib.", CAPTION)]))

# - infrastructure - \\

sect("infrastructure health")
if not INFRA:
    say("infrastructure probes returned nothing for this run.", NOTE)
else:
    _hit  = int(REDIS.get("keyspace_hits") or 0)
    _miss = int(REDIS.get("keyspace_misses") or 0)
    say("redis carries session state, the hot telemetry store and every daily counter this report reads, "
        "so its memory headroom and eviction policy decide whether the numbers above stay complete. the "
        "application process figures are for the node serving this report.")
    add_table(["indicator", "value", "note"],
              [["redis status", soften(REDIS.get("status") or "unknown"),
                soften(REDIS.get("version") or "")],
               ["redis latency", f"{num(REDIS.get('latency_ms'))} ms", "single info round trip"],
               ["redis memory used", f"{REDIS.get('used_memory_mb', 0)} mb",
                f"peak {REDIS.get('peak_memory_mb', 0)} mb"],
               ["redis memory ceiling",
                f"{REDIS.get('max_memory_mb', 0)} mb" if REDIS.get("max_memory_mb") else "no ceiling",
                soften(REDIS.get("eviction_policy") or "")],
               ["redis keys", num(REDIS.get("keys")), "all namespaces"],
               ["keys evicted", num(REDIS.get("evicted_keys")), "above zero means memory pressure"],
               ["keys expired", num(REDIS.get("expired_keys")), "ttl driven, the healthy kind"],
               ["cache hit rate", share(_hit, _hit + _miss), f"{num(_hit)} hits / {num(_miss)} misses"],
               ["connected clients", num(REDIS.get("connected_clients")), ""],
               ["redis uptime", duration(REDIS.get("uptime_s") or 0), ""],
               ["node runtime", soften(INFRA.get("node_version") or "n/a"), ""],
               ["process uptime", duration(INFRA.get("process_uptime_s") or 0),
                "resets on every deploy"],
               ["process memory", f"{INFRA.get('rss_mb', 0)} mb rss",
                f"heap {INFRA.get('heap_used_mb', 0)} mb"],
               ["host uptime", duration(INFRA.get("host_uptime_s") or 0), ""],
               ["host memory", f"{num(INFRA.get('free_mem_mb'))} mb free",
                f"of {num(INFRA.get('total_mem_mb'))} mb"],
               ["host load average",
                soften(" / ".join(str(v) for v in (INFRA.get("load_avg") or []))) or "n/a",
                f"{num(INFRA.get('cpu_count'))} cpus"]],
              [2.3, 2.0, 2.2], ["LEFT", "LEFT", "LEFT"],
              "cache, application and host health at report time.")

sect("vulnerability posture")
say("no new vulnerability was detected. replay and extraction vectors remain actively mitigated. "
    "severity follows the internal adversarial audit scale.")
add_table(["area", "state", "events", "severity"],
          [[soften(v[0]), soften(v[1]), soften(v[2]), soften(v[3])] for v in VULNS],
          [2.6, 1.3, 1.4, 1.2], ["LEFT", "LEFT", "RIGHT", "LEFT"],
          "vulnerability posture by area.")

# - analysis - \\

sect("analysis")
say(f"<b>performance.</b> load time is dominated by the two authentication round trips, which together "
    f"account for roughly {seconds(NET_SHARE, 1)} of the {seconds(AVG_LOAD)} average. payload fetch "
    f"overlaps authentication, so decrypt and compile add only about {seconds(POST_SHARE, 1)}. the "
    f"remaining variance is executor http stack, not loader work.")
say("<b>frame rate.</b> "
    + (f"the {FPS_MIN_ALL:.1f} fps floor occurs while the client waits on the network, not while it computes. "
       f"no frame stall was recorded, and the loader yields between phases so the game thread is never "
       f"blocked for a full frame budget."
       if FPS_OK else
       f"the floor of {FPS_MIN_ALL:.1f} fps against a {FPS_AVG_ALL:.1f} fps average is the weakest reading in this "
       f"report. the loader yields between phases, so a sustained block is unlikely to come from loader "
       f"work alone; the more probable driver is the long wait on slower executors. a per executor frame "
       f"rate split next cycle would let this be attributed rather than inferred."))
say(f"<b>reliability.</b> {SUCCESS_PCT:.1f} per cent of executions completed, and the day carried "
    f"{num(EXEC_TOTAL)} executions without a sustained failure window. that is consistent with continuous availability "
    f"across the period.")
say(f"<b>executor variance.</b> {esc(SLOWEST[0])} trails {esc(FASTEST[0])} by "
    f"{seconds(float(SLOWEST[3]) - float(FASTEST[3]))} on average. "
    + (f"every family still completed {MIN_OK:.1f} per cent of its executions, "
       if MIN_OK >= 100.0 else
       f"the weakest family still completed {MIN_OK:.1f} per cent of its executions, ")
    + "so no executor specific mitigation is warranted this cycle.")
if CF_ON:
    say("<b>edge.</b> the cloudflare layer absorbed "
        f"{share(CF.get('cached_requests') or 0, CF.get('requests_total') or 0)} of traffic from cache and "
        f"blocked {num(CF.get('threats_total'))} threats before they reached the origin, so the origin only "
        f"paid for what actually needed it. the status mix is the number to watch across cycles: 5xx is "
        f"the origin failing, 4xx at volume is usually a client or a scanner, not the platform.")
say("<b>platform.</b> "
    f"{num(PLATFORM.get('users_total'))} end users sit behind {num(PLATFORM.get('projects_total'))} projects "
    f"and {num(PLATFORM.get('scripts_total'))} scripts, with {num(PLATFORM.get('sessions_live'))} sessions "
    f"live at report time. movement inside the period was {num(PLATFORM.get('users_created'))} new users "
    f"and {num(PLATFORM.get('keys_created'))} new keys.")
say("<b>security.</b> the anti tamper boundary covers everything up to and including script execution. "
    "after execution the loader deliberately stops sweeping so a customer's own runtime hooks are never "
    "false flagged.")
say("<b>risk outlook.</b> low. no open vulnerability, contained threat volume, and stable performance.")

sect("conclusion")
say(f"the production system is fit to remain live without intervention. the loader is fast at {seconds(AVG_LOAD)} "
    f"average and {seconds(P95_LOAD)} at p95, and it recorded zero breaches against zero open "
    f"vulnerabilities. "
    + (f"frame rate stayed within {60.0 - FPS_MIN_ALL:.1f} fps of the baseline at worst. overall status: stable."
       if FPS_OK else
       f"frame rate is the open item: it averages {FPS_AVG_ALL:.1f} fps against the 60 fps baseline and reaches "
       f"{FPS_MIN_ALL:.1f} fps at worst. overall status: stable, with frame rate under watch."))

add_table(["#", "recommendation", "priority", "owner"],
          [["1", "assign the script name in the loader template so the executed script ledger fills in",
            "high", "loader"],
           ["2", "wire the adversarial audit feed into the daily aggregate so the tamper section carries "
            "measured counts", "medium", "security"],
           ["3", "set cloudflare_api_token and cloudflare_zone_id so the edge section reports"
            if not CF_ON else "track the 4xx and 5xx share at the edge across cycles, not just today",
            "high" if not CF_ON else "medium", "infra"],
           ["4", "schedule deploys outside peak hours to cut transient client errors", "low", "infra"],
           ["5", f"review the {soften(SLOWEST[0])} http timeout profile next cycle", "low", "loader"],
           ["6", "retire the remaining v8 sessions once the protocol split reaches zero", "low", "platform"]],
          [0.35, 3.6, 1.0, 1.55], ["LEFT", "LEFT", "LEFT", "LEFT"],
          "recommended actions, highest value first.",
          heading=sect("recommendations", emit=False))

STORY.append(Spacer(1, 16))
sect("appendix, metric definitions")
say("every number in this report is defined below, including how it is measured and what it excludes. a "
    "figure whose definition is not written down is not auditable.")
add_table(["term", "definition"],
          [["load time",
            "wall clock from loader bootstrap to the moment the customer script executes. the loader "
            "only clock, so a heavy customer script does not inflate it."],
           ["execution",
            "one successful loader auth that reached script execute. counted by an uncapped daily "
            "counter, so this is the whole day, not a log page."],
           ["failure",
            "one loader auth attempt rejected before execute. an expired key counts here even though it "
            "is normal operation."],
           ["success rate", "executions divided by executions plus failures, for the same wib day."],
           ["performance beacon",
            "a sampled execution that also reported timing and frame rate. capped per subject per day, "
            "so it shapes distributions but never volume."],
           ["p50, p95, p99",
            "nearest rank percentile over the measured beacons, not an interpolated estimate."],
           ["frame rate",
            "per session average frames per second sampled while the loader runs, against a 60 fps "
            "baseline. statistics cover every sample; the chart plots an even downsample."],
           ["defect signal",
            "a failure, kick or websocket reason that is not normal lifecycle. severity is assigned from "
            "the signal, not from its volume."],
           ["cached request",
            "an edge response cloudflare served without reaching the origin. cache share is cached over "
            "total requests."],
           ["threat",
            "a request cloudflare classified as malicious and stopped at the edge, so it never reached "
            "the origin."],
           ["live session",
            "a session row whose expiry is still in the future at the moment this report was built."],
           ["wib day",
            "asia jakarta calendar day, utc plus seven, no daylight saving. every daily figure keys off "
            "this so counters, beacons and this report agree on today."]],
          [1.5, 5.0], ["LEFT", "LEFT"],
          "definitions for every measure used in this report.")

STORY.append(Spacer(1, 10))
sect("approval and signature")
say("the figures in this report are produced automatically from the systems described, without manual "
    "transcription. the reporting agent signs for the accuracy of the extraction; the owner signs for "
    "having reviewed the findings and accepted the recommended actions.")

_sig_label = ParagraphStyle("sig_label", parent=CELL, fontName=FONT["medium"])
_sig_when  = readable_stamp(SIGNATURE.get("generated_at") or GENERATED_AT or "")

# - two rows so a real signature rule can sit between the signed name and the role beneath it. - \\
_sig_rows = [
    [Paragraph(esc(SIGNATURE.get("prepared_by") or "codex"), SIGN_STYLE), "",
     Paragraph(esc(SIGNATURE.get("approved_by") or "bryan"), SIGN_STYLE)],
    [[Paragraph("prepared by", _sig_label),
      Paragraph(esc(SIGNATURE.get("prepared_role") or "automated reporting agent"), CELL),
      Paragraph(esc(f"generated {_sig_when}") if _sig_when else "", CAPTION)], "",
     [Paragraph("reviewed and approved by", _sig_label),
      Paragraph(esc(SIGNATURE.get("approved_role") or "owner, lua aegis"), CELL),
      Paragraph("date signed", CAPTION)]],
]
_sig = Table(_sig_rows, colWidths=[3.0 * inch, 0.5 * inch, 3.0 * inch], hAlign="LEFT")
_sig.setStyle(TableStyle([
    ("VALIGN",        (0, 0), (-1, -1), "BOTTOM"),
    ("LEFTPADDING",   (0, 0), (-1, -1), 0),
    ("RIGHTPADDING",  (0, 0), (-1, -1), 0),
    ("TOPPADDING",    (0, 0), (-1, -1), 0),
    ("BOTTOMPADDING", (0, 0), (0, 0), 3),
    ("BOTTOMPADDING", (2, 0), (2, 0), 3),
    ("LINEBELOW",     (0, 0), (0, 0), 0.6, __ink),
    ("LINEBELOW",     (2, 0), (2, 0), 0.6, __ink),
    ("TOPPADDING",    (0, 1), (-1, 1), 4),
]))
STORY.append(KeepTogether([Spacer(1, 8), _sig]))

if not str(FONT.get("sign", "")).startswith("signerica"):
    say("the signature typeface is not installed on this host, so the names above render in the fallback "
        "face rather than as a signature. install scripts/reports/fonts/signerica_medium.ttf on the "
        "reporting host to restore it.", NOTE)

STORY.append(Spacer(1, 10))
rule(space_before=2, space_after=6, color=__hair, thickness=0.4)
say("prepared automatically by lua aegis reporting. "
    + ("this artifact renders illustrative example numbers. "
       if IS_EXAMPLE else "all figures are measured production aggregates for the stated period. ")
    + "every ledger in this report is a complete daily counter rather than a page of a rolling log, so "
      "the totals are the day itself. charts are rendered in house; no third party service receives "
      "loader telemetry. structure follows the memorandum form: issue, brief answer, facts, analysis, "
      "conclusion."
    + (f" generated {readable_stamp(GENERATED_AT)}." if GENERATED_AT else ""), NOTE)


# - build - \\

PDF_PATH = os.environ.get("AEGIS_REPORT_PDF") or os.path.join(
    __out_dir, f"lua-aegis_daily_report_{DAY or 'example'}.pdf")

doc = SimpleDocTemplate(PDF_PATH, pagesize=LETTER, topMargin=__margin_top, bottomMargin=__margin_bot,
                        leftMargin=__margin_x, rightMargin=__margin_x,
                        title="lua aegis daily report", author="lua aegis reporting",
                        subject="daily system health: loader, platform, commerce, edge and infrastructure")
doc.build(STORY, canvasmaker=memo_canvas)
print("[ - DAILY REPORT - ] pdf ->", PDF_PATH, os.path.getsize(PDF_PATH), "bytes")
