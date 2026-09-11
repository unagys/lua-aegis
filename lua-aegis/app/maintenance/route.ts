import {
  __maintenance_retry_after_s,
  maintenance_enabled,
} from '@/lib/maintenance_mode'

const __signal_width  = 58
const __signal_height = 20
const __footer_width  = 70
const __footer_height = 48
const __glyphs        = ['·', ':', '+', '*', '#', '%', '@']

function __hash(x: number, y: number, phase: number): number {

  let value = Math.imul(x + 17, 374761393) ^ Math.imul(y + 29, 668265263) ^ Math.imul(phase + 7, 1442695041)
  value     = Math.imul(value ^ (value >>> 13), 1274126177)
  return (value ^ (value >>> 16)) >>> 0

}

function __digit_cell(digit: '5' | '0' | '3', x: number, y: number): boolean {

  const top          = y <= 2 && x >= 2 && x <= 13
  const middle       = y >= 8 && y <= 10 && x >= 2 && x <= 13
  const bottom       = y >= 16 && y <= 18 && x >= 2 && x <= 13
  const left_upper   = x <= 3 && y >= 2 && y <= 9
  const left_lower   = x <= 3 && y >= 9 && y <= 16
  const right_upper  = x >= 12 && y >= 2 && y <= 9
  const right_lower  = x >= 12 && y >= 9 && y <= 16

  if (digit === '5') return top || left_upper || middle || right_lower || bottom
  if (digit === '0') return top || left_upper || left_lower || right_upper || right_lower || bottom
  return top || middle || bottom || right_upper || right_lower

}

function __signal_cell(x: number, y: number): boolean {

  const __digit_index = Math.floor((x - 1) / 19)
  if (__digit_index < 0 || __digit_index > 2) return false
  const __local_x = (x - 1) - (__digit_index * 19)
  const __digit   = (['5', '0', '3'] as const)[__digit_index]
  return __digit_cell(__digit, __local_x, y)

}

function __near_signal(x: number, y: number): boolean {

  for (let __dy = -1; __dy <= 1; __dy++) {
    for (let __dx = -1; __dx <= 1; __dx++) {
      if (__signal_cell(x + __dx, y + __dy)) return true
    }
  }
  return false

}

function __make_signal(): string {

  const __lines: string[] = []
  for (let y = 0; y < __signal_height; y++) {
    let __line = ''
    for (let x = 0; x < __signal_width; x++) {
      const __inside = __signal_cell(x, y)
      const __near   = !__inside && __near_signal(x, y)
      const __noise  = __hash(x, y, 0)
      if (__inside) {
        __line += __glyphs[2 + (__noise % 5)]
      } else if (__near && __noise % 4 === 0) {
        __line += __glyphs[__noise % 3]
      } else if (__noise % 193 === 0) {
        __line += '·'
      } else {
        __line += ' '
      }
    }
    __lines.push(__line)
  }
  return __lines.join('\n')

}

function __footer_cell(x: number, y: number): number {

  const __nx               = (x - (__footer_width / 2)) / (__footer_width / 2)
  const __ny               = (y - (__footer_height / 2)) / (__footer_height / 2)
  const __shield_width     = .54 - Math.max(0, __ny + .35) * .13
  const __shield           = Math.abs(__nx) < __shield_width && __ny > -.76 && __ny < .73
  const __shield_edge      = __shield && (
    Math.abs(Math.abs(__nx) - __shield_width) < .055
    || Math.abs(__ny + .76) < .07
    || Math.abs(__ny - .73) < .07
  )
  const __spark_vertical   = Math.abs(__nx) < .055 && Math.abs(__ny) < .34
  const __spark_horizontal = Math.abs(__ny) < .075 && Math.abs(__nx) < .24
  const __spark_diagonal   = Math.abs(Math.abs(__nx) - Math.abs(__ny) * .72) < .045
    && Math.abs(__nx) < .2
    && Math.abs(__ny) < .28
  const __spark = __spark_vertical || __spark_horizontal || __spark_diagonal

  if (__spark) return 3
  if (__shield_edge) return 2
  if (__shield) return 1
  return 0

}

function __make_footer_art(): string {

  const __lines: string[] = []
  for (let y = 0; y < __footer_height; y++) {
    let __line = ''
    for (let x = 0; x < __footer_width; x++) {
      const __weight = __footer_cell(x, y)
      const __noise  = __hash(x, y, 41)
      if (__weight === 3) {
        __line += __glyphs[5 + (__noise % 2)]
      } else if (__weight === 2) {
        __line += __glyphs[3 + (__noise % 4)]
      } else if (__weight === 1 && __noise % 3 !== 0) {
        __line += __glyphs[1 + (__noise % 4)]
      } else if (__weight === 0 && __noise % 241 === 0) {
        __line += '·'
      } else {
        __line += ' '
      }
    }
    __lines.push(__line)
  }
  return __lines.join('\n')

}

