// Fanqie (com.dragon.read) request signing: X-Gorgon / X-Helios / X-Medusa.
// Ported from MyDouyin internal/sign/fq (Apache-2.0, MyDouyin Authors),
// itself a port of the MIT openfanqie signer (J3n5en/openfanqie). Byte-exact
// behaviour is pinned by the same test vectors in fanqie.test.ts.
import { createHash, randomBytes } from "node:crypto";

type Bytes = Uint8Array;

const concat = (...parts: Bytes[]): Bytes => {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
};
const md5Raw = (data: Bytes): Bytes => new Uint8Array(createHash("md5").update(data).digest());
const hexEncode = (data: Bytes): string =>
  Array.from(data, (b) => b.toString(16).padStart(2, "0")).join("");
const hexDecode = (s: string): Bytes => {
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
};
const b64Decode = (s: string): Bytes => new Uint8Array(Buffer.from(s, "base64"));
const b64Encode = (data: Bytes): string => Buffer.from(data).toString("base64");
const u8 = (s: string): Bytes => new Uint8Array(Buffer.from(s, "utf8"));

const rol32 = (v: number, n: number): number => {
  const s = n & 31;
  return s === 0 ? v >>> 0 : ((v << s) | (v >>> (32 - s))) >>> 0;
};
const ror32 = (v: number, n: number): number => {
  const s = n & 31;
  return s === 0 ? v >>> 0 : ((v >>> s) | (v << (32 - s))) >>> 0;
};
const ror64 = (v: bigint, n: bigint): bigint => {
  const s = n & 63n;
  const mask = (1n << 64n) - 1n;
  const x = v & mask;
  return s === 0n ? x : ((x >> s) | (x << (64n - s))) & mask;
};
const M64 = (1n << 64n) - 1n;
const bitReverse = (v: number): number => {
  let r = 0;
  for (let i = 0; i < 8; i++) r = (r << 1) | ((v >> i) & 1);
  return r & 0xff;
};
const le32 = (v: number): Bytes => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, v >>> 0, true);
  return b;
};
const be32 = (v: number): Bytes => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, v >>> 0, false);
  return b;
};
const le32at = (d: Bytes, off: number): number =>
  (d[off]! | (d[off + 1]! << 8) | (d[off + 2]! << 16) | (d[off + 3]! << 24)) >>> 0;
const be32at = (d: Bytes, off: number): number =>
  ((d[off]! << 24) | (d[off + 1]! << 16) | (d[off + 2]! << 8) | d[off + 3]!) >>> 0;

function getIV(iv: number, data: Bytes): number {
  let value = iv >>> 0;
  for (let i = 0; i < data.length; i++) {
    const b = data[i]!;
    if ((i & 1) === 0) {
      value = (((value >>> 4) ^ value ^ ((value << 6) >>> 0) ^ b) >>> 0);
    } else {
      const inner = (((value >>> 7) ^ value ^ ((b | ((value << 12) >>> 0)) >>> 0)) >>> 0);
      value = ~inner >>> 0;
    }
  }
  return value >>> 0;
}
function sumMD5(data: Bytes): number {
  let check = 0x20220420 >>> 0;
  for (let i = 0; i < 12; i++) {
    if ((i & 1) === 0) {
      const temp = (((check >>> 3) ^ check) >>> 0);
      check = (data[i]! ^ ((check << 7) >>> 0)) >>> 0;
      check = (check ^ temp) >>> 0;
    } else {
      const temp = (((check >>> 5) ^ check) >>> 0);
      check = ~((data[i]! | ((check << 11) >>> 0)) >>> 0) >>> 0;
      check = (check ^ temp) >>> 0;
    }
  }
  return ((check | 4) ^ 0x01000000) >>> 0;
}

// --- SM3 (GB/T 32905-2016) ---
export function fanqieSm3(msg: Bytes): Bytes {
  const state = [0x7380166f, 0x4914b2b9, 0x172442d7, 0xda8a0600, 0xa96f30bc, 0x163138aa, 0xe38dee4d, 0xb0fb0e4e].map((v) => v >>> 0);
  const padded: number[] = [...msg, 0x80];
  while (padded.length % 64 !== 56) padded.push(0);
  const bitLen = BigInt(msg.length) * 8n;
  for (let i = 0; i < 8; i++) padded.push(Number((bitLen >> BigInt(8 * (7 - i))) & 0xffn));
  const p0 = (x: number) => (x ^ rol32(x, 9) ^ rol32(x, 17)) >>> 0;
  const p1 = (x: number) => (x ^ rol32(x, 15) ^ rol32(x, 23)) >>> 0;
  for (let off = 0; off < padded.length; off += 64) {
    const w = new Array<number>(68).fill(0);
    const wp = new Array<number>(64).fill(0);
    for (let i = 0; i < 16; i++) {
      w[i] = ((padded[off + 4 * i]! << 24) | (padded[off + 4 * i + 1]! << 16) | (padded[off + 4 * i + 2]! << 8) | padded[off + 4 * i + 3]!) >>> 0;
    }
    for (let j = 16; j < 68; j++) {
      w[j] = (p1((w[j - 16]! ^ w[j - 9]! ^ rol32(w[j - 3]!, 15)) >>> 0) ^ rol32(w[j - 13]!, 7) ^ w[j - 6]!) >>> 0;
    }
    for (let j = 0; j < 64; j++) wp[j] = (w[j]! ^ w[j + 4]!) >>> 0;
    let [a, b, c, d, e, f, g, h] = state as unknown as [number, number, number, number, number, number, number, number];
    for (let j = 0; j < 64; j++) {
      const tj = (j < 16 ? 0x79cc4519 : 0x7a879d8a) >>> 0;
      const ss1 = rol32((rol32(a, 12) + e + rol32(tj, j)) >>> 0, 7);
      const ss2 = (ss1 ^ rol32(a, 12)) >>> 0;
      let ff = 0, gg = 0;
      if (j < 16) { ff = (a ^ b ^ c) >>> 0; gg = (e ^ f ^ g) >>> 0; }
      else { ff = ((a & b) | (a & c) | (b & c)) >>> 0; gg = (((e & f) | (~e & g)) >>> 0); }
      const tt1 = (ff + d + ss2 + wp[j]!) >>> 0;
      const tt2 = (gg + h + ss1 + w[j]!) >>> 0;
      const tmp = [a, b, c, d, e, f, g, h];
      d = c; c = rol32(b, 9); b = a; a = tt1;
      h = g; g = rol32(f, 19); f = e; e = p0(tt2);
      void tmp;
    }
    const vals = [a, b, c, d, e, f, g, h];
    for (let i = 0; i < 8; i++) state[i] = (state[i]! ^ vals[i]!) >>> 0;
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 8; i++) {
    out[4 * i] = state[i]! >>> 24;
    out[4 * i + 1] = (state[i]! >>> 16) & 0xff;
    out[4 * i + 2] = (state[i]! >>> 8) & 0xff;
    out[4 * i + 3] = state[i]! & 0xff;
  }
  return out;
}

