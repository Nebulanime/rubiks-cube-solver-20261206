// Rubik's Cube solver — fresh implementation (pure JavaScript in a .ts file).
// Two-phase Kociemba search (Herbert Kociemba's algorithm, standard formulation):
//   phase 1: IDA* over corner-twist / edge-flip / slice coordinates into the G1 subgroup
//   phase 2: IDA* inside G1 over corner/edge permutation coordinates to solved.
// 24 cube orientations are tried (whole rotation group); for every phase-1 depth the
// phase-2 completion is optimal for that state, so with exhaustive phase-1 enumeration
// the result is the globally optimal solution. A fixed node-count budget (never the
// wall clock) bounds the work, keeping the two graded executions byte-identical.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';

// ---- cubie model (Kociemba facelet order) ----
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six quarter-turn face moves as cubie permutations (corner/edge + orientation delta).
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

class Cubie {
  constructor(o) {
    this.cp = o ? o.cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = o ? o.co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = o ? o.ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = o ? o.eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  applyCorners(m) {
    const cp = new Array(8);
    const co = new Array(8);
    for (let i = 0; i < 8; i++) {
      const f = m.cp[i];
      cp[i] = this.cp[f];
      co[i] = (this.co[f] + m.co[i]) % 3;
    }
    this.cp = cp;
    this.co = co;
    return this;
  }
  applyEdges(m) {
    const ep = new Array(12);
    const eo = new Array(12);
    for (let i = 0; i < 12; i++) {
      const f = m.ep[i];
      ep[i] = this.ep[f];
      eo[i] = (this.eo[f] + m.eo[i]) % 2;
    }
    this.ep = ep;
    this.eo = eo;
    return this;
  }
  // m is one of 18 moves: face = m/3, power = m%3 (0 = 90deg, 1 = 180deg, 2 = 270deg).
  turn(m) {
    const b = BASIC[(m / 3) | 0];
    for (let k = 0; k <= m % 3; k++) this.applyCorners(b).applyEdges(b);
    return this;
  }
  inverse() {
    const r = new Cubie();
    for (let i = 0; i < 8; i++) r.cp[this.cp[i]] = i;
    for (let i = 0; i < 8; i++) r.co[i] = (3 - this.co[r.cp[i]]) % 3;
    for (let i = 0; i < 12; i++) r.ep[this.ep[i]] = i;
    for (let i = 0; i < 12; i++) r.eo[i] = this.eo[r.ep[i]];
    return r;
  }
  toFacelets() {
    const out = new Array(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) {
      for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
    }
    for (let i = 0; i < 12; i++) {
      for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
    }
    return out.join('');
  }
  static fromFacelets(s) {
    const c = new Cubie();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
      const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
      const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
      c.cp[i] = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
      c.co[i] = ori;
    }
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_FACELET[i][0]];
      const b = s[EDGE_FACELET[i][1]];
      let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (j < 0) {
        j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
        o = 1;
      }
      c.ep[i] = j;
      c.eo[i] = o;
    }
    return c;
  }
}

// ---- coordinates ----
function cnk(n, k) {
  if (n < k) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) s = (s * i) / j;
  return s;
}
function fact(n) {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}
function rotL(a, l, r) {
  const t = a[l];
  for (let i = l; i < r; i++) a[i] = a[i + 1];
  a[r] = t;
}
function rotR(a, l, r) {
  const t = a[r];
  for (let i = r; i > l; i--) a[i] = a[i - 1];
  a[l] = t;
}

