// Web Crypto works in both Next.js Edge and Netlify's Deno runtime.
// Compare fixed-size digests so the comparison never branches on secret length
// or exits on the first different byte. No Node-only imports enter edge bundles.
export async function timingSafeEqualStrings(
  actual: string,
  expected: string
): Promise<boolean> {
  const encoder = new TextEncoder()
  const [left, right] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(actual)),
    crypto.subtle.digest('SHA-256', encoder.encode(expected))
  ])
  if (left.byteLength !== 32 || right.byteLength !== 32) {
    throw new Error('Unexpected SHA-256 output')
  }
  const subtle = crypto.subtle as SubtleCrypto & {
    timingSafeEqual?: (left: ArrayBuffer, right: ArrayBuffer) => boolean
  }
  if (typeof subtle.timingSafeEqual === 'function') {
    return subtle.timingSafeEqual(left, right)
  }
  const a = new Uint8Array(left)
  const b = new Uint8Array(right)
  let difference = 0
  for (let index = 0; index < 32; index++) {
    difference |= a[index] ^ b[index]
  }
  return difference === 0
}