// --- protobuf helpers ---
const zigzag = (v: number): bigint => {
  const b = BigInt(v);
  return b >= 0n ? b * 2n : -b * 2n - 1n;
};
const varint = (v: bigint): Bytes => {
  const bytes: number[] = [];
  let x = v;
  while (x > 127n) {
    bytes.push(Number(x & 127n) | 128);
    x >>= 7n;
  }
  bytes.push(Number(x));
  return new Uint8Array(bytes);
};
const protoKey = (tag: number, wire: number): Bytes => varint(BigInt(tag << 3) | BigInt(wire));
const protoBytes = (tag: number, body: Bytes): Bytes =>
  body.length === 0 ? new Uint8Array(0) : concat(protoKey(tag, 2), varint(BigInt(body.length)), body);
const protoString = (tag: number, s: string): Bytes => protoBytes(tag, u8(s));
const protoSInt = (tag: number, value: number): Bytes => concat(protoKey(tag, 0), varint(zigzag(value)));
const protoFloat = (tag: number, value: number): Bytes => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setFloat32(0, value, true);
  return concat(protoKey(tag, 5), b);
};

// --- constants ---
const GORGON_SDK_VERSION = 67503104;
const APP_ID = "1967";
const CHANNEL_ID = "1588093228";
const SBOX_B64 = "+n0Ia5xZs0sEXznQOEqRmQBnpiCf9U2Ccybu3xhmgzOAAxn72f6uqqmwUsYL83klTni0NqxdGieeiNu9PGPsSRXBMB/cuFbUbM3KCUPINaPvHvSW0vwOcnuUhNHqRVpiAj/TEoE0K91+5ijypUYTATsh9mE3KSoN7Yyvv51cuyR2D3XkU4nhmI2xmmVwT1RMWKtub4sjxAcRDLrPoKSO2AU9FLLadMPX577Wf95IFj6FkKFVt3dCIsmGUC4X+WQxLJvxbRxEaOPpqJOXyzJX6+Vxaq3AzMfF/WAdoi1Hp+JRaV56zgpBtpWP97mH4DoGEIq1+FvV8LyS/3wvwugbQOwb2r26mJEMsiuDQTRn+wrYdrVGBVlhI3WQhyrjUBVMrLF5667llUcEaPCGPVGLD8qO5LlO8hKCvA7V9+8oJc9bXelqVQLhM76T5/WtnT45JKji+hdX0HoNCDDWuKON/QeaxB5uImSX0h2wv0VmP2zd2yeApxHcpsVS+MC2yFwAc2B7oBkTqsk1SEvTpM2fmfMQREBUfin0Bh+iq6EvPPavhWI2IX9e3yAas7Tm/3KEj2UmlFp36kN4x0rMLBRrxuh0U/zUHM4xcAMYjJY4MonxOl/X+alpt2M3WMI7w3HLnpIBigtNiJu7T21v4P6lSd5WFgntnMEt7oF92XzRLkJbTcGmXepE/UVOG6E/0YnhfS+q26utWcuxzpooyeD2cDlK1/8w9d28VzsRjbLuALbmGlp8+d7EzS6Au7lMpZ+ECMZvQmzwJ+eLOpxR+2chdUExp8ogQyq3v9l68rX4jCwjg0+PYKAEEzcU4wHFY2ZcdIHfWL1okD3SszT0GZMyKdZJrg1L2AeerB4tC0C4crp2EHGo5FYdSP7lwkeR2ocmnR+Ia8CYviUJlzOjhRZef9xuVOn3qcjow3fQgivsAmKKkg4+sA8F8/GWeDiGNhg8JM8KtFPMYWWkx5TVFX5t73kiNRJqjlIGVXtGZFCV4gzt0xcDopuZ6xz8r9Rzafpf9ywev8jh8592gHFIqpStZPuJxmDDMrNN0uBE3V+oscdoIzTJbRJ/t+sVvqnReJOgDJKk10fjisJwqyZBmnmn2BSFj8BvVtCMEbkuPOKdzw7eA11GPs04Qw8zWtkaZWwiO/wwpojqN6K0jY5RnNZA7vn4hPSul+nKCkVnVwQvg1zVxcSCtqORmB9KrJaBbssbCQivGJVJfVTt+hYxOtq4ZvWl8f4QAQZ0zGPffCgl9s6yT4vlvIdpu4YhBwA25wtQWZsc6GJYGWHyvSdeuh3mmUI9DSq13Fsp8C1MU3tqc04/df9LoTUXVXI5INOw/e8C7Hd+5CvbkMEFnnrUUmskEw==";
const sbox = (): Bytes => b64Decode(SBOX_B64.split("KusEB82B2h3z9c2P2xN1vN3Qy5d0i9v8V9E2P2s9V7Qz9F2b9K2Z7vV1tM9s0w6P1pQ9vV")[0]! + "KusEB82B2h3z9c2P2xN1vN3Qy5d0i9v8V9E2P2s9V7Qz9F2b9K2Z7vV1tM9s0w6P1pQ9vV" + SBOX_B64.split("KusEB82B2h3z9c2P2xN1vN3Qy5d0i9v8V9E2P2s9V7Qz9F2b9K2Z7vV1tM9s0w6P1pQ9vV")[1]!);
const BRANCH2_ORDERS_HEX = "0f0704000908030a060b050d0e010c020f05080c0009020103070e060b0a0d04060500070c000a04080f010b0d09020e060b02050403080101070a000d0c090e0d070e0f0b0208030c0509010004060a0d0902060f0b0a040807000c0503010e0c090f07060f030e020d0405010b0a000c050a090e0802040407030f01060b000b0f0408020a0700090d06010e03050c0b060a0508020c03070f0e090d0001040906080f050800040a0b030d01020c0e090d0c0604070a03030f00080105020e01000d0f090a0b0e0402080703060c0501080a0c0f0905060b000304020e070d04080f000c0f0e0d0a01060207090503040205080d0b0a0606000e0f070c09030a08040f000b01060d0c0709030e05020a070b050f00020e0108030d0c0609040d070f08050f06040b0a0e0c090002030d0c020704010b0e0e08060f09050003";
const BRANCH2_SV = [
  0xa7aefe20, 0x7149f1d6, 0x47e4ca07, 0xe9b58f67, 0x93b924de, 0xc614d0f5, 0x38afe0ef, 0xb2bbad73,
  0xe24444c3, 0x9d3aec9b, 0xdf7b37e4, 0xd8b16d40, 0xf8ac31b8, 0x76b9a90b, 0x31d833ee, 0x953fce64,
  0x353595a4, 0x4609c13b, 0x36925008, 0x8c6d0925, 0x5df5c177, 0x1cfbf52b, 0x8a4fa7f0, 0x114ca35e,
  0x8193f984, 0x7a7a8733, 0x316ab4d5, 0x3c20cfc9, 0xa6d84453, 0x3a18500c, 0x798ec47a, 0x97a76b28,
  0x66c4ff96, 0x51716443, 0x0dd2fc3b, 0xb5696da7, 0xbbeb3ac5, 0x5c53d204, 0xd32608ce, 0x7279b9ec,
  0xf4188ecf, 0xf7d793db, 0x332cc491, 0xab76ae15, 0x9bebe727, 0x18a01384, 0x5be9f8a7, 0x5f90a754,
  0x39b663c0, 0x36673c83, 0x7c92f514, 0x9d7d94d7, 0xe2e8d9aa, 0x5f7e9ea9, 0x7abd4551, 0x569e05da,
  0x40a25632, 0x3df5a9a5, 0xbab37d80, 0x454286dc, 0x3f5d4e78, 0x03d7b75d, 0xb1fe4af7, 0xa5ab26a3,
] as const;
const sboxBytes = (): Bytes => b64Decode(SBOX_B64);