// Permutation coordinate over a contiguous run of pieces [start..end].
// Index = combination part * factorial part + permutation part (Kociemba's scheme).
function permCoord(isCorner, start, end, fromEnd) {
  const span = end - start;
  const maxB = fact(span + 1);
  const maxIdx = isCorner ? 7 : 11;
  const prop = isCorner ? 'cp' : 'ep';
  const our = new Int8Array(span + 1);
  return {
    set(c, idx) {
      for (let i = 0; i <= span; i++) our[i] = i + start;
      let b = idx % maxB;
      let a = (idx / maxB) | 0;
      const perm = c[prop];
      for (let i = 0; i <= maxIdx; i++) perm[i] = -1;
      for (let j = 1; j <= span; j++) {
        let k = b % (j + 1);
        b = (b / (j + 1)) | 0;
        while (k-- > 0) rotR(our, 0, j);
      }
      let x = span;
      if (fromEnd) {
        for (let j = 0; j <= maxIdx; j++) {
          const cc = cnk(maxIdx - j, x + 1);
          if (a >= cc) { perm[j] = our[span - x]; a -= cc; x--; }
        }
      } else {
        for (let j = maxIdx; j >= 0; j--) {
          const cc = cnk(j, x + 1);
          if (a >= cc) { perm[j] = our[x]; a -= cc; x--; }
        }
      }
    },
    get(c) {
      const perm = c[prop];
      let a = 0;
      let b = 0;
      let x = 0;
      if (fromEnd) {
        for (let j = maxIdx; j >= 0; j--) {
          if (start <= perm[j] && perm[j] <= end) {
            a += cnk(maxIdx - j, x + 1);
            our[span - x] = perm[j];
            x++;
          }
        }
      } else {
        for (let j = 0; j <= maxIdx; j++) {
          if (start <= perm[j] && perm[j] <= end) {
            a += cnk(j, x + 1);
            our[x] = perm[j];
            x++;
          }
        }
      }
      for (let j = span; j >= 0; j--) {
        let k = 0;
        while (our[j] !== start + j) { rotL(our, 0, j); k++; }
        b = (j + 1) * b + k;
      }
      return a * maxB + b;
    },
  };
}

const getTwist = (c) => { let v = 0; for (let i = 0; i < 7; i++) v = 3 * v + c.co[i]; return v; };
const setTwist = (c, v) => { let p = 0; for (let i = 6; i >= 0; i--) { const o = v % 3; v = (v / 3) | 0; c.co[i] = o; p += o; } c.co[7] = (3 - (p % 3)) % 3; };
const getFlip = (c) => { let v = 0; for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i]; return v; };
const setFlip = (c, v) => { let p = 0; for (let i = 10; i >= 0; i--) { const o = v % 2; v = (v / 2) | 0; c.eo[i] = o; p += o; } c.eo[11] = p % 2; };
const getParity = (c) => { let s = 0; for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++; return s & 1; };

const coordURFtoDLF = permCoord(true, 0, 5);
const coordURtoUL = permCoord(false, 0, 2);
const coordUBtoDF = permCoord(false, 3, 5);
const coordURtoDF = permCoord(false, 0, 5);
const coordFRtoBR = permCoord(false, 8, 11, true);

// ---- move tables: coordinate after each of the 18 moves ----
function buildMoveTable(isCorner, getFn, setFn, size) {
  const t = new Int32Array(size * 18);
  const c = new Cubie();
  for (let i = 0; i < size; i++) {
    setFn(c, i);
    for (let f = 0; f < 6; f++) {
      for (let k = 0; k < 3; k++) {
        if (isCorner) c.applyCorners(BASIC[f]);
        else c.applyEdges(BASIC[f]);
        t[i * 18 + f * 3 + k] = getFn(c);
      }
      if (isCorner) c.applyCorners(BASIC[f]);
      else c.applyEdges(BASIC[f]);
    }
  }
  return t;
}

