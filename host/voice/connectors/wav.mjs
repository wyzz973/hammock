/** WAV：把 PCM16 单声道的声音装成一份文件，和从一份文件里取出来。 */

/** @param {Buffer} pcm  @param {number} rate  采样率 */
export function wavOf(pcm, rate) {
  const h = Buffer.alloc(44)
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16)
  h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28)
  h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([h, pcm])
}

/** 不是 WAV、少了哪一块，都抛错。中间可能垫着别的块。@returns {{ format:number, channels:number, sampleRate:number, bitsPerSample:number, data:Buffer }} */
export function parseWav(buf) {
  if (buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WAVE') throw new Error('不是 WAV 文件（开头没有 RIFF/WAVE）')
  let fmt = null
  let data = null
  for (let at = 12; at + 8 <= buf.length;) {
    const [id, size] = [buf.toString('latin1', at, at + 4), buf.readUInt32LE(at + 4)]
    const body = buf.subarray(at + 8, at + 8 + size)
    if (id === 'fmt ') {
      fmt = { format: body.readUInt16LE(0), channels: body.readUInt16LE(2), sampleRate: body.readUInt32LE(4), bitsPerSample: body.readUInt16LE(14) }
      // WAVE_FORMAT_EXTENSIBLE：真正的格式在子格式 GUID 的前两个字节
      if (fmt.format === 0xfffe && body.length >= 26) fmt.format = body.readUInt16LE(24)
    } else if (id === 'data') data = body
    at += 8 + size + (size % 2)
  }
  if (!fmt) throw new Error('WAV 里没有 fmt 块')
  if (!data) throw new Error('WAV 里没有 data 块')
  return { ...fmt, data }
}
