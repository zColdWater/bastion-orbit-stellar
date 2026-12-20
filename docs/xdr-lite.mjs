/**
 * Minimal zero-dependency XDR reader for Soroban Protocol-30 LedgerEntryData(ContractData) & ScVal.
 * Runs identically in modern browsers (GitHub Pages static console) and Node.js 22+.
 */

export class XdrReader {
  constructor(bytes) {
    this.bytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    this.view = new DataView(this.bytes.buffer, this.bytes.byteOffset, this.bytes.byteLength);
    this.offset = 0;
  }

  static fromBase64(b64) {
    const clean = String(b64 || '').trim();
    if (typeof Buffer !== 'undefined') {
      return new XdrReader(Uint8Array.from(Buffer.from(clean, 'base64')));
    }
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return new XdrReader(out);
  }

  u32() {
    const v = this.view.getUint32(this.offset, false);
    this.offset += 4;
    return v;
  }

  i32() {
    const v = this.view.getInt32(this.offset, false);
    this.offset += 4;
    return v;
  }

  u64() {
    const hi = BigInt(this.u32());
    const lo = BigInt(this.u32());
    return (hi << 32n) | lo;
  }

  i64() {
    const v = this.u64();
    return v >= (1n << 63n) ? v - (1n << 64n) : v;
  }

  raw(len) {
    const slice = this.bytes.subarray(this.offset, this.offset + len);
    const pad = (4 - (len % 4)) % 4;
    this.offset += len + pad;
    return slice;
  }

  opaque() {
    const len = this.u32();
    return this.raw(len);
  }

  str() {
    return new TextDecoder().decode(this.opaque());
  }

  hex(bytes) {
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
}

function readScAddress(r) {
  const type = r.u32();
  if (type === 0) {
    // SC_ADDRESS_TYPE_ACCOUNT -> PublicKey (ed25519 = 0 + 32 bytes)
    const pkType = r.u32();
    const raw = r.raw(32);
    return { type: 'account', pkType, hex: r.hex(raw) };
  }
  if (type === 1) {
    // SC_ADDRESS_TYPE_CONTRACT -> Hash (32 bytes)
    const raw = r.raw(32);
    return { type: 'contract', hex: r.hex(raw) };
  }
  if (type === 2) {
    // SC_ADDRESS_TYPE_MUXED_ACCOUNT -> ed25519(32) + id(u64)
    const raw = r.raw(32);
    const id = r.u64();
    return { type: 'muxed', hex: r.hex(raw), id: id.toString() };
  }
  // Claimable balance / liquidity pool (32 bytes)
  const raw = r.raw(32);
  return { type: `addr_${type}`, hex: r.hex(raw) };
}

function readExecutable(r) {
  const kind = r.u32();
  if (kind === 0) {
    // CONTRACT_EXECUTABLE_WASM -> 32-byte hash
    return { kind: 'wasm', wasmHashHex: r.hex(r.raw(32)) };
  }
  if (kind === 1) {
    return { kind: 'stellar_asset' };
  }
  throw new Error(`Unsupported ContractExecutable kind: ${kind}`);
}

export function readScVal(r) {
  const tag = r.u32();
  switch (tag) {
    case 0: // SCV_BOOL
      return r.u32() !== 0;
    case 1: // SCV_VOID
      return null;
    case 2: { // SCV_ERROR
      const errType = r.u32();
      const code = r.u32();
      return { errorType: errType, code };
    }
    case 3: // SCV_U32
      return r.u32();
    case 4: // SCV_I32
      return r.i32();
    case 5: // SCV_U64
      return r.u64();
    case 6: // SCV_I64
      return r.i64();
    case 7: // SCV_TIMEPOINT
      return r.u64();
    case 8: // SCV_DURATION
      return r.u64();
    case 9: { // SCV_U128 (hi u64, lo u64)
      const hi = r.u64();
      const lo = r.u64();
      return (hi << 64n) | lo;
    }
    case 10: { // SCV_I128 (hi i64, lo u64)
      const hi = r.i64();
      const lo = r.u64();
      return (hi << 64n) | lo;
    }
    case 11: { // SCV_U256
      r.raw(32);
      return '<u256>';
    }
    case 12: { // SCV_I256
      r.raw(32);
      return '<i256>';
    }
    case 13: // SCV_BYTES
      return r.hex(r.opaque());
    case 14: // SCV_STRING
      return r.str();
    case 15: // SCV_SYMBOL
      return r.str();
    case 16: { // SCV_VEC (optional array)
      const present = r.u32();
      if (!present) return [];
      const len = r.u32();
      const out = [];
      for (let i = 0; i < len; i++) out.push(readScVal(r));
      return out;
    }
    case 17: { // SCV_MAP (optional array of {key, val})
      const present = r.u32();
      if (!present) return {};
      const len = r.u32();
      const obj = {};
      for (let i = 0; i < len; i++) {
        const k = readScVal(r);
        const v = readScVal(r);
        const keyStr = Array.isArray(k) ? k.join(':') : String(k);
        obj[keyStr] = v;
      }
      return obj;
    }
    case 18: // SCV_ADDRESS
      return readScAddress(r);
    case 19: { // SCV_CONTRACT_INSTANCE
      const executable = readExecutable(r);
      const hasStorage = r.u32();
      const storage = {};
      if (hasStorage) {
        const len = r.u32();
        for (let i = 0; i < len; i++) {
          const k = readScVal(r);
          const v = readScVal(r);
          const keyStr = Array.isArray(k) ? k.join(':') : String(k);
          storage[keyStr] = v;
        }
      }
      return { executable, storage };
    }
    case 20: // SCV_LEDGER_KEY_CONTRACT_INSTANCE
      return 'LEDGER_KEY_CONTRACT_INSTANCE';
    case 21: // SCV_LEDGER_KEY_NONCE
      return { nonce: r.i64() };
    default:
      throw new Error(`Unsupported ScVal discriminant: ${tag}`);
  }
}

/**
 * Decode a Soroban `getLedgerEntries` base64 `xdr` payload (LedgerEntryData of type CONTRACT_DATA = 6).
 */
export function decodeContractDataEntryXdr(b64) {
  const r = XdrReader.fromBase64(b64);
  const entryType = r.u32();
  if (entryType !== 6) {
    throw new Error(`Expected LedgerEntryType CONTRACT_DATA (6), got ${entryType}`);
  }
  const ext = r.u32(); // ExtensionPoint (v = 0)
  if (ext !== 0) throw new Error(`Unsupported ContractData ext: ${ext}`);
  const contract = readScAddress(r);
  const key = readScVal(r);
  const durability = r.u32(); // 0 = temporary, 1 = persistent
  const val = readScVal(r);
  return { contract, key, durability, val };
}