const __signal     = __make_signal()
const __footer_art = __make_footer_art()

const __styles = `
*{box-sizing:border-box}html,body{margin:0;min-height:100%;background:#fdfdfd;color:#111}body{font-family:Arial,sans-serif;font-size:14px;line-height:1.6}.page{width:100%;min-height:100svh;overflow-x:clip}.shell{position:relative;width:min(1300px,calc(100vw - 24px));min-height:100svh;margin:0 auto;background:#fafafa;border-inline:1px solid #dedede}.header{position:relative;z-index:10;height:70px;border-bottom:1px solid #dedede}.desktop_nav{display:flex;height:100%;align-items:center;justify-content:center;gap:42px;font-size:14px;letter-spacing:-.01em}.desktop_nav a,.footer_links a,.mobile_menu_content a{color:inherit;text-decoration:none}.brand_mark{display:grid;flex:0 0 auto;width:22px;height:22px;grid-template-columns:repeat(2,1fr);gap:2px}.brand_mark span{display:block;border-radius:3px;background:#111}.mobile_nav{display:none}.hero{display:flex;min-height:max(650px,calc(100svh - 70px));padding:83px 32px 70px;align-items:center;flex-direction:column;justify-content:flex-start;text-align:center}.signal_frame{position:relative;width:501px;height:294px}.signal_art,.footer_art{position:absolute;top:50%;left:50%;margin:0;color:#b0b0b0;font-family:monospace;font-weight:400;white-space:pre;user-select:none;pointer-events:none;transform:translate(-50%,-50%);text-rendering:geometricPrecision}.signal_art{font-size:10px;line-height:10px;filter:blur(.14px) drop-shadow(0 0 11px rgba(0,0,0,.035));transform:translate(-50%,-50%) scale(1.44)}.screen_reader_only{position:absolute;width:1px;height:1px;padding:0;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}.hero_title{margin:0;font-family:Georgia,serif;font-size:54px;font-weight:400;line-height:1.2;letter-spacing:-.035em}.hero_body{width:min(320px,100%);margin:6px 0 0;color:#545454;line-height:1.6}.status_pill{display:inline-flex;min-width:108px;min-height:32px;margin-top:20px;padding:5px 12px;align-items:center;justify-content:center;color:#fff;border-radius:999px;background:#111;line-height:22px}.footer{display:grid;min-height:764px;padding:56px 42px 34px;grid-template-columns:minmax(210px,1fr) minmax(390px,2fr) minmax(230px,1fr);gap:28px;border-top:1px solid #dedede}.footer_identity{display:flex;align-items:flex-start;flex-direction:column}.wordmark{display:flex;align-items:center;gap:10px;font-size:17px;font-weight:500;letter-spacing:-.03em}.wordmark .brand_mark{width:18px;height:18px;gap:1.5px}.footer_identity>p:not(.copyright){width:min(230px,100%);margin:26px 0 0;color:#666}.copyright{margin-top:auto;color:#858585;font-size:12px;line-height:1.4}.footer_visual{position:relative;min-height:590px;overflow:hidden}.footer_art{color:#b5b5b5;font-size:7px;line-height:7px;filter:blur(.12px) drop-shadow(0 0 12px rgba(0,0,0,.04));transform:translate(-50%,-50%) scale(1.22)}.footer_links{display:grid;grid-template-columns:repeat(2,minmax(96px,1fr));gap:28px}.footer_links>div,.mobile_menu_content>div{display:flex;align-items:flex-start;flex-direction:column}.footer_links p,.mobile_menu_content p{margin:0 0 18px;color:#8a8a8a;font-size:12px;text-transform:uppercase;letter-spacing:.06em}.footer_links a{margin-bottom:10px;color:#222;line-height:1.45}.mobile_summary{display:flex;height:70px;padding:0 19px 0 27px;align-items:center;justify-content:space-between;cursor:pointer;list-style:none}.mobile_summary::-webkit-details-marker{display:none}.menu_button_face{display:grid;width:28px;height:28px;place-items:center;border-radius:10px;background:rgba(17,17,17,.05)}.menu_glyph{position:relative;display:block;width:12px;height:8px}.menu_glyph span{position:absolute;left:0;width:12px;height:1px;border-radius:999px;background:#111;transition:transform 220ms cubic-bezier(.22,1,.36,1),top 220ms cubic-bezier(.22,1,.36,1)}.menu_glyph span:first-child{top:1px}.menu_glyph span:last-child{top:6px}.mobile_nav[open] .menu_glyph span:first-child{top:4px;transform:rotate(45deg)}.mobile_nav[open] .menu_glyph span:last-child{top:4px;transform:rotate(-45deg)}.mobile_menu_content{padding:54px 27px 48px}.mobile_menu_content>div{padding-bottom:34px}.mobile_menu_content>div+div{padding-top:34px;border-top:1px dotted #bdbdbd}.mobile_menu_content p{margin-bottom:14px;font-size:13px}.mobile_menu_content a{color:#111;font-size:34px;line-height:1.22;letter-spacing:-.035em}
@media(max-width:767px){.desktop_nav{display:none}.mobile_nav{display:block}.mobile_nav[open]{position:fixed;z-index:30;top:0;right:max(12px,calc((100vw - 1300px)/2));bottom:0;left:max(12px,calc((100vw - 1300px)/2));height:100svh;overflow-y:auto;background:#fafafa;border-inline:1px solid #dedede}.hero{min-height:calc(100svh - 70px);padding:min(27.72svh,234px) 27px 72px}.signal_frame{width:min(310px,100%);height:182px}.signal_art{font-size:6px;line-height:6px;transform:translate(-50%,-50%) scale(1.44)}.hero_title{width:100%;font-size:44px}.hero_body{width:100%}.footer{display:flex;min-height:1280px;padding:51px 27px 28px;flex-direction:column;gap:0}.footer_identity>p:not(.copyright){margin-top:22px}.copyright{order:4;margin:34px 0 0}.footer_links{order:2;margin-top:62px;grid-template-columns:1fr;gap:44px}.footer_visual{order:3;width:100%;min-height:490px;margin-top:50px}.footer_art{font-size:6px;line-height:6px;transform:translate(-50%,-50%) scale(1.18)}}
@media(prefers-reduced-motion:reduce){.menu_glyph span{transition:none}}
`

