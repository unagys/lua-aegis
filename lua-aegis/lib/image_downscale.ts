// - client-side image downscale. there is no server-side image processor in this project, so a banner   - \\
// - is shrunk in the browser before it ever reaches the upload route — a phone screenshot is routinely  - \\
// - 4-8 MB and would bounce off the 2 MB ceiling untouched otherwise.                                    - \\

// - webp at 0.82 holds up at banner sizes while cutting a photo to a fraction of its original bytes.    - \\
// - matches the avatar editor's approach (canvas -> webp), only wide instead of square.                  - \\
const __webp_quality = 0.82

/**
 * @description downscale an image file to fit within a bounding box and re-encode it as webp. returns the
 *   ORIGINAL file untouched when it is already small enough and the browser cannot decode it, so a
 *   failure here never blocks an upload the server would have accepted.
 * @param {File}   file      - the user-picked image
 * @param {number} max_width - longest edge allowed on the output, in px
 * @param {number} max_bytes - size ceiling the caller must respect
 * @returns {Promise<File>} the re-encoded file, or the original when re-encoding did not help
 */
export async function downscale_image(file: File, max_width: number, max_bytes: number): Promise<File> {

  // - an already-small file only needs re-encoding when it is over budget. - \\
  let bitmap: ImageBitmap
  try { bitmap = await createImageBitmap(file) }
  catch { return file }

  const scale  = Math.min(1, max_width / bitmap.width)
  const width  = Math.max(1, Math.round(bitmap.width  * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))

  if (scale === 1 && file.size <= max_bytes) { bitmap.close(); return file }

  const canvas = document.createElement('canvas')
  canvas.width  = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) { bitmap.close(); return file }

  ctx.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()

  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', __webp_quality))
  if (!blob || blob.size >= file.size) return file

  return new File([blob], 'banner.webp', { type: 'image/webp' })

}
