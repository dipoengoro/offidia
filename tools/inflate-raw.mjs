// Pure-JS synchronous RFC 1951 (deflate-raw) decompressor + compact browser runtime.
// Used by tools/build.mjs --pack-i18n so inactive languages are never parsed by V8
// and the active language can be inflated synchronously on first tt() access.

export function inflateRaw(src) {
  let pos = 0, bitBuf = 0, bitCnt = 0
  const need = (n) => {
    while (bitCnt < n) {
      if (pos >= src.length) throw new Error('Unexpected end of deflate stream')
      bitBuf |= src[pos++] << bitCnt
      bitCnt += 8
    }
  }
  const bits = (n) => { need(n); const v = bitBuf & ((1 << n) - 1); bitBuf >>>= n; bitCnt -= n; return v }
  const align = () => { bitBuf = 0; bitCnt = 0 }

  const makeTree = (lens) => {
    const blCount = new Int32Array(16)
    let maxBits = 0
    for (let i = 0; i < lens.length; i++) {
      const l = lens[i]
      if (l) { blCount[l]++; if (l > maxBits) maxBits = l }
    }
    const nextCode = new Int32Array(16)
    let code = 0
    for (let b = 1; b <= maxBits; b++) {
      code = (code + blCount[b - 1]) << 1
      nextCode[b] = code
    }
    const table = new Int32Array(1 << maxBits).fill(-1)
    for (let n = 0; n < lens.length; n++) {
      const len = lens[n]
      if (!len) continue
      const c = nextCode[len]++
      let rev = 0
      for (let i = 0; i < len; i++) rev = (rev << 1) | ((c >>> i) & 1)
      const val = (n << 5) | len
      const step = 1 << len
      for (let idx = rev; idx < table.length; idx += step) table[idx] = val
    }
    return { table, mask: (1 << maxBits) - 1, maxBits }
  }

  const decode = (tr) => {
    need(tr.maxBits)
    const val = tr.table[bitBuf & tr.mask]
    if (val < 0) throw new Error('Invalid Huffman code')
    const len = val & 31
    bitBuf >>>= len
    bitCnt -= len
    return val >>> 5
  }

  const needFast = (n) => {
    while (bitCnt < n && pos < src.length) { bitBuf |= src[pos++] << bitCnt; bitCnt += 8 }
  }
  const decodeSafe = (tr) => {
    needFast(tr.maxBits)
    const val = tr.table[bitBuf & tr.mask]
    if (val < 0) throw new Error('Invalid Huffman code')
    const len = val & 31
    if (bitCnt < len) throw new Error('Unexpected end of deflate stream')
    bitBuf >>>= len
    bitCnt -= len
    return val >>> 5
  }

  // Fixed Huffman tables
  const fixLitLen = new Uint8Array(288)
  for (let i = 0; i <= 143; i++) fixLitLen[i] = 8
  for (let i = 144; i <= 255; i++) fixLitLen[i] = 9
  for (let i = 256; i <= 279; i++) fixLitLen[i] = 7
  for (let i = 280; i <= 287; i++) fixLitLen[i] = 8
  const fixLitTree = makeTree(fixLitLen)
  const fixDistTree = makeTree(new Uint8Array(32).fill(5))

  const LEN_BASE = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258]
  const LEN_EX = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0]
  const DIST_BASE = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577]
  const DIST_EX = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13]
  const CL_ORD = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15]

  let out = new Uint8Array(src.length * 4 + 64)
  let outLen = 0
  const grow = (extra) => {
    if (outLen + extra <= out.length) return
    let n = out.length
    while (n < outLen + extra) n *= 2
    const next = new Uint8Array(n)
    next.set(out.subarray(0, outLen))
    out = next
  }

  let bfinal = 0
  while (!bfinal) {
    bfinal = bits(1)
    const btype = bits(2)
    if (btype === 0) {
      align()
      if (pos + 4 > src.length) throw new Error('Unexpected end of stored block')
      const len = src[pos] | (src[pos + 1] << 8)
      const nlen = src[pos + 2] | (src[pos + 3] << 8)
      pos += 4
      if ((len ^ 0xffff) !== nlen) throw new Error('Invalid stored block length')
      if (pos + len > src.length) throw new Error('Unexpected end of stored block data')
      grow(len)
      out.set(src.subarray(pos, pos + len), outLen)
      outLen += len
      pos += len
    } else if (btype === 1 || btype === 2) {
      let litTree = fixLitTree, distTree = fixDistTree
      if (btype === 2) {
        const hlit = bits(5) + 257
        const hdist = bits(5) + 1
        const hclen = bits(4) + 4
        const clLens = new Uint8Array(19)
        for (let i = 0; i < hclen; i++) clLens[CL_ORD[i]] = bits(3)
        const clTree = makeTree(clLens)
        const all = new Uint8Array(hlit + hdist)
        let idx = 0
        while (idx < hlit + hdist) {
          const sym = decodeSafe(clTree)
          if (sym < 16) all[idx++] = sym
          else {
            const rep = sym === 16 ? bits(2) + 3 : sym === 17 ? bits(3) + 3 : bits(7) + 11
            const val = sym === 16 ? all[idx - 1] : 0
            for (let r = 0; r < rep; r++) all[idx++] = val
          }
        }
        litTree = makeTree(all.subarray(0, hlit))
        distTree = makeTree(all.subarray(hlit))
      }
      for (;;) {
        const sym = decodeSafe(litTree)
        if (sym < 256) {
          grow(1)
          out[outLen++] = sym
        } else if (sym === 256) {
          break
        } else {
          const li = sym - 257
          const len = LEN_BASE[li] + (LEN_EX[li] ? bits(LEN_EX[li]) : 0)
          const di = decodeSafe(distTree)
          const dist = DIST_BASE[di] + (DIST_EX[di] ? bits(DIST_EX[di]) : 0)
          grow(len)
          for (let i = 0; i < len; i++) {
            out[outLen] = out[outLen - dist]
            outLen++
          }
        }
      }
    } else {
      throw new Error('Invalid deflate block type')
    }
  }
  return out.subarray(0, outLen)
}