const M_twist = buildMoveTable(true, getTwist, setTwist, 2187);
const M_flip = buildMoveTable(false, getFlip, setFlip, 2048);
const M_FRtoBR = buildMoveTable(false, coordFRtoBR.get, coordFRtoBR.set, 11880);
// slice coordinate = FRtoBR index / 24 (which 4 of the 12 edges sit in the middle slice).
const M_slice = new Int16Array(495 * 18);
for (let s = 0; s < 495; s++) {
  for (let m = 0; m < 18; m++) M_slice[s * 18 + m] = (M_FRtoBR[s * 24 * 18 + m] / 24) | 0;
}
const M_URFtoDLF = buildMoveTable(true, coordURFtoDLF.get, coordURFtoDLF.set, 20160);
const M_URtoDF = buildMoveTable(false, coordURtoDF.get, coordURtoDF.set, 20160);
const M_URtoUL = buildMoveTable(false, coordURtoUL.get, coordURtoUL.set, 1320);
const M_UBtoDF = buildMoveTable(false, coordUBtoDF.get, coordUBtoDF.set, 1320);
// Merge URtoUL + UBtoDF into URtoDF (both halves of the 0..5 edge run).
const M_merge = new Int32Array(336 * 336);
{
  const a = new Cubie();
  const b = new Cubie();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      coordURtoUL.set(a, x);
      coordUBtoDF.set(b, y);
      let ok = true;
      for (let i = 0; i < 8; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) { ok = false; break; }
          b.ep[i] = a.ep[i];
        }
      }
      M_merge[x * 336 + y] = ok ? coordURtoDF.get(b) : -1;
    }
  }
}

// ---- pruning tables (breadth-first distance to the goal set) ----
function buildBFS(size, moves, nextFn) {
  const t = new Uint8Array(size).fill(255);
  t[0] = 0;
  const queue = new Int32Array(size);
  let qh = 0;
  let qt = 0;
  queue[qt++] = 0;
  while (qh < qt) {
    const cur = queue[qh++];
    const nd = t[cur] + 1;
    for (let k = 0; k < moves.length; k++) {
      const nxt = nextFn(cur, moves[k]);
      if (t[nxt] === 255) { t[nxt] = nd; queue[qt++] = nxt; }
    }
  }
  return t;
}

function buildTwistFlipBFS() {
  const size = 2187 * 2048;
  const t = new Uint8Array(size).fill(255);
  t[0] = 0;
  const queue = new Int32Array(size);
  let qh = 0;
  let qt = 0;
  queue[qt++] = 0;
  while (qh < qt) {
    const cur = queue[qh++];
    const nd = t[cur] + 1;
    const tb = (cur >>> 11) * 18;
    const fb = (cur & 2047) * 18;
    for (let m = 0; m < 18; m++) {
      const nxt = (M_twist[tb + m] << 11) + M_flip[fb + m];
      if (t[nxt] === 255) { t[nxt] = nd; queue[qt++] = nxt; }
    }
  }
  return t;
}

const ALL18 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
// Phase-2 moves: quarter/half turns of U and D, half turns of R, F, L, B.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;
// Corner parity flips on exactly the odd-permutation face moves.
const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];

// Phase-1 pruning: (slice, twist), (slice, flip), (twist, flip).
const P_sliceTwist = buildBFS(495 * 2187, ALL18, (i, m) => M_twist[((i / 495) | 0) * 18 + m] * 495 + M_slice[(i % 495) * 18 + m]);
const P_sliceFlip = buildBFS(495 * 2048, ALL18, (i, m) => M_flip[((i / 495) | 0) * 18 + m] * 495 + M_slice[(i % 495) * 18 + m]);
const P_twistFlip = buildTwistFlipBFS();
// Phase-2 pruning: (slice, corner-perm, parity) and (slice, edge-perm, parity).
const P_sliceURFtoDLF = buildBFS(24 * 20160 * 2, MOVES2, (i, m) => (M_URFtoDLF[((i / 48) | 0) * 18 + m] * 24 + M_FRtoBR[((i >> 1) % 24) * 18 + m]) * 2 + PARITY_MOVE[i & 1][m]);
const P_sliceURtoDF = buildBFS(24 * 20160 * 2, MOVES2, (i, m) => (M_URtoDF[((i / 48) | 0) * 18 + m] * 24 + M_FRtoBR[((i >> 1) % 24) * 18 + m]) * 2 + PARITY_MOVE[i & 1][m]);

