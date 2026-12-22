// Reading statement files: CSV with a BOM, XLSX numeric cells from their text, dates as mapped and
// money as the data-import skill says.
import { describe, expect, it } from 'vitest'
import { fixtureName, zenithStatementCsv, zenithStatementXlsx } from '../seed/statements.ts'
import { parseCsv, toCsv } from './csv.ts'
import { parseAmount, parseDate, readGrid } from './parse.ts'
import { readXlsx, tidyNumber, writeXlsx } from './xlsx.ts'
import { writeZip } from './zip.ts'

describe('statement files', () => {
  it('reads CSV with a BOM, quotes and the header row under a preamble', () => {
    const csv = `﻿${zenithStatementCsv('2026-11-25')}`
    const grid = readGrid('statement.csv', Buffer.from(csv, 'utf8'))
    expect(grid.headers).toEqual([
      'Date',
      'Narration',
      'Reference',
      'Withdrawals',
      'Lodgements',
      'Balance',
    ])
    // Five lines, and brick 12's two Acme transfers.
    expect(grid.rows).toHaveLength(7)
    expect(grid.rows[0]).toMatchObject({
      rowNumber: 4,
      cells: { Narration: 'TRF FROM A.B. TRADING', Lodgements: '92,000.00' },
    })
    expect(parseCsv('a;b;c\n"x;y";"say ""hi""";3')).toEqual([
      ['a', 'b', 'c'],
      ['x;y', 'say "hi"', '3'],
    ])
    expect(parseCsv(toCsv([['a,b', 'c\nd']]))).toEqual([['a,b', 'c\nd']])
  })

  it('reads the first sheet of an xlsx, numbers as stored text', () => {
    const rows = readXlsx(zenithStatementXlsx('2026-11-25'))
    expect(rows[0]).toEqual([
      'Trans. Date',
      'Value Date',
      'Description',
      'Debit',
      'Credit',
      'Balance',
    ])
    expect(rows[2]?.[4]).toBe('450000.00')
    expect(rows[8]?.[0]).toBe('31/11/2026')
    expect(readXlsx(writeXlsx([['a & b', { number: '0.1' }]]))).toEqual([['a & b', '0.1']])
    expect(fixtureName('2026-11-25')).toBe('zenith-4471-25-nov-2026.xlsx')
  })

  it('refuses other files, empty ones and files over 5,000 rows', () => {
    expect(() => readGrid('photo.png', Buffer.from('PNG'))).toThrow(
      'Upload a CSV or Excel (.xlsx) file.',
    )
    expect(() => readGrid('fake.xlsx', Buffer.from('not a zip'))).toThrow(
      'Upload a CSV or Excel (.xlsx) file.',
    )
    expect(() => readGrid('empty.csv', Buffer.from('Date,Narration,Amount\n'))).toThrow(
      'This file has no rows.',
    )
    const big = [
      'Date,Narration,Amount',
      ...Array.from({ length: 7200 }, (_, i) => `25/11/2026,TRF ${i},1000`),
    ]
    expect(() => readGrid('big.csv', Buffer.from(big.join('\n')))).toThrow(
      'This file has 7,200 rows. Split it into files of up to 5,000 rows.',
    )
  })

  it('refuses malformed and oversized workbooks as the wrong file, never a server error', () => {
    const wrong = 'Upload a CSV or Excel (.xlsx) file.'
    const good = zenithStatementXlsx('2026-11-25')
    expect(() => readGrid('cut.xlsx', good.subarray(0, good.length - 30))).toThrow(wrong)
    const sheet = (data: Buffer, deflate = true) =>
      writeZip([{ name: 'xl/worksheets/sheet1.xml', data, deflate }])
    const broken = sheet(Buffer.from('<worksheet/>'), true)
    // Corrupt the deflate stream right after the local header and name.
    broken[30 + 'xl/worksheets/sheet1.xml'.length] = 0xff
    expect(() => readGrid('bad.xlsx', broken)).toThrow(wrong)
    // 40 MB of zeros packs into a few KB: stopped at the 32 MB budget.
    const bomb = sheet(Buffer.alloc(40 * 1024 * 1024))
    expect(bomb.length).toBeLessThan(200_000)
    expect(() => readGrid('bomb.xlsx', bomb)).toThrow(wrong)
    // A character reference past Unicode is replaced, not thrown on.
    const rows = readXlsx(
      sheet(
        Buffer.from(
          '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>a&#x110000;b</t></is></c></row></sheetData></worksheet>',
        ),
      ),
    )
    expect(rows[0]?.[0]).toBe('a\ufffdb')
  })

  it('reads dates as mapped and never guesses', () => {
    expect(parseDate('25/11/2026', 'DD/MM/YYYY')).toEqual({ date: '2026-11-25', time: null })
    expect(parseDate('11/25/2026', 'MM/DD/YYYY')?.date).toBe('2026-11-25')
    expect(parseDate('2026-11-25 21:14:05', 'YYYY-MM-DD')).toEqual({
      date: '2026-11-25',
      time: '21:14:05',
    })
    expect(parseDate('25-Nov-2026', 'DD-MMM-YYYY')?.date).toBe('2026-11-25')
    expect(parseDate('24/11/2026 09:48', 'DD/MM/YYYY')).toEqual({
      date: '2026-11-24',
      time: '09:48:00',
    })
    expect(parseDate('31/11/2026', 'DD/MM/YYYY')).toBeNull()
    expect(parseDate('25/11/2026', 'MM/DD/YYYY')).toBeNull()
    // An Excel date cell kept as its day number.
    expect(parseDate('46351', 'DD/MM/YYYY')?.date).toBe('2026-11-25')
  })

  it('reads money from text, never through a float', () => {
    expect(parseAmount('125000')).toEqual({ ok: true, value: '125000.00' })
    expect(parseAmount('₦125,000.00')).toEqual({ ok: true, value: '125000.00' })
    expect(parseAmount('(5,000.50)')).toEqual({ ok: true, value: '-5000.50' })
    expect(parseAmount('')).toEqual({ ok: true, value: null })
    expect(parseAmount('1,250.505')).toEqual({ ok: false, reason: 'decimals' })
    expect(parseAmount('twelve')).toEqual({ ok: false, reason: 'invalid' })
  })
})

describe('numbers read from .xlsx cells', () => {
  it('rounds float noise past 15 significant digits and leaves real numbers alone', () => {
    expect(tidyNumber('1250.4999999999999')).toBe('1250.5')
    expect(tidyNumber('-1250.5000000000002')).toBe('-1250.5')
    expect(tidyNumber('1250.5')).toBe('1250.5')
    expect(tidyNumber('2026112512')).toBe('2026112512')
    expect(parseAmount(tidyNumber('1250.4999999999999'))).toEqual({ ok: true, value: '1250.50' })
  })
})
