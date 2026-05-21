// - tiny User-Agent normalizer. matches the browser ids in __browser_options at      - \\
// - app/(dashboard)/rewards/page.tsx. order matters: Brave/Vivaldi/Arc/Edge/Opera     - \\
// - identify themselves AND include "Chrome" in their UA, so they MUST be tested      - \\
// - before plain Chrome.                                                              - \\

export function normalize_browser(ua: string | null | undefined): string | null {

  if (!ua) return null
  const s = ua

  if (/Edg\//.test(s))                 return 'Edge'
  if (/OPR\/|Opera/.test(s))           return 'Opera'
  if (/Brave\//.test(s))               return 'Brave'
  if (/Vivaldi\//.test(s))             return 'Vivaldi'
  if (/Arc\//.test(s))                 return 'Arc'
  if (/Firefox\//.test(s))             return 'Firefox'
  if (/Chrome\//.test(s))              return 'Chrome'
  if (/Safari\//.test(s) && !/Chrome\//.test(s)) return 'Safari'
  return null

}

export function detect_device_type(ua: string | null | undefined): 'mobile' | 'tablet' | 'desktop' {

  if (!ua) return 'desktop'
  if (/iPad|Tablet/.test(ua))          return 'tablet'
  if (/Mobi|Android|iPhone/.test(ua))  return 'mobile'
  return 'desktop'

}
