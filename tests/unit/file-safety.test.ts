// What a stored file is comes from its first bytes, and how it is handed back
// to a browser from what it is.
import { describe, it, expect } from 'vitest'
import {
  DOCUMENT_KINDS,
  PHOTO_KINDS,
  checkUpload,
  contentDisposition,
  detectFileKind,
  originalNameFor,
  signatureImage,
  storedFileHeaders,
} from '@/lib/file-safety'
import { CONTENT } from '@/tests/helpers/files'

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

describe('detectFileKind', () => {
  it.each([
    ['jpeg', 'image/jpeg', '.jpg'],
    ['png', 'image/png', '.png'],
    ['gif', 'image/gif', '.gif'],
    ['webp', 'image/webp', '.webp'],
    ['pdf', 'application/pdf', '.pdf'],
    ['doc', 'application/msword', '.doc'],
    ['docx', DOCX, '.docx'],
  ] as const)('knows a %s', (name, type, ext) => {
    expect(detectFileKind(CONTENT[name])).toEqual({ type, ext })
  })

  it('accepts a PDF with a few bytes in front of its header', () => {
    const scanned = Uint8Array.from([0x0d, 0x0a, 0x0d, 0x0a, ...CONTENT.pdf])
    expect(detectFileKind(scanned)?.type).toBe('application/pdf')
  })

  it.each(['zip', 'svg', 'html'] as const)('does not take a %s for one of them', (name) => {
    expect(detectFileKind(CONTENT[name])).toBeNull()
  })

  it('answers null for an empty or cut-off file, and for another RIFF format', () => {
    expect(detectFileKind(new Uint8Array())).toBeNull()
    expect(detectFileKind(CONTENT.png.slice(0, 4))).toBeNull()
    expect(detectFileKind(Uint8Array.from(Buffer.from('RIFF\x04\0\0\0WAVEfmt ')))).toBeNull()
  })
})

describe('checkUpload', () => {
  it('gives the kind only where that kind is allowed', () => {
    expect(checkUpload(CONTENT.png, PHOTO_KINDS)?.type).toBe('image/png')
    expect(checkUpload(CONTENT.pdf, DOCUMENT_KINDS)?.type).toBe('application/pdf')
    expect(checkUpload(CONTENT.pdf, PHOTO_KINDS)).toBeNull()
    expect(checkUpload(CONTENT.html, DOCUMENT_KINDS)).toBeNull()
  })
})

describe('originalNameFor', () => {
  const pdf = detectFileKind(CONTENT.pdf)!
  const png = detectFileKind(CONTENT.png)!
  const jpeg = detectFileKind(CONTENT.jpeg)!

  it('keeps a name that already says what the file is', () => {
    expect(originalNameFor('Blood report.pdf', pdf)).toBe('Blood report.pdf')
    expect(originalNameFor('SCAN.PNG', png)).toBe('SCAN.png')
    expect(originalNameFor('photo.jpeg', jpeg)).toBe('photo.jpeg')
    expect(originalNameFor('Röntgen März.pdf', pdf)).toBe('Röntgen März.pdf')
  })

  it('gives every other name the extension of the real type', () => {
    expect(originalNameFor('picture.html', png)).toBe('picture.png')
    expect(originalNameFor('picture.png.svg', png)).toBe('picture.png.png')
    expect(originalNameFor('picture', png)).toBe('picture.png')
  })

  it('drops folders, control characters and an empty name', () => {
    expect(originalNameFor('../../reports/x.pdf', pdf)).toBe('x.pdf')
    expect(originalNameFor('C:\\reports\\x.pdf', pdf)).toBe('x.pdf')
    expect(originalNameFor('a\r\nb\0.pdf', pdf)).toBe('ab.pdf')
    expect(originalNameFor('', pdf)).toBe('file.pdf')
  })

  it('shortens a very long name and keeps its extension', () => {
    const name = originalNameFor(`${'a'.repeat(500)}.pdf`, pdf)
    expect(name.length).toBeLessThanOrEqual(191)
    expect(name.endsWith('.pdf')).toBe(true)
  })
})

