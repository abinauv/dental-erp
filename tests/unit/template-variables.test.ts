// Values go into a message template as data: never as a pattern, and never as
// markup in an email.
import { describe, it, expect } from 'vitest'
import { fillTemplate } from '@/lib/template-variables'

describe('fillTemplate', () => {
  it('fills every placeholder, with or without spaces inside the braces', () => {
    expect(
      fillTemplate('{{name}}, {{ name }}: {{count}} of {{all}}', {
        name: 'Asha',
        count: 2,
        all: true,
      })
    ).toBe('Asha, Asha: 2 of true')
  })

  it('inserts a value exactly as it is', () => {
    for (const value of ['$&', "$'", '$`', '$1', '$$', '\\', '{{other}}']) {
      expect(fillTemplate('a {{name}} b', { name: value, other: 'x' })).toBe(`a ${value} b`)
    }
  })

  it('does not read a variable’s name as a pattern', () => {
    expect(fillTemplate('{{abc}} {{a.c}}', { 'a.c': 'x', '(': 'x', '.*': 'x' })).toBe(
      '{{abc}} {{a.c}}'
    )
  })

  it('leaves a placeholder nobody gave a value for, and built-in names', () => {
    expect(fillTemplate('{{missing}} {{constructor}} {{toString}}', {})).toBe(
      '{{missing}} {{constructor}} {{toString}}'
    )
  })

  it('leaves out a value that isn’t text', () => {
    expect(fillTemplate('[{{a}}{{b}}{{c}}]', { a: null, b: undefined, c: { x: 1 } })).toBe('[]')
  })

  it('escapes the values, not the template, for an email', () => {
    expect(fillTemplate('<b>{{name}}</b>', { name: `<i>A & "B" 'C'</i>` }, { html: true })).toBe(
      '<b>&lt;i&gt;A &amp; &quot;B&quot; &#039;C&#039;&lt;/i&gt;</b>'
    )
    expect(fillTemplate('{{name}}', { name: 'A & <B>' })).toBe('A & <B>')
  })
})
