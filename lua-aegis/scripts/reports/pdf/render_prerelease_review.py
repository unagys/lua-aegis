"""Render the marketplace plan gate pre-release review without editing the builder.

Strategy: register the new content module under the name report_content in
sys.modules before importing build_release_report_pdf, so the builder's
`import report_content as content` binds to our module. Then drive its main()
with the requested output path.
"""

import os
import sys
import importlib

__here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, __here)

# - the running header and footer are module-level strings in report_theme, and the canvas reads - \\
# - them at draw time. overriding the attributes keeps this report's furniture current without    - \\
# - editing the shared theme, which the previous report still depends on.                          - \\
__footer_left  = "lua aegis / pre-release review, marketplace plan gate"
__header_right = "29 july 2026 / pre-release review"


def main():
    """Swap the content module and build the pdf to the requested path.

    @description Pre-registers the new content under report_content, then calls the builder.
    @returns None
    """

    out_path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(
        os.path.dirname(os.path.dirname(__here)),
        "lua_aegis_prerelease_review_marketplace_gate.pdf",
    )

    new_content = importlib.import_module("report_content_prerelease_review")
    sys.modules["report_content"] = new_content

    builder = importlib.import_module("build_release_report_pdf")

    theme              = importlib.import_module("report_theme")
    theme.footer_left  = __footer_left
    theme.header_right = __header_right

    sys.argv = [sys.argv[0], out_path]
    builder.main()


if __name__ == "__main__":
    main()
