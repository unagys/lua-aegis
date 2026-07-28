"""Design tokens and flowable builders for the release readiness PDF.

Implements one business-brief style system: US Letter portrait, 1 inch margins,
Inter type scale, explicit table geometry, ASCII-only text.
"""

import os
import re

from reportlab.lib             import colors
from reportlab.lib.enums       import TA_CENTER, TA_LEFT
from reportlab.lib.pagesizes   import LETTER
from reportlab.lib.styles      import ParagraphStyle
from reportlab.lib.units       import inch, mm
from reportlab.lib.utils       import ImageReader
from reportlab.pdfbase         import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus        import Image, KeepTogether, Paragraph, Spacer, Table, TableStyle

# - page geometry tokens - \\
__page_size      = LETTER
__margin_x       = 1.00 * inch
__margin_top     = 0.95 * inch
__margin_bottom  = 0.90 * inch
__content_width  = __page_size[0] - (2 * __margin_x)
__content_height = __page_size[1] - __margin_top - __margin_bottom

# - colour tokens. the document is deliberately monochrome: meaning is carried by wording and - \\
# - weight, never by hue, so it survives greyscale printing and photocopying unchanged.        - \\
__ink         = colors.HexColor("#000000")
__ink_2       = colors.HexColor("#3A3A3A")
__ink_3       = colors.HexColor("#6E6E6E")
__accent      = colors.HexColor("#000000")
__accent_soft = colors.HexColor("#F2F2F2")
__rule        = colors.HexColor("#BFBFBF")
__zebra       = colors.HexColor("#F4F4F4")
__paper       = colors.white
__good        = __ink
__warn        = __ink_2
__bad         = __ink

__tone_map = {
    "info": (__ink, __paper),
    "good": (__ink, __paper),
    "warn": (__ink, __paper),
    "bad" : (__ink, __paper),
}

# - verdict tokens. all monochrome; the token text itself is the signal. - \\
__state_colours = [
    ("UNVERIFIED", __ink_3),
    ("RESOLVED",   __ink),
    ("PARTLY",     __ink_2),
    ("PARTIAL",    __ink_2),
    ("BLOCKED",    __ink),
    ("BLOCKER",    __ink),
    ("PASS",       __ink),
    ("OPEN",       __ink),
    ("NOT",        __ink),
    ("YES",        __ink),
    ("NO",         __ink),
]

# - the pdf skill bans exotic unicode punctuation - \\
__ascii_folds = [
    ("\u2014", " - "), ("\u2013", "-"),   ("\u2011", "-"),  ("\u2212", "-"),
    ("\u2018", "'"),   ("\u2019", "'"),   ("\u201c", '"'),  ("\u201d", '"'),
    ("\u2026", "..."), ("\u00b7", " / "), ("\u2022", "-"),
    ("\u2192", "->"),  ("\u2190", "<-"),  ("\u00d7", "x"),  ("\u00a0", " "),
    ("\u2264", "<="),  ("\u2265", ">="),  ("\u00e9", "e"),
]


def fold_ascii(text):
    """Fold typographic unicode down to plain ASCII.

    @description Replaces dashes, quotes and symbols the PDF skill bans.
    @param text raw source string
    @returns ASCII-only string
    """

    out = str(text)
    for src, dst in __ascii_folds:
        out = out.replace(src, dst)
    out = out.encode("ascii", "ignore").decode("ascii")
    out = re.sub(r" {2,}", " ", out)

    return out


def markup(text):
    """Escape XML and expand the inline markup dialect.

    @description Supports bold and code spans inside authored content strings.
    @param text authored string
    @returns reportlab-safe inline markup
    """

    out = fold_ascii(text)
    out = out.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    out = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", out)
    out = re.sub(r"`(.+?)`", r'<font face="Courier" size="8.4">\1</font>', out)

    return out