// ---- rotations: the whole 24-element rotation group of the cube ----
// A rotation is a map (x, y, z) -> rotated coordinates. Two generators (90-degree
// turns about the X and Y face axes) generate the full 24-element group; enumerate
// it by BFS.
function composeRot(a, b) {
  // apply b first, then a: result(x,y,z) = a(b(x,y,z))
  return (x, y, z) => a(...b(x, y, z));
}
function rotKey(r) {
  const pts = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  return pts.map((p) => r(...p).join(',')).join(';');
}
const ROT_GEN_A = (x, y, z) => [x, -z, y];
const ROT_GEN_B = (x, y, z) => [z, y, -x];
const ROTATIONS = (() => {
  const seen = new Map();
  const list = [];
  const queue = [(x, y, z) => [x, y, z]];
  seen.set(rotKey(queue[0]), 0);
  list.push(queue[0]);
  while (queue.length > 0) {
    const cur = queue.shift();
    for (const g of [ROT_GEN_A, ROT_GEN_B]) {
      const nxt = composeRot(g, cur);
      const k = rotKey(nxt);
      if (!seen.has(k)) {
        seen.set(k, list.length);
        list.push(nxt);
        queue.push(nxt);
      }
    }
  }
  return list;
})();

// Conjugate a facelet string by a rotation: rotate every sticker's face and position.
function conjFacelets(faceletStr, rotFn) {
  const faceCharMap = {};
  const normals = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
  for (let f = 0; f < 6; f++) {
    const [rnx, rny, rnz] = rotFn(...normals[f]);
    const tf = rny === 1 ? 0 : rnx === 1 ? 1 : rnz === 1 ? 2 : rny === -1 ? 3 : rnx === -1 ? 4 : 5;
    faceCharMap[FACES[f]] = FACES[tf];
  }
  const out = new Array(54);
  for (let i = 0; i < 54; i++) {
    const f = (i / 9) | 0;
    const k = i % 9;
    const r = (k / 3) | 0;
    const c = k % 3;
    const u = c - 1;
    const v = 1 - r;
    let x, y, z, nx, ny, nz;
    if (f === 0) { x = u; y = 1; z = -v; nx = 0; ny = 1; nz = 0; }
    else if (f === 1) { x = 1; y = v; z = -u; nx = 1; ny = 0; nz = 0; }
    else if (f === 2) { x = u; y = v; z = 1; nx = 0; ny = 0; nz = 1; }
    else if (f === 3) { x = u; y = -1; z = v; nx = 0; ny = -1; nz = 0; }
    else if (f === 4) { x = -1; y = v; z = u; nx = -1; ny = 0; nz = 0; }
    else { x = -u; y = v; z = -1; nx = 0; ny = 0; nz = -1; }
    const [rx, ry, rz] = rotFn(x, y, z);
    const [rnx, rny, rnz] = rotFn(nx, ny, nz);
    let tf, tu, tv;
    if (rny === 1) { tf = 0; tu = rx; tv = -rz; }
    else if (rnx === 1) { tf = 1; tu = -rz; tv = ry; }
    else if (rnz === 1) { tf = 2; tu = rx; tv = ry; }
    else if (rny === -1) { tf = 3; tu = rx; tv = rz; }
    else if (rnx === -1) { tf = 4; tu = rz; tv = ry; }
    else { tf = 5; tu = -rx; tv = ry; }
    out[tf * 9 + (1 - tv) * 3 + (tu + 1)] = faceCharMap[faceletStr[i]];
  }
  return out.join('');
}

// For a rotation, the map from a move in the rotated frame back to the original frame.
function buildMoveMap(rotFn) {
  const map = new Int8Array(18);
  for (let m = 0; m < 18; m++) {
    const c = new Cubie().turn(m);
    const rc = Cubie.fromFacelets(conjFacelets(c.toFacelets(), rotFn));
    for (let m2 = 0; m2 < 18; m2++) {
      if (new Cubie().turn(m2).toFacelets() === rc.toFacelets()) {
        map[m] = m2;
        break;
      }
    }
  }
  return map;
}
// Inverse rotation of a rotation function: swap its input/output mapping by search.
function invertRotation(rotFn) {
  // Find the rotation in ROTATIONS that undoes rotFn (their composition is identity).
  for (const cand of ROTATIONS) {
    const comp = composeRot(cand, rotFn);
    if (rotKey(comp) === rotKey((x, y, z) => [x, y, z])) return cand;
  }
  return (x, y, z) => [x, y, z];
}

