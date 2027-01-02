// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import React from 'react'

const at = vi.hoisted(() => ({ path: '/' }))
vi.mock('next/navigation', () => ({ usePathname: () => at.path }))

import { SectionNav } from '@/components/layout/section-nav'

const tabs = (path, role) => {
  at.path = path
  const { container } = render(<SectionNav role={role} />)
  return container.firstChild ? within(container).getAllByRole('link') : []
}
const names = (links) => links.map((a) => a.textContent)

beforeEach(() => (document.body.innerHTML = ''))

describe('SectionNav', () => {
  it('leads to the pages that belong together and marks the current one', () => {
    const links = tabs('/appointments/queue', 'RECEPTIONIST')
    expect(names(links)).toEqual(['All Appointments', 'Queue', 'Waitlist'])
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/appointments',
      '/appointments/queue',
      '/appointments/waitlist',
    ])
    expect(links.filter((a) => a.getAttribute('aria-current') === 'page')).toEqual([links[1]])
    expect(screen.getByRole('navigation', { name: 'Pages in Appointments' })).toBeInTheDocument()
  })

  it('leaves out what the role cannot open', () => {
    expect(names(tabs('/appointments', 'LAB_TECH'))).toEqual(['All Appointments', 'Queue'])
    document.body.innerHTML = ''
    expect(names(tabs('/communications', 'ADMIN'))).toEqual([
      'Send Messages',
      'Analytics',
      'Automations',
      'Feedback',
    ])
  })

  it('scrolls the current tab into view where the row is wider than the screen', () => {
    const size = (name, value) =>
      vi.spyOn(HTMLElement.prototype, name, 'get').mockImplementation(value)
    size('clientWidth', () => 360)
    size('offsetWidth', () => 120)
    size('offsetLeft', function () {
      return [...this.parentElement.children].indexOf(this) * 130
    })
    const row = tabs('/communications/feedback', 'ADMIN')[0].parentElement
    expect(row.scrollLeft).toBe(3 * 130 - 120)
    vi.restoreAllMocks()
  })

  it('shows nothing when one page is left', () => {
    expect(tabs('/communications', 'RECEPTIONIST')).toEqual([])
    expect(tabs('/reports', 'DOCTOR')).toEqual([])
  })

  it('stays away from records, forms and sections without tabs', () => {
    for (const path of [
      '/appointments/new',
      '/appointments/abc',
      '/staff/new',
      '/billing',
      '/crm',
    ]) {
      expect(tabs(path, 'ADMIN')).toEqual([])
    }
  })
})