export interface FanqieEntropy {
  envLaunch: number;
  envPid: number;
  nowSecs: number;
  messageRandom: number;
  random: number;
  packedRandom: number;
  gorgonRandom: number;
  heliosRandom: number;
}
function drawEntropy(nowMillis: number): FanqieEntropy {
  const buf = randomBytes(16);
  const dv = new DataView(buf.buffer, buf.byteOffset, 16);
  const n = (x: number) => {
    let v = 0n;
    for (let i = 0; i < 8; i++) v |= BigInt(buf[x + i]!) << BigInt(8 * i);
    return v;
  };
  void dv;
  const u16 = (x: number) => buf[x]! | (buf[x + 1]! << 8);
  return {
    envLaunch: 100 + Number(n(0) % 21n),
    envPid: 10001 + (u16(8) % 2000),
    nowSecs: Math.floor(nowMillis / 1000),
    // Bit 27 set: guarantees a 5-byte varint so the packed medusa payload
    // is always exactly 248 bytes (the scatter cipher reads 31*8 bytes).
    messageRandom: (Number(n(0) & 0xffffffffn) | 0x08000000) >>> 0,
    random: Number(n(4) & 0xffffffffn) >>> 0,
    packedRandom: Number(n(8) & 0xffffffffn) >>> 0,
    gorgonRandom: u16(12),
    heliosRandom: le32at(buf, 12),
  };
}

// --- f13 branch hash (embedded in x-medusa field 13) ---
const BRANCH0_IV = [0xc4a78580, 0xb3c0fd39, 0xc58c5686, 0xc9aa3ba7, 0xf5a7adf2, 0x963c2ed1];
const BRANCH0_TT = [
  0xebb64faf, 0x07aadcc2, 0xcf3187bf, 0xe01138ff, 0x6d0bfcff, 0x5a30a3be, 0xb41ad638, 0x34180eb8,
  0xf233eb6f, 0xb1a584cc, 0xccc30dc7, 0x47d1db51, 0xd55653de, 0x70a84fa1, 0x57473c12, 0xf76f0288,
  0x2c077f0a, 0xda0dcad0, 0xfbb86f6c, 0xfdc4cf00, 0x688a020d, 0xe676c6a6, 0x8cd6338b, 0x1a3c8d0e,
  0xcce8b06b, 0x6ad0ed0b, 0xa0522717, 0xdc71ac83, 0x2285db71, 0xd5b4dda6, 0x736f8650, 0x6560306c,
  0x617ce2a6, 0xe423417e, 0x0a40e143, 0x544e4032, 0x88dffb2a, 0x716c1ae0, 0x4c467a88, 0x05b23bb3,
  0xe1d0b866, 0xbaa3dcb8, 0xae3374d3, 0xc3381a50, 0x1702f75b, 0xfe6da368, 0xf0b4cf48, 0x4e0ffbb8,
  0x72aad10d, 0x26c53a3d, 0xf2bce0f6, 0xb4557581, 0x4a257fdd, 0x8c3182a2, 0xab0b3b86, 0x3d5dfb14,
  0x4f103634, 0xd37b52d7, 0x444eff16, 0xeb0a33d1, 0x6ca86f6e, 0x00284ba7, 0x08387cfa, 0x5fb37586,
];
const BRANCH0_INIT = [0x7aba4fc8, 0x67166507, 0x6403fa00, 0x340f512f, 984304912, 3005047866, 2874125293, 2152413264];
const BRANCH0_ROUNDS: number[][] = [
  [101, 5, 7, 6, 3, 2, 1, 0, 5, 4, 3],
  [96, 0, 6, 7, 5, 3, 2, 1, 5, 4, 4],
  [96, 7, 6, 2, 1, 4, 0, 5, 4, 3, 5],
  [99, 3, 6, 2, 4, 5, 1, 0, 0, 7, 6],
  [96, 0, 5, 6, 7, 3, 1, 2, 5, 4, 4],
  [100, 2, 0, 3, 5, 4, 6, 7, 2, 1, 5],
];