const __document = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>Lua Aegis - Under Maintenance</title>
<style>${__styles}</style>
</head>
<body>
<div class="page"><div class="shell">
<header class="header">
<nav class="desktop_nav" aria-label="Primary">
<a href="/">[Product]</a><a href="/pricing">[Pricing]</a>
<span class="brand_mark" aria-hidden="true"><span></span><span></span><span></span><span></span></span>
<a href="/docs">[Docs]</a><a href="/system/health">[Status]</a>
</nav>
<details class="mobile_nav">
<summary class="mobile_summary" aria-label="Toggle navigation">
<span class="brand_mark" aria-hidden="true"><span></span><span></span><span></span><span></span></span>
<span class="menu_button_face" aria-hidden="true"><span class="menu_glyph"><span></span><span></span></span></span>
</summary>
<div class="mobile_menu_content">
<div><p>Pages</p><a href="/">Home</a><a href="/">Product</a><a href="/pricing">Pricing</a><a href="/docs">Docs</a><a href="/system/health">Status</a></div>
<div><p>Support</p><a href="/contact">Contact</a><a href="/privacy-policy">Privacy</a><a href="/terms">Terms</a><a href="/terms#acceptable-use">Acceptable Use</a></div>
</div>
</details>
</header>
<main class="hero" aria-labelledby="maintenance-title">
<div class="signal_frame"><pre class="signal_art" aria-hidden="true">${__signal}</pre><span class="screen_reader_only">Service unavailable: 503</span></div>
<h1 id="maintenance-title" class="hero_title">Under Maintenance</h1>
<p class="hero_body">Lua Aegis is temporarily unavailable while we work on the system.</p>
<span class="status_pill">Check back</span>
</main>
<footer class="footer">
<div class="footer_identity">
<div class="wordmark"><span class="brand_mark" aria-hidden="true"><span></span><span></span><span></span><span></span></span><span>Lua Aegis</span></div>
<p>Script protection and access management for Roblox developers.</p>
<p class="copyright">© 2026 Lua Aegis. All rights reserved.</p>
</div>
<div class="footer_visual"><pre class="footer_art" aria-hidden="true">${__footer_art}</pre></div>
<div class="footer_links">
<div><p>Pages</p><a href="/">Home</a><a href="/">Product</a><a href="/pricing">Pricing</a><a href="/docs">Docs</a></div>
<div><p>Support</p><a href="/contact">Contact</a><a href="/privacy-policy">Privacy</a><a href="/terms">Terms</a><a href="/terms#acceptable-use">Acceptable Use</a></div>
</div>
</footer>
</div></div>
</body>
</html>`

/**
 * @description serve the browser maintenance document with a real unavailable status.
 * @returns {Response}
 */
export function GET(): Response {

  if (!maintenance_enabled()) {
    return new Response('Not Found', {
      status : 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    })
  }

  return new Response(__document, {
    status : 503,
    headers: {
      'Cache-Control'                 : 'no-store, max-age=0',
      'CDN-Cache-Control'             : 'no-store',
      'Cloudflare-CDN-Cache-Control'  : 'no-store',
      'Content-Type'                  : 'text/html; charset=utf-8',
      'Retry-After'                   : String(__maintenance_retry_after_s),
      'X-Robots-Tag'                  : 'noindex, nofollow',
    },
  })

}
