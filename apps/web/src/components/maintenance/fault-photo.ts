// A fault's photo, prepared on the phone before it goes in the outbox (spec: stage-2-work-orders.md,
// flow 2): drawn at most 1600px on its long side and re-encoded as JPEG, which leaves out the
// location and every other piece of metadata. Over 5 MB after that, it's refused here with the API's
// own words. Only photos: no PDFs. Lost and found (brick 11) prepares its photos the same way, with
// its own words for a file that isn't a photo.
import {
  WORK_ORDER_PHOTO_MAX_BYTES,
  WORK_ORDER_PHOTO_TOO_LARGE,
  WORK_ORDER_PHOTO_WRONG_FILE,
} from '@vento/shared'
import { fitWithin, toBase64 } from '../front-desk/id-photo-file'

export type FaultPhoto = { base64: string; preview: string; bytes: number }

export class FaultPhotoProblem extends Error {}

export async function prepareFaultPhoto(
  file: File,
  wrongFile: string = WORK_ORDER_PHOTO_WRONG_FILE,
  // Menu photos (brick 2c) are drawn smaller, for guests' phones on weak 3G.
  maxSide?: number,
): Promise<FaultPhoto> {
  if (!file.type.startsWith('image/')) throw new FaultPhotoProblem(wrongFile)
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    throw new FaultPhotoProblem(wrongFile)
  }
  const size = fitWithin(bitmap.width, bitmap.height, maxSide)
  const canvas = document.createElement('canvas')
  canvas.width = size.width
  canvas.height = size.height
  const context = canvas.getContext('2d')
  if (!context) throw new FaultPhotoProblem(wrongFile)
  context.drawImage(bitmap, 0, 0, size.width, size.height)
  bitmap.close()
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', 0.85),
  )
  if (!blob) throw new FaultPhotoProblem(wrongFile)
  if (blob.size > WORK_ORDER_PHOTO_MAX_BYTES)
    throw new FaultPhotoProblem(WORK_ORDER_PHOTO_TOO_LARGE)
  const bytes = new Uint8Array(await blob.arrayBuffer())
  return { base64: toBase64(bytes), preview: URL.createObjectURL(blob), bytes: bytes.length }
}
