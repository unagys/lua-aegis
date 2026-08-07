export interface invite_currency_option {
  code           : string
  name           : string
  label          : string
  fraction_digits: number
}

export const invite_default_cash_currency = 'IDR'

const __fallback_currency_codes = [
  'AED', 'AFN', 'ALL', 'AMD', 'ANG', 'AOA', 'ARS', 'AUD', 'AWG', 'AZN', 'BAM', 'BBD',
  'BDT', 'BGN', 'BHD', 'BIF', 'BMD', 'BND', 'BOB', 'BRL', 'BSD', 'BTN', 'BWP', 'BYN',
  'BZD', 'CAD', 'CDF', 'CHF', 'CLP', 'CNY', 'COP', 'CRC', 'CUC', 'CUP', 'CVE', 'CZK',
  'DJF', 'DKK', 'DOP', 'DZD', 'EGP', 'ERN', 'ETB', 'EUR', 'FJD', 'FKP', 'GBP', 'GEL',
  'GHS', 'GIP', 'GMD', 'GNF', 'GTQ', 'GYD', 'HKD', 'HNL', 'HRK', 'HTG', 'HUF', 'IDR',
  'ILS', 'INR', 'IQD', 'IRR', 'ISK', 'JMD', 'JOD', 'JPY', 'KES', 'KGS', 'KHR', 'KMF',
  'KPW', 'KRW', 'KWD', 'KYD', 'KZT', 'LAK', 'LBP', 'LKR', 'LRD', 'LSL', 'LYD', 'MAD',
  'MDL', 'MGA', 'MKD', 'MMK', 'MNT', 'MOP', 'MRU', 'MUR', 'MVR', 'MWK', 'MXN', 'MYR',
  'MZN', 'NAD', 'NGN', 'NIO', 'NOK', 'NPR', 'NZD', 'OMR', 'PAB', 'PEN', 'PGK', 'PHP',
  'PKR', 'PLN', 'PYG', 'QAR', 'RON', 'RSD', 'RUB', 'RWF', 'SAR', 'SBD', 'SCR', 'SDG',
  'SEK', 'SGD', 'SHP', 'SLE', 'SLL', 'SOS', 'SRD', 'SSP', 'STN', 'SVC', 'SYP', 'SZL',
  'THB', 'TJS', 'TMT', 'TND', 'TOP', 'TRY', 'TTD', 'TWD', 'TZS', 'UAH', 'UGX', 'USD',
  'UYU', 'UZS', 'VES', 'VND', 'VUV', 'WST', 'XAF', 'XCD', 'XCG', 'XDR', 'XOF', 'XPF',
  'XSU', 'YER', 'ZAR', 'ZMW', 'ZWG', 'ZWL',
] as const

const __currency_code_pattern = /^[A-Z]{3}$/
let __currency_codes_cache: string[] | null = null

function normalize_currency_code(currency_code: string): string {

  const code = currency_code.toUpperCase()
  if (!invite_currency_codes().includes(code)) {
    throw new RangeError(`Unsupported currency code: ${currency_code}`)
  }
  return code

}

/**
 * @description return every ISO currency advertised by the current runtime, with a checked-in fallback
 *   for runtimes without Intl.supportedValuesOf. IDR is always first.
 * @returns {string[]}
 */
export function invite_currency_codes(): string[] {

  if (__currency_codes_cache) return [...__currency_codes_cache]

  let codes: string[] = []
  try {
    const supported_values_of = (Intl as typeof Intl & {
      supportedValuesOf?: (key: 'currency') => string[]
    }).supportedValuesOf
    codes = supported_values_of?.('currency') ?? []
  } catch {
    codes = []
  }

  const source = codes.length > 0 ? codes : [...__fallback_currency_codes]
  const valid  = [...new Set(source.filter(code => __currency_code_pattern.test(code)))]
    .sort((left, right) => left.localeCompare(right))

  __currency_codes_cache = [invite_default_cash_currency, ...valid.filter(code => code !== invite_default_cash_currency)]
  return [...__currency_codes_cache]

}

/**
 * @description return the ISO fraction digits used by a supported currency.
 * @param {string} currency_code
 * @returns {number}
 */
export function invite_currency_fraction_digits(currency_code: string): number {

  const code = normalize_currency_code(currency_code)
  return new Intl.NumberFormat('en', { style: 'currency', currency: code })
    .resolvedOptions().maximumFractionDigits ?? 2

}

/**
 * @description return localized picker options for all supported currencies.
 * @param {string} locale
 * @returns {invite_currency_option[]}
 */
export function invite_currency_options(locale = 'en'): invite_currency_option[] {

  let display_names: Intl.DisplayNames | null = null
  try {
    display_names = new Intl.DisplayNames([locale], { type: 'currency' })
  } catch {
    display_names = null
  }

  return invite_currency_codes().map(code => {
    const name = display_names?.of(code) ?? code
    return {
      code,
      name,
      label          : name === code ? code : `${code} - ${name}`,
      fraction_digits: invite_currency_fraction_digits(code),
    }
  })

}

/**
 * @description convert a strict non-negative major-unit decimal string to safe integer minor units.
 *   Excess precision is rejected and never rounded.
 * @param {string} value
 * @param {string} currency_code
 * @returns {number}
 */
export function invite_currency_major_to_minor(value: string, currency_code: string): number {

  const code            = normalize_currency_code(currency_code)
  const fraction_digits = invite_currency_fraction_digits(code)
  const match           = /^(\d+)(?:\.(\d+))?$/.exec(value)

  if (!match) throw new TypeError('Amount must be a non-negative decimal string')

  const major    = match[1]
  const fraction = match[2] ?? ''
  if (fraction.length > fraction_digits) {
    throw new RangeError(`Amount has more than ${fraction_digits} fraction digits for ${code}`)
  }

  const padded_fraction = fraction.padEnd(fraction_digits, '0')
  const scale           = 10n ** BigInt(fraction_digits)
  const minor           = BigInt(major) * scale + BigInt(padded_fraction || '0')

  if (minor > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError('Amount exceeds the supported safe-integer range')
  }

  return Number(minor)

}

/**
 * @description convert safe integer minor units to a canonical major-unit decimal string.
 * @param {number} value
 * @param {string} currency_code
 * @returns {string}
 */
export function invite_currency_minor_to_major(value: number, currency_code: string): string {

  const code = normalize_currency_code(currency_code)
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError('Minor-unit amount must be a non-negative safe integer')
  }

  const fraction_digits = invite_currency_fraction_digits(code)
  if (fraction_digits === 0) return String(value)

  const scale    = 10n ** BigInt(fraction_digits)
  const minor    = BigInt(value)
  const major    = minor / scale
  const fraction = (minor % scale).toString().padStart(fraction_digits, '0')
  return `${major}.${fraction}`

}

/**
 * @description format safe integer minor units as localized currency text without floating-point math.
 * @param {number} value
 * @param {string} currency_code
 * @param {string} locale
 * @returns {string}
 */
export function invite_currency_format_minor(value: number, currency_code: string, locale = 'en'): string {

  const code            = normalize_currency_code(currency_code)
  const fraction_digits = invite_currency_fraction_digits(code)
  const major            = invite_currency_minor_to_major(value, code)
  const [whole, fraction = ''] = major.split('.')

  const formatter = new Intl.NumberFormat(locale, {
    style                : 'currency',
    currency             : code,
    minimumFractionDigits: fraction_digits,
    maximumFractionDigits: fraction_digits,
  })

  return formatter.formatToParts(BigInt(whole))
    .map(part => part.type === 'fraction' ? fraction : part.value)
    .join('')

}
