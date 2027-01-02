import { describe, expect, it } from 'vitest'
import { opensBilling, redactPatient, seesCharges, seesIdNumber } from '@/lib/patient-privacy'

const ROLES = ['ADMIN', 'DOCTOR', 'RECEPTIONIST', 'ACCOUNTANT', 'LAB_TECH']

describe('patient privacy', () => {
  it('opens billing for the roles with the Billing menu', () => {
    expect(ROLES.filter(opensBilling)).toEqual(['ADMIN', 'RECEPTIONIST', 'ACCOUNTANT'])
  })

  it('shows a patient’s charges to those roles and the doctors', () => {
    expect(ROLES.filter(seesCharges)).toEqual(['ADMIN', 'DOCTOR', 'RECEPTIONIST', 'ACCOUNTANT'])
  })

  it('sends the ID number to the roles that register patients', () => {
    const patient = { id: 'p1', firstName: 'Asha', aadharNumber: '1234' }
    expect(ROLES.filter((role) => 'aadharNumber' in redactPatient(patient, role))).toEqual([
      'ADMIN',
      'RECEPTIONIST',
    ])
    expect(ROLES.filter(seesIdNumber)).toEqual(['ADMIN', 'RECEPTIONIST'])
    expect(redactPatient(patient, 'DOCTOR')).toEqual({ id: 'p1', firstName: 'Asha' })
    expect(patient.aadharNumber).toBe('1234')
  })
})
