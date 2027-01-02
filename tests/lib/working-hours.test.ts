import { describe, it, expect } from 'vitest'
import {
  clinicHoursOn,
  DEFAULT_CLINIC_HOURS,
  isTime,
  usableShift,
  weekdayOf,
} from '@/lib/working-hours'

const monday = new Date('2026-03-16')
const sunday = new Date('2026-03-15')

describe('clinicHoursOn', () => {
  it('reads one entry per weekday, as Settings → Clinic saves it', () => {
    const saved = JSON.stringify({
      monday: { open: '10:00', close: '18:30' },
      sunday: { open: null, close: null },
    })
    expect(clinicHoursOn(saved, monday)).toEqual({
      start: '10:00',
      end: '18:30',
      lunchStart: '13:00',
      lunchEnd: '14:00',
    })
    expect(clinicHoursOn(saved, sunday)).toBeNull()
  })

  it('treats a day marked closed, missing or without both times as closed', () => {
    const onboarding = JSON.stringify({
      monday: { open: '09:00', close: '18:00', closed: true },
      tuesday: { open: '09:00', close: '' },
    })
    expect(clinicHoursOn(onboarding, monday)).toBeNull()
    expect(clinicHoursOn(onboarding, new Date('2026-03-17'))).toBeNull()
    expect(clinicHoursOn(onboarding, new Date('2026-03-18'))).toBeNull()
  })

  it('reads the older flat shape as the same hours every day', () => {
    const flat = JSON.stringify({
      start: '08:00',
      end: '16:00',
      lunchStart: '12:00',
      lunchEnd: '12:30',
    })
    expect(clinicHoursOn(flat, sunday)).toEqual({
      start: '08:00',
      end: '16:00',
      lunchStart: '12:00',
      lunchEnd: '12:30',
    })
  })

  it('falls back to the default without usable hours', () => {
    expect(clinicHoursOn(null, monday)).toEqual(DEFAULT_CLINIC_HOURS)
    expect(clinicHoursOn('not json', monday)).toEqual(DEFAULT_CLINIC_HOURS)
    expect(clinicHoursOn('[]', monday)).toEqual(DEFAULT_CLINIC_HOURS)
  })
})

describe('weekdayOf', () => {
  it('takes a YYYY-MM-DD date’s own weekday, whatever the server’s time zone', () => {
    expect(weekdayOf(new Date('2026-03-15'))).toBe(0)
    expect(weekdayOf(new Date('2026-03-16'))).toBe(1)
  })
})

describe('isTime', () => {
  it.each(['00:00', '9:00', '09:05', '23:59'])('accepts %s', (time) => {
    expect(isTime(time)).toBe(true)
  })

  it.each(['24:00', '12:60', '12', '12:5', '12:00:00', ' 12:00', '', 'noon', 900, null, ['12:00']])(
    'refuses %j',
    (time) => {
      expect(isTime(time)).toBe(false)
    }
  )
})

describe('usableShift', () => {
  it('gives the shift back when both its times are times of day', () => {
    const shift = { id: 's1', startTime: '9:00', endTime: '17:30' }
    expect(usableShift(shift)).toBe(shift)
  })

  it('gives null for a shift with any other time, and for none', () => {
    expect(usableShift({ startTime: '09:00', endTime: '99:00' })).toBeNull()
    expect(usableShift({ startTime: '', endTime: '17:00' })).toBeNull()
    expect(usableShift(null)).toBeNull()
    expect(usableShift(undefined)).toBeNull()
  })
})