def register_fonts(font_dir):
    """Register the Inter family, falling back to Helvetica when absent.

    @description Keeps one typeface across headings, body and tables.
    @param font_dir directory holding the Inter TTF files
    @returns dict of role to registered font name
    """

    faces = {
        "body"  : ("Inter-Regular.ttf",  "inter"),
        "medium": ("Inter-Medium.ttf",   "inter_medium"),
        "bold"  : ("Inter-SemiBold.ttf", "inter_semibold"),
        "italic": ("Inter-Italic.ttf",   "inter_italic"),
        # - signerica is personal-use licensed, so it is gitignored. absent copy falls back to - \\
        # - inter italic and the signature block still renders. - \\
        "script": ("Signerica_Medium.ttf", "signerica"),
    }
    fallback = {
        "body"  : "Helvetica",
        "medium": "Helvetica",
        "bold"  : "Helvetica-Bold",
        "italic": "Helvetica-Oblique",
        "script": "Helvetica-Oblique",
    }
    resolved = {}

    for role, (file_name, font_name) in faces.items():
        path = os.path.join(font_dir, file_name)
        if os.path.exists(path):
            pdfmetrics.registerFont(TTFont(font_name, path))
            resolved[role] = font_name
        else:
            resolved[role] = resolved.get("italic", fallback[role]) if role == "script" else fallback[role]

    return resolved


def build_styles(fonts):
    """Resolve the design preset into concrete paragraph styles.

    @description One token map drives every heading, body and table style.
    @param fonts dict returned by register_fonts
    @returns dict of style name to ParagraphStyle
    """

    body_font = fonts["body"]
    bold_font = fonts["bold"]
    med_font  = fonts["medium"]
    ital_font = fonts["italic"]

    styles = {}

    styles["title"] = ParagraphStyle(
        "title", fontName=bold_font, fontSize=25, leading=29, textColor=__ink, spaceAfter=6,
    )
    styles["subtitle"] = ParagraphStyle(
        "subtitle", fontName=body_font, fontSize=12, leading=17, textColor=__ink_2, spaceAfter=14,
    )
    styles["eyebrow"] = ParagraphStyle(
        "eyebrow", fontName=med_font, fontSize=8.4, leading=11, textColor=__accent, spaceAfter=9,
    )
    styles["h1"] = ParagraphStyle(
        "h1", fontName=bold_font, fontSize=15, leading=19, textColor=__accent,
        spaceBefore=20, spaceAfter=2,
    )
    styles["h2"] = ParagraphStyle(
        "h2", fontName=bold_font, fontSize=11.4, leading=15, textColor=__ink,
        spaceBefore=15, spaceAfter=4,
    )
    styles["h3"] = ParagraphStyle(
        "h3", fontName=med_font, fontSize=10, leading=13.5, textColor=__ink_2,
        spaceBefore=11, spaceAfter=3,
    )
    styles["body"] = ParagraphStyle(
        "body", fontName=body_font, fontSize=9.8, leading=14.6, textColor=__ink,
        spaceAfter=8, alignment=TA_LEFT,
    )
    styles["lead"] = ParagraphStyle(
        "lead", fontName=body_font, fontSize=10.5, leading=16, textColor=__ink_2, spaceAfter=10,
    )
    styles["bullet"] = ParagraphStyle(
        "bullet", parent=styles["body"], leftIndent=15, bulletIndent=3, spaceAfter=5,
    )
    styles["step"] = ParagraphStyle(
        "step", parent=styles["body"], leftIndent=19, bulletIndent=3, spaceAfter=6,
    )
    styles["cell"] = ParagraphStyle(
        "cell", fontName=body_font, fontSize=8.6, leading=12.4, textColor=__ink,
    )
    styles["cell_center"] = ParagraphStyle(
        "cell_center", parent=styles["cell"], alignment=TA_CENTER,
    )
    styles["cell_head"] = ParagraphStyle(
        "cell_head", fontName=bold_font, fontSize=8.4, leading=11.5, textColor=__ink,
    )
    styles["cell_head_center"] = ParagraphStyle(
        "cell_head_center", parent=styles["cell_head"], alignment=TA_CENTER,
    )
    styles["caption"] = ParagraphStyle(
        "caption", fontName=ital_font, fontSize=8.4, leading=12.2, textColor=__ink_3,
        spaceBefore=5, spaceAfter=13,
    )
    styles["table_caption"] = ParagraphStyle(
        "table_caption", fontName=med_font, fontSize=8.8, leading=12, textColor=__ink_2,
        spaceBefore=2, spaceAfter=5,
    )
    styles["callout_title"] = ParagraphStyle(
        "callout_title", fontName=bold_font, fontSize=9.6, leading=13, textColor=__ink, spaceAfter=3,
    )
    styles["callout_body"] = ParagraphStyle(
        "callout_body", fontName=body_font, fontSize=9.3, leading=13.8, textColor=__ink_2,
    )
    styles["kpi_value"] = ParagraphStyle(
        "kpi_value", fontName=bold_font, fontSize=17, leading=20, textColor=__accent,
        alignment=TA_CENTER,
    )
    styles["kpi_label"] = ParagraphStyle(
        "kpi_label", fontName=med_font, fontSize=8.2, leading=11, textColor=__ink,
        alignment=TA_CENTER,
    )
    styles["kpi_note"] = ParagraphStyle(
        "kpi_note", fontName=body_font, fontSize=7.4, leading=10, textColor=__ink_3,
        alignment=TA_CENTER,
    )
    styles["meta_key"] = ParagraphStyle(
        "meta_key", fontName=med_font, fontSize=8, leading=11, textColor=__ink_3,
    )
    styles["meta_value"] = ParagraphStyle(
        "meta_value", fontName=body_font, fontSize=9.2, leading=12.6, textColor=__ink,
    )
    styles["mono"] = ParagraphStyle(
        "mono", fontName="Courier", fontSize=8.2, leading=12.4, textColor=__ink,
        leftIndent=12, spaceAfter=4,
    )
    styles["sign_name"] = ParagraphStyle(
        "sign_name", fontName=fonts["script"], fontSize=21, leading=24, textColor=__ink,
        spaceAfter=0,
    )

    return styles