export const INFLATE_RAW_RUNTIME = `const __infDec = new TextDecoder()
function __infRaw(src) {
  let pos = 0, bitBuf = 0, bitCnt = 0
  const need = (n) => { while (bitCnt < n) { bitBuf |= src[pos++] << bitCnt; bitCnt += 8 } }
  const bits = (n) => { need(n); const v = bitBuf & ((1 << n) - 1); bitBuf >>>= n; bitCnt -= n; return v }
  const makeTree = (lens) => {
    const bl = new Int32Array(16); let maxB = 0
    for (let i = 0; i < lens.length; i++) { const l = lens[i]; if (l) { bl[l]++; if (l > maxB) maxB = l } }
    const nc = new Int32Array(16); let c = 0
    for (let b = 1; b <= maxB; b++) { c = (c + bl[b - 1]) << 1; nc[b] = c }
    const tbl = new Int32Array(1 << maxB).fill(-1)
    for (let n = 0; n < lens.length; n++) {
      const len = lens[n]; if (!len) continue
      const cd = nc[len]++; let rev = 0
      for (let i = 0; i < len; i++) rev = (rev << 1) | ((cd >>> i) & 1)
      const val = (n << 5) | len, step = 1 << len
      for (let idx = rev; idx < tbl.length; idx += step) tbl[idx] = val
    }
    return { t: tbl, m: (1 << maxB) - 1, b: maxB }
  }
  const dec = (tr) => {
    while (bitCnt < tr.b && pos < src.length) { bitBuf |= src[pos++] << bitCnt; bitCnt += 8 }
    const val = tr.t[bitBuf & tr.m], len = val & 31
    bitBuf >>>= len; bitCnt -= len
    return val >>> 5
  }
  const fl = new Uint8Array(288); fl.fill(8, 0, 144); fl.fill(9, 144, 256); fl.fill(7, 256, 280); fl.fill(8, 280, 288)
  const fLit = makeTree(fl), fDist = makeTree(new Uint8Array(32).fill(5))
  const LB = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258]
  const LE = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0]
  const DB = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577]
  const DE = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13]
  const CO = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15]
  let out = new Uint8Array(src.length * 4 + 64), outLen = 0
  const grow = (x) => { if (outLen + x <= out.length) return; let n = out.length; while (n < outLen + x) n *= 2; const nx = new Uint8Array(n); nx.set(out.subarray(0, outLen)); out = nx }
  let bf = 0
  while (!bf) {
    bf = bits(1); const bt = bits(2)
    if (bt === 0) {
      bitBuf = 0; bitCnt = 0
      const len = src[pos] | (src[pos + 1] << 8); pos += 4
      grow(len); out.set(src.subarray(pos, pos + len), outLen); outLen += len; pos += len
    } else {
      let lt = fLit, dt = fDist
      if (bt === 2) {
        const hl = bits(5) + 257, hd = bits(5) + 1, hc = bits(4) + 4, cl = new Uint8Array(19)
        for (let i = 0; i < hc; i++) cl[CO[i]] = bits(3)
        const ct = makeTree(cl), all = new Uint8Array(hl + hd); let ix = 0
        while (ix < hl + hd) {
          const s = dec(ct)
          if (s < 16) all[ix++] = s
          else { const r = s === 16 ? bits(2) + 3 : s === 17 ? bits(3) + 3 : bits(7) + 11, v = s === 16 ? all[ix - 1] : 0; for (let j = 0; j < r; j++) all[ix++] = v }
        }
        lt = makeTree(all.subarray(0, hl)); dt = makeTree(all.subarray(hl))
      }
      for (;;) {
        const s = dec(lt)
        if (s < 256) { grow(1); out[outLen++] = s }
        else if (s === 256) break
        else {
          const li = s - 257, len = LB[li] + (LE[li] ? bits(LE[li]) : 0), di = dec(dt), dist = DB[di] + (DE[di] ? bits(DE[di]) : 0)
          grow(len); for (let i = 0; i < len; i++) { out[outLen] = out[outLen - dist]; outLen++ }
        }
      }
    }
  }
  return out.subarray(0, outLen)
}
function __inflateJson(b64) {
  const s = atob(b64), u = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i)
  return JSON.parse(__infDec.decode(__infRaw(u)))
}
`