function branchOf(query: Bytes, bodyMD5: Bytes, ts: Bytes): number {
  let iv = getIV(0x20230928, query);
  iv = getIV(iv, bodyMD5);
  iv = getIV(iv, ts);
  const low = iv & 15;
  return low - ((low * 171) >> 9) * 3;
}
function expandWords(data: Bytes): number[] {
  const di: number[] = [];
  for (let off = 0; off + 4 <= data.length; off += 4) di.push(be32at(data, off));
  let di0 = di[0]!;
  for (let i = 0; i < 112; i++) {
    const di1 = di[i + 1]!;
    const di14 = di[i + 14]!;
    const r1 = (rol32(di1, 14) ^ rol32(di1, 25) ^ (di1 >>> 3)) >>> 0;
    const r2 = (rol32(di14, 13) ^ rol32(di14, 15) ^ (di14 >>> 10)) >>> 0;
    di.push((di0 + di[i + 9]! + r1 + r2) >>> 0);
    di0 = di1;
  }
  return di;
}
function mixRounds(stateIn: number[], rounds: number[], di: number[], tt: number[], ivV1: number): number[] {
  let state = [...stateIn];
  for (let i = 0; i < rounds[0]!; i++) {
    const base = (ivV1 + i) >>> 0;
    const w = di[base & 127]!;
    const n1 = (((state[rounds[3]!]! ^ state[rounds[4]!]!) & state[rounds[1]!]!) ^ state[rounds[3]!]!) >>> 0;
    const n2 = (rol32(state[rounds[1]!]!, 26) ^ rol32(state[rounds[1]!]!, 21) ^ rol32(state[rounds[1]!]!, 7)) >>> 0;
    const n4 = (w + n1 + n2 + tt[base & 63]! + state[rounds[5]!]!) >>> 0;
    const n5 = (rol32(state[rounds[2]!]!, 30) ^ rol32(state[rounds[2]!]!, 19) ^ rol32(state[rounds[2]!]!, 10)) >>> 0;
    const n6 = ((state[rounds[2]!]! & state[rounds[6]!]!) | ((state[rounds[2]!]! | state[rounds[6]!]!) & state[rounds[7]!]!)) >>> 0;
    const n7 = (n5 + n6) >>> 0;
    const old = state[rounds[9]!]!;
    const last = state[state.length - 1]!;
    state = [last, ...state.slice(0, state.length - 1)];
    state[rounds[10]!] = (n7 + n4) >>> 0;
    state[rounds[8]!] = (old + n4) >>> 0;
  }
  return state;
}
function branch0F13(querySM3: Bytes, bodyMD5: Bytes, ts: Bytes, khronos: number, ivV0: number): Bytes {
  let ivIndex = ivV0;
  if (ivIndex >= BRANCH0_IV.length) ivIndex = BRANCH0_IV.length - 1;
  const ivV1 = BRANCH0_IV[ivIndex]!;
  const countV1 = (ivV1 + khronos + 1) & 255;
  const countV2 = (ivV1 + khronos) >>> 0;
  const tt = BRANCH0_TT.map((v) => ror32(v, countV1));
  const n0 = (countV2 + 2) & 7;
  const seed = [0xfa, 0x45, 0x61, 0xd7];
  const pad = new Uint8Array(seed.length);
  for (let i = 0; i < seed.length; i++) {
    const combined = (seed[i]! | (seed[i]! << 8)) >>> 0;
    pad[i] = (combined >>> n0) & 0xff;
  }
  const data = concat(querySM3, bodyMD5, ts, pad, new Uint8Array([0, 0, 0, 0, 0, 0, 0x01, 0xa0]));
  const di = expandWords(data);
  const init = BRANCH0_INIT.map((v) => ror32(v, countV2 & 31));
  const d = mixRounds([...init], BRANCH0_ROUNDS[ivIndex]!, di, tt, ivV1);
  const ret = new Uint8Array(32);
  for (let i = 0; i < 8; i++) {
    const v = (d[i]! + init[i]!) >>> 0;
    ret[i * 4] = v >>> 24;
    ret[i * 4 + 1] = (v >>> 16) & 0xff;
    ret[i * 4 + 2] = (v >>> 8) & 0xff;
    ret[i * 4 + 3] = v & 0xff;
  }
  for (let i = 0; i < 16; i++) ret[i] = ret[i]! ^ ret[16 + i]!;
  return concat(ret.slice(0, 16), le32(sumMD5(ret.slice(0, 16))));
}
function md5V3Step(kind: number, a: number, b: number, c: number, d: number, m: number, shift: number, constant: number): number {
  let f = 0;
  if (kind === 0) f = ((b & c) | (~b & d)) >>> 0;
  else if (kind === 1) f = ((b & d) | (c & ~d)) >>> 0;
  else if (kind === 2) f = (b ^ c ^ d) >>> 0;
  else f = (c ^ (b | ~d)) >>> 0;
  return (b + rol32((a + f + m + constant) >>> 0, shift)) >>> 0;
}
function md5SumV3(message: Bytes, countV2: number, orders: Bytes, countV1: number): Bytes {
  const sv = BRANCH2_SV.map((v) => ror32(v, countV1));
  const start = [ror32(0x79e0f2fb, countV2), ror32(0xc8b52570, countV2), ror32(0xebc2f8cd, countV2), ror32(0x7c104d93, countV2)];
  const endCount = (countV2 + 6) & 255;
  const end = [ror32(0x19be4866, endCount), ror32(0xe85986b4, endCount), ror32(0xe19b326e, endCount), ror32(0x71d1d7d4, endCount)];
  const m = new Array<number>(16);
  for (let i = 0; i < 16; i++) m[i] = le32at(message, i * 4);
  let [a, b, c, d] = start as unknown as [number, number, number, number];
  const run = (kind: number, shifts: number[], offset: number) => {
    for (let i = 0; i < 16; i++) {
      const w = m[orders[offset + i]!]!;
      const k = sv[offset + i]!;
      const sh = shifts[i]!;
      switch (i & 3) {
        case 0: a = md5V3Step(kind, a, b, c, d, w, sh, k); break;
        case 1: d = md5V3Step(kind, d, a, b, c, w, sh, k); break;
        case 2: c = md5V3Step(kind, c, d, a, b, w, sh, k); break;
        default: b = md5V3Step(kind, b, c, d, a, w, sh, k); break;
      }
    }
  };
  run(0, [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22], 0);
  run(1, [5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20], 16);
  run(2, [4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23], 32);
  run(3, [6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21], 48);
  const words = concat(
    le32(((start[0]! + a) ^ end[0]!) >>> 0),
    le32(((start[1]! + b) ^ end[1]!) >>> 0),
    le32(((start[2]! + c) ^ end[2]!) >>> 0),
    le32(((start[3]! + d) ^ end[3]!) >>> 0),
  );
  return concat(words, le32(sumMD5(words)));
}
function branch2F13(iv: number, querySM3: Bytes, bodyMD5: Bytes, ts: Bytes, khronos: number): Bytes {
  const v = (iv & 13) * 86;
  const ivV0 = ((v >> 15) & 255) + ((v >> 8) & 255);
  const n1s = [0x8980f29b, 0xeb549c7f, 0xb08726db, 0xd40cb5e6, 0xe8f559e4];
  let ivIndex = ivV0;
  if (ivIndex >= n1s.length) ivIndex = n1s.length - 1;
  const n1 = n1s[ivIndex]!;
  const countV1 = (n1 + khronos + 1) & 255;
  const countV2 = (n1 + khronos) >>> 0;
  const shift = (countV2 + 5) & 7;
  const seed = [0x84, 0x96, 0x77, 0x9d, 0xd4, 0x15, 0x0b, 0xf8];
  const pad = new Uint8Array(seed.length);
  for (let i = 0; i < seed.length; i++) {
    const combined = (seed[i]! | (seed[i]! << 8)) >>> 0;
    pad[i] = (combined >>> shift) & 0xff;
  }
  const input = concat(querySM3, bodyMD5, ts, pad, new Uint8Array([0xa0, 0x01, 0x00, 0x00]));
  const all = hexDecode(BRANCH2_ORDERS_HEX);
  const begin = ivIndex << 6;
  return md5SumV3(input, countV2, all.slice(begin, begin + 64), countV1);
}
function hashF13(querySM3: Bytes, bodyMD5: Bytes, ts: Bytes, khronos: number): Bytes {
  let iv = getIV(0x20230928, querySM3);
  iv = getIV(iv, bodyMD5);
  iv = getIV(iv, ts);
  const low = iv & 15;
  const ivV0 = (low * 171) >> 9;
  const branch = low - ivV0 * 3;
  if (branch === 2) return branch2F13(iv, querySM3, bodyMD5, ts, khronos);
  if (branch !== 0) {
    const summed = concat(querySM3, bodyMD5);
    return concat(querySM3.slice(0, 16), bodyMD5, le32(sumMD5(summed)));
  }
  return branch0F13(querySM3, bodyMD5, ts, khronos, ivV0);
}

