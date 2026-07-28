"""Render the release readiness report to PDF with reportlab.

Usage: python3 build_release_report_pdf.py [output_path]

Content lives in report_content.py and the style system lives in report_theme.py,
so copy edits never require touching this renderer.
"""

import os
import sys

from reportlab.pdfgen   import canvas as pdfcanvas
from reportlab.platypus import BaseDocTemplate, CondPageBreak, Frame, KeepTogether
from reportlab.platypus import PageBreak, PageTemplate, Paragraph, Spacer, Table, TableStyle

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import report_content as content
import report_theme   as theme

__reports_dir  = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
__fonts_dir    = os.path.join(__reports_dir, "fonts")
__default_out  = os.path.join(
    os.path.dirname(os.path.dirname(__reports_dir)),
    "output", "pdf", "lua_aegis_release_readiness_invite_rewards_storefront.pdf",
)
class numbered_canvas(pdfcanvas.Canvas):
    """Canvas that defers page furniture until the total page count is known.

    @description Buffers pages so the footer can print page N of M.
    """

    def __init__(self, *args, **kwargs):

        pdfcanvas.Canvas.__init__(self, *args, **kwargs)
        self.__pages = []

    def showPage(self):
        """Buffer the current page instead of emitting it.

        @description Stores page state for the second pass.
        @returns None
        """

        self.__pages.append(dict(self.__dict__))
        self._startPage()

    def save(self):
        """Emit every buffered page with its final page number.

        @description Runs the deferred draw pass, then writes the file.
        @returns None
        """

        total = len(self.__pages)
        for state in self.__pages:
            self.__dict__.update(state)
            self.__draw_furniture(total)
            pdfcanvas.Canvas.showPage(self)
        pdfcanvas.Canvas.save(self)

    def __draw_furniture(self, total):
        """Draw the running header and footer for one page.

        @description Page one carries the cover, so it gets no running header.
        @param total final page count
        @returns None
        """

        page  = self._pageNumber
        width = theme.page_size[0]
        left  = theme.margin_x
        right = width - theme.margin_x
        fonts = getattr(self, "_font_roles", {"body": "Helvetica", "medium": "Helvetica"})

        if page > 1:
            top = theme.page_size[1] - theme.margin_top + 26
            self.setFont(fonts["medium"], 7.6)
            self.setFillColor(theme.ink_3)
            self.drawString(left, top, theme.fold_ascii(getattr(self, "_section_label", "")))
            self.drawRightString(right, top, theme.fold_ascii(theme.header_right))
            self.setStrokeColor(theme.rule_colour)
            self.setLineWidth(0.5)
            self.line(left, top - 6, right, top - 6)

        bottom = theme.margin_bottom - 30
        self.setStrokeColor(theme.rule_colour)
        self.setLineWidth(0.5)
        self.line(left, bottom + 16, right, bottom + 16)
        self.setFont(fonts["body"], 7.6)
        self.setFillColor(theme.ink_3)
        self.drawString(left, bottom + 4, theme.fold_ascii(theme.footer_left))
        self.drawRightString(right, bottom + 4, "Page %d of %d" % (page, total))


class report_doc(BaseDocTemplate):
    """Document template that tracks the active section for the running header.

    @description Records the latest level one heading seen on each page.
    """

    def __init__(self, path, fonts, **kwargs):

        BaseDocTemplate.__init__(self, path, **kwargs)
        self.fonts         = fonts
        self.section_label = "Release readiness assessment"

        frame = Frame(
            theme.margin_x, theme.margin_bottom,
            theme.content_width, theme.content_height,
            leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0, id="body",
        )
        self.addPageTemplates([PageTemplate(id="main", frames=[frame], onPage=self.stamp_page)])

    def stamp_page(self, canvas_obj, doc):
        """Hand the canvas the state it needs for deferred furniture.

        @description The canvas draws headers only after the page count is known.
        @param canvas_obj active canvas
        @param doc document instance
        @returns None
        """

        canvas_obj._section_label = self.section_label
        canvas_obj._font_roles    = self.fonts

    def afterFlowable(self, flowable):
        """Update the running section label and the outline tree.

        @description Level one headings drive both the header and the bookmarks.
        @param flowable the flowable just drawn
        @returns None
        """

        if not isinstance(flowable, Paragraph):
            return

        name = flowable.style.name
        if name == "h1":
            label              = theme.fold_ascii(flowable.getPlainText())
            self.section_label = label
            self.canv._section_label = label
            key                = "sec_%d" % self.page
            self.canv.bookmarkPage(key)
            self.canv.addOutlineEntry(label, key, level=0, closed=False)
        elif name == "h2":
            label = theme.fold_ascii(flowable.getPlainText())
            key   = "sub_%d_%d" % (self.page, id(flowable) % 100000)
            self.canv.bookmarkPage(key)
            self.canv.addOutlineEntry(label, key, level=1, closed=True)


