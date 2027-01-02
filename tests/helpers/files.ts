// The beginnings of real files, which is what the upload routes go by, and an
// uploaded file as the routes see it.

const bytes = (...parts: (string | number[])[]) =>
  Uint8Array.from(
    Buffer.concat(
      parts.map((part) =>
        typeof part === 'string' ? Buffer.from(part, 'latin1') : Buffer.from(part)
      )
    )
  )

export const CONTENT = {
  jpeg: bytes([0xff, 0xd8, 0xff, 0xe0], 'JFIF'),
  png: bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'IHDR'),
  gif: bytes('GIF89a', [1, 0, 1, 0]),
  webp: bytes('RIFF', [4, 0, 0, 0], 'WEBPVP8 '),
  pdf: bytes('%PDF-1.7\n'),
  doc: bytes([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
  docx: bytes([0x50, 0x4b, 0x03, 0x04], '[Content_Types].xml', 'word/document.xml'),
  // A zip that isn't a Word document, and two kinds of text.
  zip: bytes([0x50, 0x4b, 0x03, 0x04], 'notes.txt'),
  svg: bytes('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
  html: bytes('<!DOCTYPE html><p>Hello</p>'),
}

/** An upload: `type` is what the browser says it is, `content` what it holds. */
export function uploadedFile(
  name: string,
  type: string,
  content: Uint8Array,
  size = content.byteLength
) {
  return { name, type, size, arrayBuffer: async () => Uint8Array.from(content).buffer }
}