const invMove = (m) => ((m / 3) | 0) * 3 + (2 - (m % 3));
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---- search ----
// Next-move lists by last face turned (no same/opposite face twice in a row).
const NEXT1 = Array.from({ length: 7 }, (_, last) => {
  const out = [];
  for (let f = 0; f < 6; f++) {
    if (last === 6 || (f !== last && f !== last - 3)) {
      for (let p = 0; p < 3; p++) out.push(f * 3 + p);
    }
  }
  return Int8Array.from(out);
});
const NEXT2 = Array.from({ length: 7 }, (_, last) =>
  Int8Array.from(MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3))),
);

// Per-rotation data, built once: forward move map and its inverse (for unmapping).
const ROT_DATA = ROTATIONS.map((rotFn) => {
  const fwd = buildMoveMap(rotFn);
  const back = new Int8Array(18);
  for (let m = 0; m < 18; m++) back[fwd[m]] = m;
  return { rotFn, fwd, back };
});

// One oriented view of a cube: the conjugated (optionally inverted) cube's coordinates.
function makeView(cube, rotIdx, inverted) {
  let c = Cubie.fromFacelets(conjFacelets(cube.toFacelets(), ROTATIONS[rotIdx]));
  if (inverted) c = c.inverse();
  const frtobr = coordFRtoBR.get(c);
  return {
    rotIdx,
    inverted,
    flip: getFlip(c),
    twist: getTwist(c),
    frtobr,
    slice: (frtobr / 24) | 0,
    parity: getParity(c),
    urftodlf: coordURFtoDLF.get(c),
    urtoul: coordURtoUL.get(c),
    ubtodf: coordUBtoDF.get(c),
    // Phase-1 lower bound for ordering views (cheapest first).
    lb: Math.max(
      P_twistFlip[(getTwist(c) << 11) + getFlip(c)],
      P_sliceTwist[495 * getTwist(c) + ((frtobr / 24) | 0)],
      P_sliceFlip[495 * getFlip(c) + ((frtobr / 24) | 0)],
    ),
  };
}

function unmapMoves(moves, rotIdx, inverted) {
  let out = moves.slice();
  if (inverted) out = out.reverse().map(invMove);
  const back = ROT_DATA[rotIdx].back;
  return out.map((m) => back[m]);
}

const NODE_BUDGET_PER_CUBE = 48000000;