describe('contentDisposition', () => {
  // As a browser reads it: the encoded name wins over the plain one.
  const nameIn = (header: string) => decodeURIComponent(header.split("filename*=UTF-8''")[1])

  it('carries a plain name as it is', () => {
    expect(contentDisposition('inline', 'report.pdf')).toBe(
      `inline; filename="report.pdf"; filename*=UTF-8''report.pdf`
    )
  })

  it.each(['एक्स-रे.png', 'Röntgen März.pdf', '報告書.pdf', '😀.png'])(
    'makes a valid header of a name in any script: %s',
    (name) => {
      const header = contentDisposition('attachment', name)
      // Headers refuses a value a server could not send.
      expect(new Headers({ 'Content-Disposition': header }).get('content-disposition')).toBe(header)
      expect(nameIn(header)).toBe(name)
    }
  )

  it('keeps quotes and line breaks in a name from ending the value', () => {
    const header = contentDisposition('attachment', 'a"; x="b\r\nX-Other: 1.pdf')
    expect(header).not.toMatch(/[\r\n]/)
    expect(header).toMatch(/^attachment; filename="[^"]*"; filename\*=UTF-8''[^"';\s]*$/)
  })

  it('copes with a long name whose end falls inside an emoji', () => {
    const header = contentDisposition('attachment', `${'a'.repeat(199)}😀.pdf`)
    expect(header.startsWith('attachment; filename="aaa')).toBe(true)
  })
})

describe('storedFileHeaders', () => {
  it.each(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf'])(
    'shows a %s in the browser',
    (type) => {
      const headers = storedFileHeaders(type, 'x')
      expect(headers['Content-Type']).toBe(type)
      expect(headers['Content-Disposition']).toMatch(/^inline;/)
      expect(headers['X-Content-Type-Options']).toBe('nosniff')
    }
  )

  it.each(['image/svg+xml', 'IMAGE/SVG+XML; charset=utf-8', 'text/html', DOCX, 'text/csv', ''])(
    'has %j downloaded, and never run as a page of this site',
    (type) => {
      const headers = storedFileHeaders(type, 'x')
      expect(headers['Content-Disposition']).toMatch(/^attachment;/)
      expect(headers['Content-Security-Policy']).toMatch(/default-src 'none'.*\bsandbox$/)
      expect(headers['X-Content-Type-Options']).toBe('nosniff')
    }
  )

  it('sends a file of no known type as plain bytes', () => {
    expect(storedFileHeaders('', 'x')['Content-Type']).toBe('application/octet-stream')
  })

  it('leaves the sandbox off a PDF, which browsers cannot show in one', () => {
    expect(storedFileHeaders('application/pdf', 'x')).not.toHaveProperty('Content-Security-Policy')
    expect(storedFileHeaders('image/png', 'x')).toHaveProperty('Content-Security-Policy')
  })
})

describe('signatureImage', () => {
  it.each(['png', 'jpeg', 'webp'])('accepts a drawn signature as a %s data URL', (type) => {
    const drawn = `data:image/${type};base64,iVBORw0KGgo=`
    expect(signatureImage(drawn)).toBe(drawn)
  })

  it.each([
    ['plain text', 'Signed by me'],
    ['another type', 'data:image/svg+xml;base64,PHN2Zy8+'],
    ['a web address', 'https://example.com/signature.png'],
    ['anything after the image', 'data:image/png;base64,iVBORw0KGgo=" alt="x'],
    ['a line break at the end', 'data:image/png;base64,iVBORw0KGgo=\n'],
    ['no image at all', 'data:image/png;base64,'],
    ['too much', `data:image/png;base64,${'A'.repeat(2_000_001)}`],
    ['something else than text', { toString: () => 'data:image/png;base64,iVBORw0KGgo=' }],
    ['nothing', undefined],
  ])('refuses %s', (_what, value) => {
    expect(signatureImage(value)).toBeNull()
  })
})
