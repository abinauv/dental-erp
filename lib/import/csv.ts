/**
 * Splits CSV text into rows of cells, each exactly as written in the file.
 *
 * ExcelJS's reader guesses what a value is: it took the 0 off 0442345678, and
 * read 03-04-2020 as 4 March, though the import takes dates as day-month-year.
 * It was also slow, trying four date formats on every cell. What a value means
 * is for the import's field definitions to say (schema-definitions.ts).
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  // Skip the byte order mark Excel puts first.
  let at = text.charCodeAt(0) === 0xfeff ? 1 : 0

  while (at < text.length) {
    let cell: string
    if (text[at] === '"') {
      // In quotes: up to the closing one. A doubled quote stands for itself.
      let from = at + 1
      cell = ''
      for (;;) {
        const quote = text.indexOf('"', from)
        if (quote === -1) {
          throw new Error(
            `The CSV file has a quote that is never closed, in row ${rows.length + 1}.`
          )
        }
        cell += text.slice(from, quote)
        at = quote + 1
        if (text[at] !== '"') break
        cell += '"'
        from = at + 1
      }
    } else {
      cell = ''
    }
    // The rest of the cell, up to the next comma or line end.
    let end = at
    while (end < text.length && text[end] !== ',' && text[end] !== '\n' && text[end] !== '\r') end++
    row.push(cell + text.slice(at, end))

    if (text[end] === ',') {
      at = end + 1
      // A comma at the very end of the file is followed by one more, empty cell.
      if (at === text.length) row.push('')
      else continue
    }
    at = text[end] === '\r' && text[end + 1] === '\n' ? end + 2 : end + 1
    rows.push(row)
    row = []
  }
  return rows
}

/**
 * Excel writes numbers too wide for their column as 9.88E+09. Anything else is
 * left alone, such as 12E3, which may well be an item's code.
 */
export function plainNumber(cell: string): string {
  return /^[+-]?\d(\.\d+)?E[+-]\d{2,}$/.test(cell.trim()) ? String(Number(cell)) : cell
}