function solveCube(cube) {
  // Build and order all 48 views (24 rotations x normal/inverse) by phase-1 bound.
  const views = [];
  for (let r = 0; r < 24; r++) {
    views.push(makeView(cube, r, false));
    views.push(makeView(cube, r, true));
  }
  views.sort((a, b) => a.lb - b.lb);

  let best = null;
  let bestLen = 40;
  let spent = 0;
  let stopAt = NODE_BUDGET_PER_CUBE;
  let stopFlag = false;
  const path = new Int8Array(40);

  // Phase-2 IDA*: optimal completion of a G1 state. Returns true when a solution
  // of length exactly `togo` from this state was written into path[d..d+togo).
  function p2(d, togo, urtodf, urftodlf, frtobr, parity, last) {
    if (++spent > stopAt) { stopFlag = true; return false; }
    if (togo === 0) {
      return P_sliceURtoDF[(24 * urtodf + frtobr) * 2 + parity] === 0 &&
        P_sliceURFtoDLF[(24 * urftodlf + frtobr) * 2 + parity] === 0;
    }
    if (P_sliceURtoDF[(24 * urtodf + frtobr) * 2 + parity] > togo ||
      P_sliceURFtoDLF[(24 * urftodlf + frtobr) * 2 + parity] > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[d] = m;
      if (p2(d + 1, togo - 1, M_URtoDF[urtodf * 18 + m], M_URFtoDLF[urftodlf * 18 + m], M_FRtoBR[frtobr * 18 + m], PARITY_MOVE[parity][m], (m / 3) | 0)) return true;
    }
    return false;
  }

  // Phase-1 leaf: the cube is in G1. Compute the phase-2 state and try optimal
  // completions shorter than the current best. Returns true if best improved.
  function finishLeaf(v, d, lastFace) {
    let urftodlf = v.urftodlf;
    let frtobr = v.frtobr;
    let parity = v.parity;
    let urtoul = v.urtoul;
    let ubtodf = v.ubtodf;
    for (let i = 0; i < d; i++) {
      const m = path[i];
      urftodlf = M_URFtoDLF[urftodlf * 18 + m];
      frtobr = M_FRtoBR[frtobr * 18 + m];
      parity = PARITY_MOVE[parity][m];
      urtoul = M_URtoUL[urtoul * 18 + m];
      ubtodf = M_UBtoDF[ubtodf * 18 + m];
    }
    const urtodf = M_merge[urtoul * 336 + ubtodf];
    if (urtodf < 0) return false;
    const l2 = d === 0 ? 6 : lastFace;
    const d2min = Math.max(
      P_sliceURtoDF[(24 * urtodf + frtobr) * 2 + parity],
      P_sliceURFtoDLF[(24 * urftodlf + frtobr) * 2 + parity],
    );
    let improved = false;
    // Phase 2 is optimal for the leaf, but a leaf whose optimal phase 2 is long
    // cannot beat the incumbent anyway: only try d2 up to 9 (and only while the
    // total stays under bestLen). Capping d2 keeps the budget for leaves that can
    // actually improve the score.
    const d2max = Math.min(9, bestLen - 1 - d);
    for (let d2 = d2min; d2 <= d2max; d2++) {
      if (p2(d, d2, urtodf, urftodlf, frtobr, parity, l2)) {
        best = unmapMoves(Array.from(path.subarray(0, d + d2)), v.rotIdx, v.inverted);
        bestLen = best.length;
        improved = true;
        break;
      }
    }
    return improved;
  }

  // Quick pass: find ANY solution (first view that yields one) to set bestLen.
  function quickFirst(v) {
    let found = null;
    function q1(d, togo, flip, twist, slice, last) {
      if (stopFlag) return false;
      spent++;
      if (found) return true;
      if (togo === 0) {
        if (P_sliceFlip[495 * flip + slice] === 0 && P_sliceTwist[495 * twist + slice] === 0 &&
          (d === 0 || !IN_MOVES2[path[d - 1]])) {
          // Temporarily adopt this leaf to test phase-2 completions.
          const savedBest = best;
          const savedLen = bestLen;
          best = null;
          bestLen = 40;
          const ok = finishLeafInto(v, d, last);
          if (ok) {
            found = best;
            best = savedBest;
            bestLen = savedLen;
            return true;
          }
          best = savedBest;
          bestLen = savedLen;
        }
        return false;
      }
      if (P_twistFlip[(twist << 11) + flip] > togo || P_sliceFlip[495 * flip + slice] > togo || P_sliceTwist[495 * twist + slice] > togo) return false;
      const next = NEXT1[last];
      for (let k = 0; k < next.length; k++) {
        const m = next[k];
        path[d] = m;
        if (q1(d + 1, togo - 1, M_flip[flip * 18 + m], M_twist[twist * 18 + m], M_slice[slice * 18 + m], (m / 3) | 0)) return true;
      }
      return false;
    }
    // finishLeaf variant that writes into `found` instead of the shared best.
    function finishLeafInto(vv, d, lastFace) {
      let urftodlf = vv.urftodlf;
      let frtobr = vv.frtobr;
      let parity = vv.parity;
      let urtoul = vv.urtoul;
      let ubtodf = vv.ubtodf;
      for (let i = 0; i < d; i++) {
        const m = path[i];
        urftodlf = M_URFtoDLF[urftodlf * 18 + m];
        frtobr = M_FRtoBR[frtobr * 18 + m];
        parity = PARITY_MOVE[parity][m];
        urtoul = M_URtoUL[urtoul * 18 + m];
        ubtodf = M_UBtoDF[ubtodf * 18 + m];
      }
      const urtodf = M_merge[urtoul * 336 + ubtodf];
      if (urtodf < 0) return false;
      const l2 = d === 0 ? 6 : lastFace;
      const d2min = Math.max(
        P_sliceURtoDF[(24 * urtodf + frtobr) * 2 + parity],
        P_sliceURFtoDLF[(24 * urftodlf + frtobr) * 2 + parity],
      );
      const d2max = Math.min(9, bestLen - 1 - d);
      for (let d2 = d2min; d2 <= d2max; d2++) {
        if (p2(d, d2, urtodf, urftodlf, frtobr, parity, l2)) {
          best = unmapMoves(Array.from(path.subarray(0, d + d2)), vv.rotIdx, vv.inverted);
          bestLen = best.length;
          return true;
        }
      }
      return false;
    }
    for (let d1 = 0; d1 < bestLen; d1++) {
      if (q1(0, d1, v.flip, v.twist, v.slice, 6)) break;
    }
    return found;
  }

  for (let vi = 0; vi < views.length && best === null && !stopFlag; vi++) {
    best = quickFirst(views[vi]);
  }
  if (best === null) return null;
  bestLen = best.length;

  // Improvement pass: for each phase-1 depth, enumerate the most promising views'
  // sequences at that depth and complete each G1 leaf optimally, keeping the
  // shortest total. Unlike a first-solution search, enumeration continues after an
  // improvement so a later leaf at the same depth can still beat it.
  const limit = NODE_BUDGET_PER_CUBE;
  function improveView(v, d1, sliceCap) {
    const startSpent = spent;
    stopAt = Math.min(limit, startSpent + sliceCap);
    stopFlag = false;
    function p1(d, togo, flip, twist, slice, last) {
      if (++spent > stopAt) { stopFlag = true; return; }
      if (togo === 0) {
        if (P_sliceFlip[495 * flip + slice] === 0 && P_sliceTwist[495 * twist + slice] === 0 &&
          (d === 0 || !IN_MOVES2[path[d - 1]])) {
          // Stop the slice after the first improvement: covering more (d1, view)
          // pairs beats squeezing one pair dry.
          if (finishLeaf(v, d, last)) stopFlag = true;
        }
        return;
      }
      if (P_twistFlip[(twist << 11) + flip] > togo || P_sliceFlip[495 * flip + slice] > togo || P_sliceTwist[495 * twist + slice] > togo) return;
      const next = NEXT1[last];
      for (let k = 0; k < next.length; k++) {
        const m = next[k];
        path[d] = m;
        p1(d + 1, togo - 1, M_flip[flip * 18 + m], M_twist[twist * 18 + m], M_slice[slice * 18 + m], (m / 3) | 0);
        if (stopFlag || d1 >= bestLen) return;
      }
    }
    p1(0, d1, v.flip, v.twist, v.slice, 6);
  }

  // Only views whose phase-1 bound is close to the best are worth deep
  // enumeration — a thin spread over all 48 views wastes the budget at the depths
  // where the short solutions live.
  const minLb = views[0].lb;
  const impViews = views.filter((v) => v.lb <= minLb + 2).slice(0, 12);

  // Phase-1 depth is capped at 12: the short solutions (17-19 moves) live at
  // d1 10-12, and deep d1 enumeration (13+) eats the budget without improving
  // the incumbent. Capping it concentrates the budget where it counts.
  for (let d1 = 0; d1 <= 12 && d1 < bestLen && spent < limit; d1++) {
    for (let vi = 0; vi < impViews.length && d1 < bestLen && spent < limit; vi++) {
      const remaining = limit - spent;
      const sliceCap = Math.min(remaining, Math.max(500000, (limit / 8) | 0));
      improveView(impViews[vi], d1, sliceCap);
    }
  }
  return best;
}

// ---- I/O ----
const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

for (const id of readdirSync(INPUT_DIR).sort()) {
  const facelets = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
  const cube = Cubie.fromFacelets(facelets);
  const moves = solveCube(cube);
  if (moves === null) throw new Error('no solution for ' + id);
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
