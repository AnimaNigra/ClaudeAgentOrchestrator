// Decodes base64 into raw bytes. Runs for every PTY chunk of every agent, so it
// avoids Uint8Array.from(str, mapFn): that iterates the string and calls the
// map callback per byte, ~30x slower than this plain loop.
export function decodeBase64(b64) {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes
}