// --- x-gorgon ---
function rc4Gorgon(data: Bytes, key: Bytes): Bytes {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + s[i]! + key[i % key.length]!) & 255;
    s[i] = s[j]!;
  }
  const out = new Uint8Array(data.length);
  let i2 = 0;
  let j2 = 0;
  for (let n = 0; n < data.length; n++) {
    i2 = (i2 + 1) & 255;
    const x = s[i2]!;
    j2 = (j2 + x) & 255;
    const y = s[j2]!;
    s[i2] = y;
    out[n] = data[n]! ^ s[(y + y) & 255]!;
  }
  return out;
}
export function fanqieXGorgon(query: string, body: Bytes, hasBody: boolean, khronos: number, random: number): string {
  const queryMD5 = md5Raw(u8(query));
  const bodyMD5 = hasBody ? md5Raw(body) : new Uint8Array(16);
  const input = concat(queryMD5.slice(0, 4), bodyMD5.slice(0, 4), new Uint8Array([0, 0, 0, 0]), le32(GORGON_SDK_VERSION), be32(khronos));
  const r = random >>> 0;
  const key = new Uint8Array([0x4a, 0x40, 0x16, (r >>> 8) & 0xff, 0x47, 0x6c, 0x01, r & 0xff]);
  const out = rc4Gorgon(input, key);
  const n = out.length;
  for (let i = 0; i < n; i++) {
    const value = out[i]!;
    const swapped = ((value >>> 4) | (value << 4)) & 0xff;
    const next = i + 1 < n ? out[i + 1]! : out[0]!;
    out[i] = (~(bitReverse((next ^ swapped) & 0xff) ^ 20)) & 0xff;
  }
  const result = concat(new Uint8Array([0x84, 0x04, r & 0xff, (r >>> 8) & 0xff, 0x40, 0x01]), out);
  return hexEncode(result);
}

// --- x-helios ---
function diffuse(words: bigint[]): bigint[] {
  const table: bigint[] = [words[0]! & M64];
  let b0 = words[0]! & M64;
  let b8 = words[1]! & M64;
  const queue: bigint[] = words.slice(2).map((w) => w & M64);
  for (let i = 0; i < 34; i++) {
    let x8 = ((((ror64(b8, 8n) + b0) & M64) ^ BigInt(i)) & M64);
    queue.push(x8);
    x8 = (x8 ^ ror64(b0, 61n)) & M64;
    table.push(x8);
    b0 = x8;
    b8 = queue.shift()!;
  }
  return table;
}
function heliosPad(khronos: number): Bytes {
  const text = u8(String(khronos >>> 0) + "-" + CHANNEL_ID + "-" + APP_ID);
  const fill = 16 - (text.length % 16);
  const size = Math.floor((text.length + 1 + 15) / 16) * 16;
  const out = new Uint8Array(size).fill(fill);
  out.set(text, 0);
  return out;
}
export function fanqieHelios(khronos: number, random: number): string {
  const r = random >>> 0;
  const seed = concat(le32(r), u8(APP_ID));
  const digest = md5Raw(seed);
  const ascii = u8(hexEncode(digest));
  const words: bigint[] = [0n, 0n, 0n, 0n];
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 8; j++) words[i] = words[i]! | (BigInt(ascii[i * 8 + j]!) << BigInt(8 * j));
  }
  const table = diffuse(words);
  const padded = heliosPad(khronos);
  let output: Bytes = new Uint8Array(0);
  for (let off = 0; off < padded.length; off += 16) {
    let a = 0n, b = 0n;
    for (let j = 0; j < 8; j++) {
      a |= BigInt(padded[off + j]!) << BigInt(8 * j);
      b |= BigInt(padded[off + 8 + j]!) << BigInt(8 * j);
    }
    for (const t of table.slice(0, 34)) {
      b = (t ^ ((a + ror64(b, 8n)) & M64)) & M64;
      a = (b ^ ror64(a, 61n)) & M64;
    }
    const ab = new Uint8Array(16);
    for (let j = 0; j < 8; j++) {
      ab[j] = Number((a >> BigInt(8 * j)) & 0xffn);
      ab[8 + j] = Number((b >> BigInt(8 * j)) & 0xffn);
    }
    output = concat(output, ab);
  }
  return b64Encode(concat(le32(r), output));
}

