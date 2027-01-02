'use client'

import { useEffect, useState } from 'react'

export interface PatientOption {
  id: string
  patientId: string
  firstName: string
  lastName: string
  phone: string
  email: string | null
}

/**
 * The patients matching what someone is typing into a patient picker, or the
 * newest ones while the box is empty. The server searches: a clinic may have
 * tens of thousands of patients, too many to send to the browser.
 *
 * `patients` is null until the first answer.
 */
export function usePatientSearch(search: string, limit = 5) {
  const [patients, setPatients] = useState<PatientOption[] | null>(null)
  const query = search.trim()

  useEffect(() => {
    // Only the answer to the latest text counts.
    const request = new AbortController()
    const load = async () => {
      try {
        const params = new URLSearchParams({ limit: String(limit) })
        if (query) params.set('search', query)
        const response = await fetch(`/api/patients?${params}`, { signal: request.signal })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const data = await response.json()
        if (!request.signal.aborted) setPatients(data.patients)
      } catch (err) {
        if (request.signal.aborted) return
        console.error('Error searching patients:', err)
        setPatients((current) => current ?? [])
      }
    }
    // The first list at once; while typing, after a short pause.
    const timer = setTimeout(load, query ? 200 : 0)
    return () => {
      clearTimeout(timer)
      request.abort()
    }
  }, [query, limit])

  return patients
}