def build_cover(cover, styles):
    """Build the first-page title block.

    @description Eyebrow, title, subtitle, verdict callout, metadata, headline metrics.
    @param cover cover dict from the content module
    @param styles style map
    @returns list of flowables
    """

    flow = []
    flow.append(Spacer(1, 24))
    flow.append(Paragraph(theme.markup(cover["eyebrow"]), styles["eyebrow"]))
    flow.append(Paragraph(theme.markup(cover["title"]), styles["title"]))
    flow.append(theme.heading_rule(width=theme.content_width * 0.22))
    flow.append(Spacer(1, 12))
    flow.append(Paragraph(theme.markup(cover["subtitle"]), styles["subtitle"]))
    flow.append(theme.make_callout(
        cover["verdict"]["title"], cover["verdict"]["text"], styles, cover["verdict"]["tone"],
    ))
    flow.append(Spacer(1, 20))
    flow.append(theme.make_kpi_row(cover["kpis"], styles))
    flow.append(Spacer(1, 22))
    flow.append(theme.make_meta_block(cover["meta"], styles))

    return flow


def build_signature(rows, styles):
    """Build the closing signature block.

    @description Labelled rules for preparer, reviewer and date.
    @param rows list of label and value pairs
    @param styles style map
    @returns list of flowables
    """

    heads  = []
    values = []
    for label, value in rows:
        heads.append(Paragraph(theme.markup(label.upper()), styles["meta_key"]))
        values.append(Paragraph(theme.markup(value) if value else " ", styles["meta_value"]))

    width = theme.content_width / len(rows)
    table = Table([heads, values], colWidths=[width] * len(rows), hAlign="LEFT")
    table.setStyle(TableStyle([
        ("VALIGN",        (0, 0), (-1, -1), "BOTTOM"),
        ("LEFTPADDING",   (0, 0), (-1, -1), 0),
        ("RIGHTPADDING",  (0, 0), (-1, -1), 18),
        ("TOPPADDING",    (0, 0), (-1, 0), 0),
        ("BOTTOMPADDING", (0, 0), (-1, 0), 4),
        ("TOPPADDING",    (0, 1), (-1, 1), 14),
        ("BOTTOMPADDING", (0, 1), (-1, 1), 6),
        ("LINEBELOW",     (0, 1), (-1, 1), 0.7, theme.rule_colour),
    ]))

    # - the block must never split its labels from its rules - \\
    return [KeepTogether([Spacer(1, 12), table])]


