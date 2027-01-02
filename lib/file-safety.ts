/**
 * What an uploaded file really is, and how to hand a stored file back to a
 * browser.
 *
 * The type and the name a browser sends with an upload are only claims, so the
 * type is read from the file's first bytes, and the stored name's extension
 * follows from that type.
 */

export type FileKind = { type: string; ext: string }

const JPEG: FileKind = { type: 'image/jpeg', ext: '.jpg' }
const PNG: FileKind = { type: 'image/png', ext: '.png' }
const GIF: FileKind = { type: 'image/gif', ext: '.gif' }
const WEBP: FileKind = { type: 'image/webp', ext: '.webp' }
const PDF: FileKind = { type: 'application/pdf', ext: '.pdf' }
const DOC: FileKind = { type: 'application/msword', ext: '.doc' }
const DOCX: FileKind = {
  type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ext: '.docx',
}

export const PHOTO_KINDS = [JPEG, PNG, WEBP]
export const DOCUMENT_KINDS = [JPEG, PNG, GIF, WEBP, PDF, DOC, DOCX]

const startsWith = (bytes: Uint8Array, signature: number[], at = 0) =>
  bytes.length >= at + signature.length && signature.every((byte, i) => bytes[at + i] === byte)
const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0))

/** The kind of file these bytes are, or null when it isn't one we know. */
export function detectFileKind(bytes: Uint8Array): FileKind | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return JPEG
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return PNG
  if (startsWith(bytes, ascii('GIF87a')) || startsWith(bytes, ascii('GIF89a'))) return GIF
  if (startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8)) return WEBP
  // A PDF may have a few bytes of junk in front; readers accept that.
  const head = Buffer.from(bytes.subarray(0, 1024)).toString('latin1')
  if (head.includes('%PDF-')) return PDF
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return DOC
  // A .docx is a zip holding word/document.xml. Its name is stored as plain text.
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    return Buffer.from(bytes).includes('word/document.xml') ? DOCX : null
  }
  return null
}

/** The upload's real kind when it is one of `allowed`, else null. */
export function checkUpload(bytes: Uint8Array, allowed: readonly FileKind[]): FileKind | null {
  const kind = detectFileKind(bytes)
  return kind && allowed.includes(kind) ? kind : null
}

/** The name to remember an upload by: its own, with the real type's extension. */
export function originalNameFor(name: string, kind: FileKind): string {
  const base = (name.split(/[\\/]/).pop() ?? '').replace(/\p{Cc}/gu, '').trim()
  const stem = base.replace(/\.[^.]{0,10}$/, '') || 'file'
  const ext = /\.[^.]{1,10}$/.exec(base)?.[0].toLowerCase()
  const same = ext === kind.ext || (kind === JPEG && ext === '.jpeg')
  return `${[...stem].slice(0, 150).join('')}${same ? ext : kind.ext}`
}

/** A Content-Disposition value for a name in any script. */
export function contentDisposition(how: 'inline' | 'attachment', name: string): string {
  // By character, not UTF-16 unit: half an emoji can't be encoded.
  const clean = [...name.replace(/\p{Cc}/gu, '')].slice(0, 200).join('') || 'file'
  const plain = clean.replace(/[^\x20-\x7e]/g, '_').replace(/["\\%]/g, '_')
  const encoded = encodeURIComponent(clean).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  )
  return `${how}; filename="${plain}"; filename*=UTF-8''${encoded}`
}

// Shown in the browser when opened by its address. Everything else, including
// SVG (an image that can hold scripts), is downloaded; an <img> still shows it.
const SHOWN_INLINE = new Set([JPEG.type, PNG.type, GIF.type, WEBP.type, PDF.type])

/** Headers for a stored file: never run as a page of this site. */
export function storedFileHeaders(contentType: string, name: string): Record<string, string> {
  const type = contentType.split(';')[0].trim().toLowerCase()
  const inline = SHOWN_INLINE.has(type)
  return {
    'Content-Type': type || 'application/octet-stream',
    'Content-Disposition': contentDisposition(inline ? 'inline' : 'attachment', name),
    'X-Content-Type-Options': 'nosniff',
    // Browsers' PDF viewers don't work in a sandbox, and a PDF's own scripts
    // never run as this site.
    ...(type !== PDF.type && {
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    }),
  }
}

/** A drawn signature: a PNG, JPEG or WebP as a data URL. Anything else is null. */
export function signatureImage(value: unknown): string | null {
  return typeof value === 'string' &&
    value.length <= 2_000_000 &&
    /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
    ? value
    : null
}