def state_colour(value):
    """Map a verdict token to its semantic colour.

    @description Used so PASS, NOT and BLOCKER read at a glance.
    @param value cell text
    @returns reportlab colour or None
    """

    token = fold_ascii(value).strip().upper()
    for key, colour in __state_colours:
        if token.startswith(key):
            return colour

    return None


def heading_rule(width=None):
    """Build the thin rule drawn under a section heading.

    @description Keeps section transitions visually consistent.
    @param width optional explicit width
    @returns a Table acting as a horizontal rule
    """

    rule = Table([[""]], colWidths=[width or __content_width], rowHeights=[0.5])
    rule.setStyle(TableStyle([
        ("BACKGROUND",    (0, 0), (-1, -1), __rule),
        ("TOPPADDING",    (0, 0), (-1, -1), 0),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
        ("LEFTPADDING",   (0, 0), (-1, -1), 0),
        ("RIGHTPADDING",  (0, 0), (-1, -1), 0),
    ]))

    return rule


def make_table(header, rows, widths, styles, aligns=None, caption=None, colour_cols=None):
    """Build a data table with explicit geometry and generous padding.

    @description Column widths are fractions of the content width, never autofit.
    @param header list of header labels
    @param rows list of row value lists
    @param widths list of fractions summing to one
    @param styles style map from build_styles
    @param aligns optional per column alignment list of l or c
    @param caption optional caption rendered above the table
    @param colour_cols optional set of column indexes carrying verdict tokens
    @returns list of flowables
    """

    aligns      = aligns or ["l"] * len(header)
    colour_cols = colour_cols or set()
    col_widths  = [round(fraction * __content_width, 2) for fraction in widths]

    head_cells = []
    for index, label in enumerate(header):
        style = styles["cell_head_center"] if aligns[index] == "c" else styles["cell_head"]
        head_cells.append(Paragraph(markup(label), style))

    body_rows = []
    for row in rows:
        cells = []
        for index, value in enumerate(row):
            base  = styles["cell_center"] if aligns[index] == "c" else styles["cell"]
            style = base
            if index in colour_cols:
                colour = state_colour(value)
                if colour is not None:
                    style = ParagraphStyle(
                        "cell_state_" + colour.hexval(), parent=base,
                        textColor=colour, fontName=styles["cell_head"].fontName,
                    )
            cells.append(Paragraph(markup(value), style))
        body_rows.append(cells)

    table = Table([head_cells] + body_rows, colWidths=col_widths, repeatRows=1, hAlign="LEFT")
    commands = [
        ("VALIGN",        (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING",    (0, 0), (-1, 0), 7),
        ("BOTTOMPADDING", (0, 0), (-1, 0), 7),
        ("TOPPADDING",    (0, 1), (-1, -1), 6.5),
        ("BOTTOMPADDING", (0, 1), (-1, -1), 6.5),
        ("LEFTPADDING",   (0, 0), (0, -1), 0),
        ("LEFTPADDING",   (1, 0), (-1, -1), 8),
        ("RIGHTPADDING",  (0, 0), (-1, -1), 8),
        # - hairline horizontal rules only. no outer box, no filled header band. - \\
        ("LINEABOVE",     (0, 0), (-1, 0), 0.7, __ink),
        ("LINEBELOW",     (0, 0), (-1, 0), 0.7, __ink),
        ("LINEBELOW",     (0, 1), (-1, -2), 0.35, __rule),
        ("LINEBELOW",     (0, -1), (-1, -1), 0.7, __ink),
    ]
    table.setStyle(TableStyle(commands))

    flow = []
    if caption:
        flow.append(Paragraph(markup(caption), styles["table_caption"]))
    flow.append(table)
    flow.append(Spacer(1, 12))

    # - only short tables move whole; longer ones split to avoid page gaps - \\
    if len(body_rows) <= 4:
        return [KeepTogether(flow[:-1]), flow[-1]]

    return flow


def make_callout(title, text, styles, tone="info"):
    """Build a bordered note box with an accent bar.

    @description Used for decisions, warnings and honest caveats.
    @param title short label
    @param text body copy
    @param styles style map
    @param tone one of info, good, warn, bad
    @returns a Table flowable
    """

    accent, fill = __tone_map.get(tone, __tone_map["info"])
    inner = []
    if title:
        inner.append(Paragraph(markup(title), ParagraphStyle(
            "callout_title_tone", parent=styles["callout_title"], textColor=accent,
        )))
    inner.append(Paragraph(markup(text), styles["callout_body"]))

    # - a plain hairline frame. no accent bar, no tinted fill: tone only picks the wording. - \\
    box = Table([[inner]], colWidths=[__content_width], hAlign="LEFT")
    box.setStyle(TableStyle([
        ("BACKGROUND",    (0, 0), (-1, -1), fill),
        ("VALIGN",        (0, 0), (-1, -1), "TOP"),
        ("BOX",           (0, 0), (-1, -1), 0.5, __rule),
        ("LEFTPADDING",   (0, 0), (-1, -1), 12),
        ("RIGHTPADDING",  (0, 0), (-1, -1), 12),
        ("TOPPADDING",    (0, 0), (-1, -1), 10),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 10),
    ]))

    return box


def make_kpi_row(items, styles):
    """Build the headline metric strip.

    @description Equal cards, value over label over qualifier.
    @param items list of value, label, note triples
    @param styles style map
    @returns a Table flowable
    """

    cells = []
    for value, label, note in items:
        cells.append([
            Paragraph(markup(value), styles["kpi_value"]),
            Paragraph(markup(label), styles["kpi_label"]),
            Paragraph(markup(note),  styles["kpi_note"]),
        ])

    width = __content_width / len(items)
    card  = Table([cells], colWidths=[width] * len(items), hAlign="LEFT")
    card.setStyle(TableStyle([
        ("BACKGROUND",    (0, 0), (-1, -1), __accent_soft),
        ("BOX",           (0, 0), (-1, -1), 0.6, __rule),
        ("INNERGRID",     (0, 0), (-1, -1), 0.6, colors.white),
        ("VALIGN",        (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING",    (0, 0), (-1, -1), 11),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 11),
        ("LEFTPADDING",   (0, 0), (-1, -1), 8),
        ("RIGHTPADDING",  (0, 0), (-1, -1), 8),
    ]))

    return card


def make_meta_block(rows, styles):
    """Build the cover metadata grid.

    @description Two columns of label over value pairs.
    @param rows list of key, value pairs
    @param styles style map
    @returns a Table flowable
    """

    pairs = []
    for key, value in rows:
        pairs.append([
            Paragraph(markup(key.lower()), styles["meta_key"]),
            Paragraph(markup(value), styles["meta_value"]),
        ])

    blank = [Paragraph("", styles["meta_key"]), Paragraph("", styles["meta_value"])]
    grid  = []
    for index in range(0, len(pairs), 2):
        left  = pairs[index]
        right = pairs[index + 1] if index + 1 < len(pairs) else blank
        grid.append([left[0], right[0]])
        grid.append([left[1], right[1]])

    half     = __content_width / 2
    table    = Table(grid, colWidths=[half, half], hAlign="LEFT")
    commands = [
        ("VALIGN",        (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING",   (0, 0), (-1, -1), 0),
        ("RIGHTPADDING",  (0, 0), (-1, -1), 16),
        ("TOPPADDING",    (0, 0), (-1, -1), 0),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 1),
    ]
    for index in range(0, len(grid), 2):
        commands.append(("TOPPADDING", (0, index), (-1, index), 9))
        commands.append(("BOTTOMPADDING", (0, index + 1), (-1, index + 1), 3))
    table.setStyle(TableStyle(commands))

    return table


def make_figure(path, caption, styles, max_height_mm=168.0, width_ratio=0.88):
    """Place an evidence screenshot with its caption.

    @description Scales to fit the text column and the page, preserving aspect.
    @param path absolute image path
    @param caption caption text including its figure number
    @param styles style map
    @param max_height_mm height ceiling so a tall portrait plate stays on one page
    @param width_ratio share of the content width the plate may occupy
    @returns list of flowables kept together
    """

    reader       = ImageReader(path)
    src_w, src_h = reader.getSize()
    max_height   = max_height_mm * mm
    width        = __content_width * width_ratio
    height       = width * src_h / src_w

    if height > max_height:
        height = max_height
        width  = height * src_w / src_h

    image        = Image(path, width=width, height=height)
    image.hAlign = "CENTER"

    frame = Table([[image]], colWidths=[width + 8], hAlign="CENTER")
    frame.setStyle(TableStyle([
        ("BOX",           (0, 0), (-1, -1), 0.6, __rule),
        ("BACKGROUND",    (0, 0), (-1, -1), colors.white),
        ("ALIGN",         (0, 0), (-1, -1), "CENTER"),
        ("TOPPADDING",    (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("LEFTPADDING",   (0, 0), (-1, -1), 4),
        ("RIGHTPADDING",  (0, 0), (-1, -1), 4),
    ]))

    return [KeepTogether([frame, Paragraph(markup(caption), styles["caption"])])]


# - geometry exported to the document template - \\
page_size      = __page_size
margin_x       = __margin_x
margin_top     = __margin_top
margin_bottom  = __margin_bottom
content_width  = __content_width
content_height = __content_height
accent         = __accent
ink            = __ink
ink_3          = __ink_3
rule_colour    = __rule

# - page furniture copy, kept here so the renderer holds no strings - \\
footer_left    = "lua aegis / invite rewards and storefront release readiness"
header_right   = "28 july 2026 / revision 5"
