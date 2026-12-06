// An empty select shows its placeholder greyed out, like an input's, so a
// placeholder such as "Tamil Nadu" doesn't read as a chosen value.
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import React from 'react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

function StateSelect({ value }: { value?: string }) {
  return (
    <Select value={value}>
      <SelectTrigger aria-label="State">
        <SelectValue placeholder="Tamil Nadu" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="Kerala">Kerala</SelectItem>
      </SelectContent>
    </Select>
  )
}

describe('Select placeholder', () => {
  it('styles the trigger as a placeholder while nothing is chosen', () => {
    render(<StateSelect />)
    const trigger = screen.getByRole('combobox', { name: 'State' })
    // Radix marks an empty trigger with data-placeholder; the class greys it.
    expect(trigger).toHaveAttribute('data-placeholder')
    expect(trigger.className).toContain('data-[placeholder]:text-muted-foreground')
  })

  it('shows a chosen value normally', () => {
    render(<StateSelect value="Kerala" />)
    expect(screen.getByRole('combobox', { name: 'State' })).not.toHaveAttribute('data-placeholder')
  })
})
