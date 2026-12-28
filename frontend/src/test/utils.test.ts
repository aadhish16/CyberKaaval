import { describe, expect, it } from 'vitest'
import { formatINR, humanize, parseLocation } from '../lib/utils'
import { toOpen } from '../pages/staff/context'

describe('formatINR', () => {
  it('uses Indian digit grouping on integer paise', () => {
    expect(formatINR(7_500_000)).toBe('₹75,000')
    expect(formatINR(1_00_00_000_00)).toBe('₹1,00,00,000')
    expect(formatINR(12_345)).toBe('₹123.45')
    expect(formatINR(-100_000)).toBe('−₹1,000')
    expect(formatINR(null)).toBe('—')
  })
})

describe('parseLocation', () => {
  it('parses single locations and ranges', () => {
    expect(parseLocation('rows 4-5')).toEqual({ type: 'row', start: 4, end: 5 })
    expect(parseLocation('message 8')).toEqual({ type: 'message', start: 8, end: 8 })
    expect(parseLocation('page 1')).toEqual({ type: 'page', start: 1, end: 1 })
    expect(parseLocation('somewhere')).toBeNull()
  })
})

describe('citation -> source panel target', () => {
  it('opens the exact cited range', () => {
    expect(toOpen({ evidence_id: 'E03', location: 'rows 2-5' })).toMatchObject({ evidence_id: 'E03', loc_type: 'row', start: 2, end: 5, label: 'E03 · rows 2-5' })
  })
  it('prefers explicit loc fields from the API', () => {
    expect(toOpen({ evidence_id: 'E02', location: 'message 6', loc_type: 'message', start: 6, end: 6 })).toMatchObject({ loc_type: 'message', start: 6 })
  })
})

describe('humanize', () => {
  it('turns snake_case into a label', () => expect(humanize('payment_receipt')).toBe('Payment receipt'))
})