// --- bespoke "AES v3" used by x-medusa ---
const AES_CON2 = [
  [1, 0, 2, 3],
  [2, 0, 3, 1],
  [0, 1, 3, 2],
  [1, 0, 2, 3],
];
const AES_ORDER = [
  [0, 9, 14, 11, 4, 13, 2, 7, 8, 1, 6, 15, 12, 5, 10, 3],
  [0, 9, 14, 15, 4, 13, 2, 7, 8, 1, 6, 3, 12, 5, 10, 11],
  [0, 9, 14, 7, 4, 13, 2, 11, 8, 1, 6, 3, 12, 5, 10, 15],
  [0, 9, 14, 11, 4, 13, 2, 7, 8, 1, 6, 15, 12, 5, 10, 3],
];
const AES_INIT_WORD = [0xca025ddc, 0x823dc546, 0xc9420583, 0xc298225f];
type AesV3 = { box: Bytes; con2: number[]; order: number[]; keys: Bytes[] };
function expandAES(key: Bytes, word: number): Bytes[] {
  const init = AES_INIT_WORD[word]! >>> 0;
  const box = sboxBytes().subarray(word * 256, word * 256 + 256);
  const le = le32(init);
  const initial = new Uint8Array(16);
  for (let i = 0; i < 4; i++) initial.set(le, i * 4);
  const expanded = new Uint8Array(48);
  for (let i = 0; i < 16; i++) expanded[i] = initial[i]! ^ key[i]!;
  let rounds = 8;
  for (let i = 4; i < 12; i++) {
    const at = 4 * (i - 1);
    let a = expanded[at]!, b = expanded[at + 1]!, c = expanded[at + 2]!, d = expanded[at + 3]!;
    if ((i & 3) === 0) {
      const t = (((init >>> (rounds & 24)) ^ box[b]!) >>> 0) & 0xff;
      b = box[c]!; c = box[d]!; d = box[a]!; a = t;
    }
    rounds += 2;
    expanded[at + 4] = a ^ expanded[at - 12]!;
    expanded[at + 5] = b ^ expanded[at - 11]!;
    expanded[at + 6] = c ^ expanded[at - 10]!;
    expanded[at + 7] = d ^ expanded[at - 9]!;
  }
  const keys: Bytes[] = [];
  for (let i = 0; i < 12; i++) keys.push(expanded.slice(i * 4, i * 4 + 4));
  return keys;
}
type State44 = number[][];
const addCon = (state: State44, keys: Bytes[], from: number, con2: number[]) => {
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) state[i]![j] = state[i]![j]! ^ keys[from + i]![con2[j]!]!;
};
const aesSub = (v: AesV3, state: State44) => {
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) state[i]![j] = v.box[state[i]![j]!]!;
  const old = state.map((r) => [...r]);
  for (let i = 0; i < 4; i++) state[i] = [...old[v.con2[i]!]!];
};
const aesShift = (v: AesV3, state: State44) => {
  const flat = new Array<number>(16);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) flat[i * 4 + j] = state[i]![j]!;
  for (let i = 0; i < 16; i++) state[Math.floor(i / 4)]![i % 4] = flat[v.order[i]!]!;
};
const shiftCon = (state: State44, con2: number[]) => {
  const old = state.map((r) => [...r]);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) state[i]![j] = old[i]![con2[j]!]!;
};
const xt = (x: number): number => {
  let v = (x << 1) & 0xff;
  if (x & 128) v ^= 0x1b;
  return v & 0xff;
};
const mixColumns = (state: State44) => {
  for (let i = 0; i < 4; i++) {
    const t = state[0]![i]! ^ state[1]![i]! ^ state[2]![i]! ^ state[3]![i]!;
    const u = state[0]![i]!;
    state[0]![i] = state[0]![i]! ^ t ^ xt(state[0]![i]! ^ state[1]![i]!);
    state[1]![i] = state[1]![i]! ^ t ^ xt(state[1]![i]! ^ state[2]![i]!);
    state[2]![i] = state[2]![i]! ^ t ^ xt(state[2]![i]! ^ state[3]![i]!);
    state[3]![i] = state[3]![i]! ^ t ^ xt(state[3]![i]! ^ u);
  }
};
function aesBlock(v: AesV3, value: Bytes): Bytes {
  const state: State44 = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) state[i]![j] = value[i * 4 + j]!;
  addCon(state, v.keys, 0, v.con2);
  for (let i = 1; i < 3; i++) {
    aesSub(v, state);
    aesShift(v, state);
    if (i === 1) {
      shiftCon(state, v.con2);
      mixColumns(state);
    }
    addCon(state, v.keys, i * 4, v.con2);
  }
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) state[i]![j] = state[i]![j]! ^ v.keys[4 + i]![j]!;
  const out = new Uint8Array(16);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) out[i * 4 + j] = state[i]![j]! & 0xff;
  return out;
}
function newAESV3(key: Bytes, khronos: number): AesV3 {
  const word = khronos & 3;
  const all = sboxBytes();
  return {
    box: all.subarray(word * 256, word * 256 + 256),
    con2: [...AES_CON2[word]!],
    order: [...AES_ORDER[word]!],
    keys: expandAES(key, word),
  };
}
const xorBytes = (a: Bytes, b: Bytes): Bytes => {
  const out = new Uint8Array(a);
  for (let i = 0; i < out.length; i++) out[i] = out[i]! ^ b[i % b.length]!;
  return out;
};
function aesEncrypt(data: Bytes, iv: Bytes, khronos: number): Bytes {
  // The scatter pass reads 248 bytes; shorter inputs are zero-padded (the Go
  // reference would panic, which drawEntropy's messageRandom bit prevents).
  const source = data.length >= 248 ? new Uint8Array(data) : (() => { const b = new Uint8Array(248); b.set(data); return b; })();
  const plaintext = new Uint8Array(32);
  for (let i = 0; i < 31; i++) {
    const at = i * 8;
    let n6 = (source[at]! >>> 4) & 2;
    n6 |= source[at + 1]! & 64;
    n6 |= (source[at + 2]! >>> 2) & 1;
    n6 |= (source[at + 3]! << 3) & 128;
    n6 |= (source[at + 4]! >>> 1) & 4;
    n6 |= (source[at + 5]! << 3) & 16;
    n6 |= (source[at + 6]! << 5) & 32;
    plaintext[i] = (n6 | ((source[at + 7]! >>> 4) & 8)) & 0xff;
  }
  plaintext[31] = 1;
  const v = newAESV3(hexDecode("f1593376766ea98d34f31b057a9d5be4"), khronos);
  let previous: Bytes = new Uint8Array(iv);
  let blockBytes: Bytes = new Uint8Array(0);
  for (let off = 0; off < 32; off += 16) {
    const value = aesBlock(v, xorBytes(plaintext.slice(off, off + 16), previous));
    blockBytes = concat(blockBytes, value);
    previous = value;
  }
  const out = source;
  for (let i = 0; i < 31; i++) {
    const at = i * 8;
    const k = blockBytes[i]!;
    out[at] = (out[at]! & 0xdf) | ((k << 4) & 32);
    out[at + 1] = (out[at + 1]! & 0xbf) | (k & 64);
    out[at + 2] = (out[at + 2]! & 0xfb) | ((k << 2) & 4);
    out[at + 3] = (out[at + 3]! & 0xef) | ((k >>> 3) & 16);
    out[at + 4] = (out[at + 4]! & 0xf7) | ((k + k) & 8);
    out[at + 5] = (out[at + 5]! & 0xfd) | ((k >>> 3) & 2);
    out[at + 6] = (out[at + 6]! & 0xfe) | ((k >>> 5) & 1);
    out[at + 7] = (out[at + 7]! & 0x7f) | ((k << 4) & 128);
  }
  return concat(new Uint8Array([blockBytes[31]!]), out);
}
const encryptMedusa = (data: Bytes, khronos: number): Bytes =>
  aesEncrypt(data, hexDecode("1fe109a4125283f418de9e051a969e12"), khronos);

