import { describe, it, expect } from 'vitest'
import { clinicDateTime, clinicNow } from '@/lib/clinic-time'

describe('clinicNow', () => {
  it.each([
    ['Asia/Kolkata', '2027-01-15T20:00:00Z', { date: '2027-01-16', time: '01:30' }],
    ['America/Los_Angeles', '2027-01-15T01:15:00Z', { date: '2027-01-14', time: '17:15' }],
    ['UTC', '2027-01-15T00:00:00Z', { date: '2027-01-15', time: '00:00' }],
  ])('reads the clock in %s', (zone, at, expected) => {
    expect(clinicNow(zone, new Date(at))).toEqual(expected)
  })

  it('takes India when the clinic has no time zone, as the database does', () => {
    const at = new Date('2027-01-15T06:00:00Z')
    expect(clinicNow(undefined, at)).toEqual(clinicNow('Asia/Kolkata', at))
  })
})

describe('clinicDateTime', () => {
  it.each([
    ['Asia/Kolkata', '2027-01-15', '10:00', '2027-01-15T04:30:00.000Z'],
    ['Europe/Berlin', '2027-01-15', '10:00', '2027-01-15T09:00:00.000Z'],
    ['Europe/Berlin', '2027-07-15', '10:00', '2027-07-15T08:00:00.000Z'],
    ['America/Los_Angeles', '2027-01-15', '18:00', '2027-01-16T02:00:00.000Z'],
    // The mornings on which the clocks change (28 March, 31 October 2027).
    ['Europe/Berlin', '2027-03-28', '03:30', '2027-03-28T01:30:00.000Z'],
    ['Europe/Berlin', '2027-10-31', '09:00', '2027-10-31T08:00:00.000Z'],
  ])('%s %s %s', (zone, date, time, expected) => {
    expect(clinicDateTime(date, time, zone).toISOString()).toBe(expected)
  })
})
