// Just enough of the ZIP format to read an .xlsx (stored or deflated entries, from the central
// directory) and to write one (stored entries) for the demo's statement file. No dependency: an
// .xlsx is a zip of XML. Only the entries needed are inflated, within one 32 MB budget, so a
// crafted file can't fill memory.
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib'

const EOCD = 0x06054b50
const CENTRAL = 0x02014b50
const LOCAL = 0x04034b50
// The most all the entries read from one file may inflate to, together (a zip bomb stops here).
export const MAX_INFLATED_BYTES = 32 * 1024 * 1024

export class ZipError extends Error {}

type Entry = { method: number; size: number; offset: number }

function endOfDirectory(buf: Buffer): number {
  // The end record is at least 22 bytes and may be followed by a comment of up to 64 KB.
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65_535); i--) {
    if (buf.readUInt32LE(i) === EOCD) return i
  }
  throw new ZipError('not a zip file')
}

function directory(buf: Buffer): Map<string, Entry> {
  const end = endOfDirectory(buf)
  const count = buf.readUInt16LE(end + 10)
  let at = buf.readUInt32LE(end + 16)
  const entries = new Map<string, Entry>()
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(at) !== CENTRAL) throw new ZipError('broken central directory')
    const nameLength = buf.readUInt16LE(at + 28)
    const name = buf.subarray(at + 46, at + 46 + nameLength).toString('utf8')
    entries.set(name, {
      method: buf.readUInt16LE(at + 10),
      size: buf.readUInt32LE(at + 20),
      offset: buf.readUInt32LE(at + 42),
    })
    at += 46 + nameLength + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32)
  }
  return entries
}

export type Zip = { has: (name: string) => boolean; read: (name: string) => Buffer | undefined }

// Any failure reading a malformed archive (a truncated or ZIP64 directory, bad deflate data, an
// entry over the budget) is a ZipError, so the person sees "Upload a CSV or Excel (.xlsx) file."
function guarded<T>(work: () => T): T {
  try {
    return work()
  } catch (error) {
    if (error instanceof ZipError) throw error
    throw new ZipError(error instanceof Error ? error.message : 'unreadable zip')
  }
}

// The directory is read at once; entries are inflated only when asked for, within one budget.
export function openZip(buf: Buffer): Zip {
  const entries = guarded(() => directory(buf))
  let left = MAX_INFLATED_BYTES
  return {
    has: (name) => entries.has(name),
    read: (name) =>
      guarded(() => {
        const entry = entries.get(name)
        if (!entry) return undefined
        const { offset } = entry
        if (buf.readUInt32LE(offset) !== LOCAL) throw new ZipError('broken local header')
        const start = offset + 30 + buf.readUInt16LE(offset + 26) + buf.readUInt16LE(offset + 28)
        const data = buf.subarray(start, start + entry.size)
        let out: Buffer
        if (entry.method === 0) out = Buffer.from(data)
        else if (entry.method === 8)
          out = inflateRawSync(data, { maxOutputLength: Math.max(1, left) })
        else throw new ZipError(`unsupported compression ${entry.method}`)
        left -= out.length
        if (left <= 0) throw new ZipError('too large once unpacked')
        return out
      }),
  }
}

// Stored entries (plenty for a small generated workbook), or deflated when asked (tests).
export function writeZip(entries: { name: string; data: Buffer; deflate?: boolean }[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8')
    const crc = crc32(entry.data)
    const body = entry.deflate ? deflateRawSync(entry.data) : entry.data
    const method = entry.deflate ? 8 : 0
    const local = Buffer.alloc(30)
    local.writeUInt32LE(LOCAL, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(entry.data.length, 22)
    local.writeUInt16LE(name.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(CENTRAL, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(method, 10)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(body.length, 20)
    central.writeUInt32LE(entry.data.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(offset, 42)
    locals.push(local, name, body)
    centrals.push(central, name)
    offset += local.length + name.length + body.length
  }
  const directory = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(EOCD, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, end])
}