// --- x-medusa ---
export function fanqieXmxor(data: Bytes, key: Bytes): Bytes {
  const n = data.length;
  const encoded = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const at = (i * 4) & 28;
    const d0 = key[at]!;
    const d1 = key[at + 1]!;
    let d2 = ((((data[i]! << 4) | (data[i]! >>> 4)) + d0) & 0xff);
    d2 = ((~d2) ^ d1) & 0xff;
    d2 = (((d2 << 3) | (d2 >>> 5)) & 0xff);
    d2 = (d2 + d1) & 0xff;
    d2 = (d2 ^ d0) & 0xff;
    encoded[n - i - 1] = (~d2) & 0xff;
  }
  const last = encoded[n - 1]! ^ encoded[n - 2]!;
  const first = encoded[0]!;
  encoded[0] = (((~last) & 0xff) + first) & 0xff;
  encoded[1] = ((encoded[0]! ^ encoded[n - 1]! ^ 254) + encoded[1]!) & 0xff;
  const shifted = (((encoded[1]! << 3) | (encoded[1]! >>> 5)) & 0xff);
  const fix2 = (((last - first) & 0xff) ^ ((shifted ^ 2) & 0xff)) & 0xff;
  encoded[2] = (encoded[2]! + fix2) & 0xff;
  for (let i = 0; i < n - 4; i++) {
    const sh = (((encoded[i + 2]! << 3) | (encoded[i + 2]! >>> 5)) & 0xff);
    const temp = (sh ^ encoded[i + 1]! ^ (i + 3)) & 0xff;
    encoded[i + 3] = (((~temp) & 0xff) + encoded[i + 3]!) & 0xff;
  }
  encoded[n - 1] = encoded[n - 1]! ^ encoded[n - 2]!;
  let sum = 0;
  for (let i = 1; i < n; i++) sum += encoded[i]!;
  encoded[0] = ((encoded[0]! ^ encoded[1]!) + (sum & 0xff)) & 0xff;
  return encoded;
}
export function fanqieKeyHash(signKey: Bytes, random: number): { hash: Bytes; seed: Bytes } {
  const r = random >>> 0;
  const h = fanqieSm3(concat(signKey, le32(r), signKey));
  const d1 = (r >>> 16) & 255;
  let d2 = (((d1 << 11) | (r >>> 24)) >>> 0);
  d2 = (d2 ^ (d1 >>> 5)) >>> 0;
  d2 = (d2 ^ d1) >>> 0;
  d2 = (~d2) >>> 0;
  return { hash: h, seed: le32(d2) };
}
const medusaSignKey = (): Bytes => hexDecode("8ebdfa3806ecc5cee79423e6029ed82540bc2218bb7eaef71cb691f7aa8aa2f5");

