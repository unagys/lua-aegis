import assert                                      from 'node:assert/strict'
import test                                        from 'node:test'
import { invite_default_cash_currency,
         invite_currency_codes,
         invite_currency_fraction_digits,
         invite_currency_format_minor,
         invite_currency_major_to_minor,
         invite_currency_minor_to_major,
         invite_currency_options }                 from '../lib/invite/currency'

test('currency catalog exposes runtime ISO codes with IDR first', () => {
  const codes = invite_currency_codes()

  assert.equal(codes[0], invite_default_cash_currency)
  assert.equal(new Set(codes).size, codes.length)
  assert.ok(codes.length >= 150)
  assert.ok(codes.every(code => /^[A-Z]{3}$/.test(code)))
  assert.ok(codes.includes('USD'))
  assert.ok(codes.includes('JPY'))
  assert.ok(codes.includes('KWD'))

  const options = invite_currency_options('en')
  assert.equal(options[0].code, 'IDR')
  assert.equal(options.length, codes.length)
  assert.ok(options.every(option => option.label.includes(option.code)))
})

test('major units convert exactly for zero, two, and three fraction digits', () => {
  assert.equal(invite_currency_fraction_digits('IDR'), 0)
  assert.equal(invite_currency_major_to_minor('10000', 'IDR'), 10000)
  assert.equal(invite_currency_minor_to_major(10000, 'IDR'), '10000')

  assert.equal(invite_currency_fraction_digits('USD'), 2)
  assert.equal(invite_currency_major_to_minor('5.50', 'USD'), 550)
  assert.equal(invite_currency_minor_to_major(550, 'USD'), '5.50')

  assert.equal(invite_currency_fraction_digits('KWD'), 3)
  assert.equal(invite_currency_major_to_minor('1.234', 'KWD'), 1234)
  assert.equal(invite_currency_minor_to_major(1234, 'KWD'), '1.234')
})

test('major conversion rejects ambiguous input, excess precision, and unsafe values', () => {
  assert.throws(() => invite_currency_major_to_minor('1.1', 'IDR'), /more than 0 fraction digits/)
  assert.throws(() => invite_currency_major_to_minor('1.001', 'USD'), /more than 2 fraction digits/)
  assert.throws(() => invite_currency_major_to_minor('1,000', 'USD'), /non-negative decimal string/)
  assert.throws(() => invite_currency_major_to_minor(' 1.00', 'USD'), /non-negative decimal string/)
  assert.throws(() => invite_currency_major_to_minor('1e3', 'USD'), /non-negative decimal string/)
  assert.throws(() => invite_currency_major_to_minor('-1', 'USD'), /non-negative decimal string/)
  assert.throws(() => invite_currency_major_to_minor('90071992547410.00', 'USD'), /safe-integer range/)
  assert.throws(() => invite_currency_major_to_minor('1', 'ZZZ'), /Unsupported currency code/)
})

test('minor conversion and localized formatting preserve stored integer value', () => {
  assert.equal(invite_currency_minor_to_major(0, 'USD'), '0.00')
  assert.equal(invite_currency_minor_to_major(5, 'USD'), '0.05')
  assert.throws(() => invite_currency_minor_to_major(1.5, 'USD'), /safe integer/)

  const formatted = invite_currency_format_minor(550, 'USD', 'en-US')
  assert.equal(formatted, '$5.50')

  const maximum = Number.MAX_SAFE_INTEGER
  assert.match(invite_currency_format_minor(maximum, 'USD', 'en-US'), /90,071,992,547,409\.91/)
})
