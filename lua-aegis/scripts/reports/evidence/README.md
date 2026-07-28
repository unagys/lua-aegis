# Evidence pack — lua-aegis marketplace paid-gate pre-release review

Captured 2026-07-28 20:40:32 UTC, commit `b527b4fe` on `codex/invite-rewards-storefront`
(host Darwin 25.5.0 arm64, node v25.2.1). This pack backs the pre-release review of the marketplace
paid-gate work in the `lua-aegis/` package.

## Contents

| File | What it is |
|---|---|
| `00_context.txt` | Capture context: date, host, node version, git commit/branch. (Real transcript, copied in.) |
| `01_typecheck.txt` | `npx tsc --noEmit -p tsconfig.json` — exit code 0, zero diagnostics. (Real transcript.) |
| `02_loader_safe.txt` | `npm run loader-safe` — exit code 0, "all checks passed". (Real transcript.) |
| `03_code_evidence.md` | The 13 review claims, each with verdict, file path, line range, and a real source excerpt. |
| `04_change_inventory.md` | Table of every changed file (git numstat) + untracked new files, with +/− counts and a plain-english purpose. |
| `pdf_pages/page_01.png … page_08.png` | The 8-page pre-release review PDF rendered to PNG at 150 dpi (1275×1650 each). |

## Claim verdicts at a glance

All 13 claims in `03_code_evidence.md` are **confirmed**, including Claim 12 which confirms a real
**open gap**: plan expiry never rewrites the stored plan, so an expired-but-still-`pro` seller keeps
selling. Nothing landed on "not verified".

## Rendered PDF pages

All 8 PNGs exist and are non-trivial (smallest 27 KB, all 1275×1650):

| Page | Size |
|---|---|
| page_01.png | 128 KB |
| page_02.png | 156 KB |
| page_03.png | 200 KB |
| page_04.png | 232 KB |
| page_05.png | 204 KB |
| page_06.png | 176 KB |
| page_07.png | 200 KB |
| page_08.png | 28 KB |

## How to re-verify

All commands run from `lua-aegis/` (the package root that owns `tsconfig.json`). These are read-only
except where noted; none change git state.

```bash
# 1. Type-check (matches 01_typecheck.txt)
npx tsc --noEmit -p tsconfig.json ; echo "exit: $?"

# 2. Loader-safety guard (matches 02_loader_safe.txt)
npm run loader-safe ; echo "exit: $?"

# 3. Re-check any code claim, e.g. the 402 gate (03_code_evidence.md claim 1)
grep -n "require_marketplace_owner" controller/v3/store/_store_common.ts
sed -n '37,45p'  controller/v3/store/_store_common.ts

# 4. Re-check the per-plan marketplace flag (claim 9)
grep -n "marketplace" lib/plan_limits.ts

# 5. Re-check the dependency (claim 13)
grep -n "@internationalized/date" package.json
grep -m1 '"version"' node_modules/@internationalized/date/package.json

# 6. Re-derive the change inventory (04_change_inventory.md)
git -c core.pager=cat diff --numstat
git -c core.pager=cat status --porcelain | grep '^??'

# 7. Re-render the PDF (pymupdf; pdftoppm is not installed on this host)
python3 - <<'PY'
import fitz, os
doc = fitz.open("scripts/reports/lua_aegis_prerelease_review_marketplace_gate.pdf")
mat = fitz.Matrix(150/72, 150/72)
os.makedirs("scripts/reports/evidence/pdf_pages", exist_ok=True)
for i, page in enumerate(doc):
    page.get_pixmap(matrix=mat).save(f"scripts/reports/evidence/pdf_pages/page_{i+1:02d}.png")
print("pages:", doc.page_count)
PY
```

> Tooling note: `pdftoppm` (poppler) is not installed on the capture host, so pages were rendered with
> PyMuPDF (`fitz`, PyMuPDF 1.28.0). `pypdfium2` is present too but was not needed.