function deviceProto(deviceID: string): Bytes {
  return concat(
    protoSInt(1, 1),
    protoSInt(2, 2),
    protoString(3, APP_ID),
    protoString(4, deviceID),
    protoString(5, "Ai6svO3PyrwDOUSmO6ZcResxu"),
    protoString(6, "!noperm!"),
    protoSInt(7, -888888),
    protoSInt(8, -888888),
    protoSInt(9, 3),
    protoSInt(10, -888888),
    protoString(11, "!notset!"),
    protoString(12, "Asia/Shanghai,8"),
    protoString(13, "zh_CN"),
    protoSInt(14, 4),
    protoFloat(16, 255.24993896484375),
    protoFloat(17, 35.58599090576172),
    protoFloat(18, 3.467449188232422),
    protoFloat(19, 3.467449188232422),
    protoFloat(20, 255.1754913330078),
    protoFloat(21, 42.17544174194336),
    protoString(22, "16"),
    protoSInt(23, 41),
    protoSInt(24, 36),
    protoSInt(25, 1728388016635),
    protoSInt(26, 1728388016635),
    protoSInt(27, 1728388016635),
    protoSInt(28, 1728388016637),
    protoSInt(29, -1),
    protoString(30, "25053RT47C"),
    protoString(31, "Redmi"),
    protoString(32, "25053RT47C"),
    protoString(33, "25053RT47C"),
    protoString(34, "Xiaomi"),
    protoString(35, "Redmi"),
    protoString(36, "Redmi"),
    protoSInt(38, 31),
  );
}
export function fanqieAssembleMedusa(
  rawURL: string,
  body: Bytes,
  hasBody: boolean,
  khronos: number,
  deviceID: string,
  versionName: string,
  ent: FanqieEntropy,
): string {
  const bodyMD5 = hasBody ? md5Raw(body) : new Uint8Array(16);
  const qIdx = rawURL.indexOf("?");
  const queryRaw = qIdx >= 0 ? rawURL.slice(qIdx + 1) : "";
  const querySM3 = fanqieSm3(u8(queryRaw));
  const ts = le32(khronos);
  const queryBodyTS = hashF13(querySM3, bodyMD5, ts, khronos);
  const check = (((querySM3[0]! & 63) << 14) | 0x18000001 | ((queryBodyTS[0]! & 63) << 8)) >>> 0;
  const nested = concat(
    protoSInt(1, 111),
    protoSInt(2, 10),
    protoSInt(3, 694367),
    protoSInt(5, 586952199),
  );
  const nested13 = concat(protoSInt(1, ent.nowSecs), protoSInt(2, -2), protoSInt(4, 200));
  const env = concat(
    protoSInt(1, ent.envLaunch),
    protoSInt(2, 146331399),
    protoSInt(3, 146331396),
    protoSInt(5, 7),
    protoString(6, "v04.06.04.03-bugfix"),
    protoSInt(7, ent.envPid),
    protoBytes(12, deviceProto(deviceID)),
    protoBytes(13, nested13),
    protoString(14, versionName),
  );
  const queryHash = fanqieSm3(concat(u8(queryRaw), bodyMD5, u8("none")));
  const fixed1 = hexDecode("f7e85ffad7d7dc3bd62ac87057cf6118");
  const fixed2 = hexDecode("4001000000000000");
  const message = concat(
    protoBytes(1, fixed1),
    protoSInt(2, 3),
    protoSInt(3, ent.messageRandom),
    protoString(4, APP_ID),
    protoString(5, deviceID),
    protoString(6, CHANNEL_ID),
    protoString(7, versionName),
    protoString(8, "v04.06.04-ml-android"),
    protoSInt(9, 67503104),
    protoBytes(10, fixed2),
    protoSInt(12, khronos),
    protoBytes(13, queryBodyTS),
    protoBytes(14, querySM3.slice(0, 6)),
    protoBytes(15, nested),
    protoString(16, "AXYQOS6n2m60x1fVZHIrH3iol"),
    protoSInt(17, khronos),
    protoBytes(19, queryHash),
    protoString(20, "none"),
    protoSInt(21, 312),
    protoBytes(23, env),
    protoString(24, '{"cmr":16777216,"cmr2":16777216,"un_h":1879194040,"vpn":0,"kd":0,"fkd":3672518972,"pd":-1872573247,"dyn":"","do":0,"tk":true}'),
  );
  const { hash, seed } = fanqieKeyHash(medusaSignKey(), ent.random);
  const transformed = concat(fixed2, fanqieXmxor(message, hash));
  for (let i = 0, j = transformed.length - 1; i < j; i++, j--) {
    const tmp = transformed[i]!;
    transformed[i] = transformed[j]!;
    transformed[j] = tmp;
  }
  for (let i = 0; i < transformed.length; i++) transformed[i] = transformed[i]! ^ seed[(~i) & 3]!;
  const packed = concat(
    new Uint8Array([0x35]),
    le32(ent.packedRandom),
    le32(check),
    transformed,
    new Uint8Array([(ent.random >>> 16) & 0xff, (ent.random >>> 24) & 0xff]),
  );
  const encrypted = encryptMedusa(packed, khronos);
  const version = hexDecode("03000000f7e85ffad7d7dc3bd62ac87057cf6118");
  const prefix = new Uint8Array(20);
  for (let i = 0; i < 5; i++) {
    const v = (le32at(version, i * 4) ^ khronos) >>> 0;
    prefix.set(le32(v), i * 4);
  }
  const out = concat(prefix, new Uint8Array([ent.random & 0xff, (ent.random >>> 8) & 0xff, 0, 1]), encrypted);
  return b64Encode(out);
}

// --- request signing (query + headers) ---
const UNRESERVED = "-_.!~*'()";
function encodeComponent(value: string): string {
  let out = "";
  for (const c of Buffer.from(value, "utf8")) {
    const ch = String.fromCharCode(c);
    const alpha = (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57);
    if (alpha || UNRESERVED.includes(ch)) out += ch;
    else out += "%" + c.toString(16).toUpperCase().padStart(2, "0");
  }
  return out;
}
function encodeQuery(pairs: [string, string][]): string {
  return pairs.map(([k, v]) => encodeComponent(k) + "=" + encodeComponent(v)).join("&");
}
export interface FanqieSignedRequest {
  query: string;
  headers: Record<string, string>;
}
function signRequest(
  path: string,
  pairs: [string, string][],
  nowMillis: number,
  deviceID: string,
  versionName: string,
  body: Bytes | null,
  ent?: FanqieEntropy,
): FanqieSignedRequest {
  const e: FanqieEntropy = ent ?? drawEntropy(nowMillis);
  const hasBody = body !== null;
  const bodyMD5 = hasBody ? md5Raw(body) : new Uint8Array(16);
  let ticket = nowMillis;
  let khronos = Math.floor(nowMillis / 1000);
  let query = "";
  for (let offset = 0; offset < 32; offset++) {
    ticket = nowMillis + offset;
    khronos = Math.floor(ticket / 1000);
    const withTicket: [string, string][] = [...pairs, ["ts", String(khronos)], ["_rticket", String(ticket)]];
    query = encodeQuery(withTicket);
    if (branchOf(fanqieSm3(u8(query)), bodyMD5, le32(khronos)) !== 1) break;
  }
  if (!e.nowSecs) e.nowSecs = khronos;
  const rawURL = "https://reading.snssdk.com" + path + "?" + query;
  const headers: Record<string, string> = {
    Accept: "application/json; charset=utf-8,application/x-protobuf",
    "x-xs-from-web": "0",
    "x-ss-req-ticket": String(ticket),
    "x-tt-request-tag": "t=0;n=0",
    "sdk-version": "2",
    "passport-sdk-version": "50561",
    "x-vc-bdturing-sdk-version": "3.7.2.cn",
    "x-khronos": String(khronos),
    "x-ladon": b64Encode(be32(khronos)),
    "x-argus": b64Encode(le32(khronos)),
    "x-gorgon": fanqieXGorgon(query, body ?? new Uint8Array(0), hasBody, khronos, e.gorgonRandom),
    "x-helios": fanqieHelios(khronos, e.heliosRandom),
    "x-medusa": fanqieAssembleMedusa(rawURL, body ?? new Uint8Array(0), hasBody, khronos, deviceID, versionName, e),
    "x-tt-dt": "",
  };
  if (hasBody) {
    headers["Content-Type"] = "application/json; charset=UTF-8";
    headers["x-ss-stub"] = hexEncode(md5Raw(body!)).toUpperCase();
  }
  return { query, headers };
}
export function signFanqieGET(
  pairs: [string, string][],
  nowMillis: number,
  deviceID: string,
  versionName: string,
  ent?: FanqieEntropy,
): FanqieSignedRequest {
  return signRequest("/reading/bookapi/search/tab/v", pairs, nowMillis, deviceID, versionName, null, ent);
}
export function signFanqiePOST(
  path: string,
  pairs: [string, string][],
  nowMillis: number,
  deviceID: string,
  versionName: string,
  body: Bytes,
  ent?: FanqieEntropy,
): FanqieSignedRequest {
  return signRequest(path, pairs, nowMillis, deviceID, versionName, body, ent);
}