def build_story(styles):
    """Translate the authored content blocks into reportlab flowables.

    @description One branch per block type; an unknown type raises rather than vanishing.
    @param styles style map
    @returns list of flowables
    """

    story = build_cover(content.cover, styles)
    story.append(PageBreak())
    pending_heading = None

    for index, block in enumerate(content.blocks):
        kind = block["type"]
        nxt  = content.blocks[index + 1]["type"] if index + 1 < len(content.blocks) else None

        if kind == "h1":
            story.append(CondPageBreak(200))
            label = "%s. %s" % (block["num"], block["text"]) if block.get("num") else block["text"]
            story.append(Paragraph(theme.markup(label), styles["h1"]))
            story.append(theme.heading_rule())
            story.append(Spacer(1, 10))

        elif kind == "h2":
            heading = Paragraph(theme.markup(block["text"]), styles["h2"])
            if nxt == "table":
                pending_heading = heading
            else:
                story.append(CondPageBreak(96 if nxt == "figure" else 74))
                story.append(heading)

        elif kind == "h3":
            heading = Paragraph(theme.markup(block["text"]), styles["h3"])
            if nxt == "table":
                pending_heading = heading
            else:
                story.append(CondPageBreak(92 if nxt == "figure" else 68))
                story.append(heading)

        elif kind == "p":
            story.append(Paragraph(theme.markup(block["text"]), styles["body"]))

        elif kind == "lead":
            story.append(Paragraph(theme.markup(block["text"]), styles["lead"]))

        elif kind == "bullets":
            for item in block["items"]:
                story.append(Paragraph(theme.markup(item), styles["bullet"], bulletText="-"))
            story.append(Spacer(1, 6))

        elif kind == "steps":
            for index, item in enumerate(block["items"], start=1):
                story.append(Paragraph(
                    theme.markup(item), styles["step"], bulletText="%d." % index,
                ))
            story.append(Spacer(1, 8))

        elif kind == "table":
            flow = theme.make_table(
                block["header"], block["rows"], block["widths"], styles,
                aligns=block.get("aligns"), caption=block.get("caption"),
                colour_cols=set(block.get("colour_cols", [])),
            )
            # - a heading must travel with the table it introduces - \\
            if pending_heading is not None:
                if isinstance(flow[0], KeepTogether):
                    flow[0] = KeepTogether([pending_heading] + list(flow[0]._content))
                else:
                    story.append(CondPageBreak(165))
                    flow.insert(0, pending_heading)
                pending_heading = None
            else:
                story.append(CondPageBreak(88))
            story.extend(flow)

        elif kind == "callout":
            story.append(theme.make_callout(
                block.get("title"), block["text"], styles, block.get("tone", "info"),
            ))
            story.append(Spacer(1, 14))

        elif kind == "kpis":
            story.append(theme.make_kpi_row(block["items"], styles))

        elif kind == "figure":
            story.extend(theme.make_figure(
                block["path"], block["caption"], styles,
                max_height_mm=block.get("max_h", 168.0),
                width_ratio=block.get("width_ratio", 0.88),
            ))

        elif kind == "mono":
            lines = [Paragraph(theme.markup(line), styles["mono"]) for line in block["lines"]]
            story.append(KeepTogether(lines))
            story.append(Spacer(1, 8))

        elif kind == "spacer":
            story.append(Spacer(1, block.get("h", 10)))

        elif kind == "pagebreak":
            story.append(PageBreak())

        elif kind == "signature":
            story.extend(build_signature(block["rows"], styles))

        else:
            raise ValueError("unknown content block type: %s" % kind)

    return story


def main():
    """Build the PDF and report where it landed.

    @description Registers fonts, resolves styles, renders the story.
    @returns None
    """

    out_path = sys.argv[1] if len(sys.argv) > 1 else __default_out
    os.makedirs(os.path.dirname(out_path), exist_ok=True)

    fonts  = theme.register_fonts(__fonts_dir)
    styles = theme.build_styles(fonts)
    story  = build_story(styles)

    doc = report_doc(
        out_path, fonts,
        pagesize=theme.page_size,
        leftMargin=theme.margin_x, rightMargin=theme.margin_x,
        topMargin=theme.margin_top, bottomMargin=theme.margin_bottom,
        title="Lua Aegis Invite Rewards and Storefront release readiness report",
        author="Codex automated release readiness assessment",
        subject="Go-live readiness for the Invite Rewards and Marketplace Storefront subsystems",
    )
    doc.build(story, canvasmaker=numbered_canvas)

    print("[ - PDF - ] wrote %s (%d bytes)" % (out_path, os.path.getsize(out_path)))


if __name__ == "__main__":
    main()
