// Rubik's cube solver: Herbert Kociemba's two-phase algorithm, implemented from
// first principles in this file. Node 22, stdlib only, no network, no clock.
// Deterministic: the search is cut off by a NODE budget, never by wall time,
// so two runs on the same set write byte-identical outputs.
//
// Model: Kociemba cubie model (cp/co 8 corners, ep/eo 12 edges), facelet order
// U,R,F,D,L,B, 18 moves (face x 3 + power). Phase 1 reaches the subgroup G1
// (all orientations 0, UD-slice edges in place) with pruning tables
// (slice,twist) and (slice,flip); phase 2 finishes inside G1 with pruning
// tables (slice-perm,corner-perm) and (slice-perm,edge-perm). All tables are
// computed at startup by breadth-first search from the solved state.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------- cube definition (the cube's specification) ----------
const FACES = 'URFDLB';
// Corner order URF UFL ULB UBR DFR DLF DBL DRB; edge order UR UF UL UB DR DF DL DB FR FL BL BR.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];
// Facelet indices of each corner / edge (facelet n of face X is 9*faceIndex + n - 1).
const CF = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EF = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CC = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EC = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
const OPP = [3, 4, 5, 0, 1, 2]; // opposite face of U R F D L B
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040];

// compose(a, b): the cube "a then b" (state * a, then * b).
function compose(a, b) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = a.cp[b.cp[i]]; co[i] = (a.co[b.cp[i]] + b.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = a.ep[b.ep[i]]; eo[i] = (a.eo[b.ep[i]] + b.eo[i]) % 2; }
  return { cp, co, ep, eo };
}
// The 18 moves: move m = face*3 + power, power 0/1/2 = 1/2/3 quarter turns.
const MV = [];
for (let f = 0; f < 6; f++) {
  const b = BASIC[f];
  const b2 = compose(b, b);
  MV.push(b, b2, compose(b2, b));
}
const INV = [];
for (let m = 0; m < 18; m++) INV.push((m / 3 | 0) * 3 + (2 - (m % 3)));
// Phase-2 moves (the 10 that keep G1): U U2 U' D D2 D' R2 L2 F2 B2.
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const P2F = [0, 0, 0, 3, 3, 3, 1, 4, 2, 5];

const _tc = new Array(8), _to = new Array(8), _te = new Array(12), _tf = new Array(12);
// Apply move m to a cubie state, in place.
function applyMove(cp, co, ep, eo, m) {
  const mv = MV[m];
  for (let i = 0; i < 8; i++) { _tc[i] = cp[mv.cp[i]]; _to[i] = (co[mv.cp[i]] + mv.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { _te[i] = ep[mv.ep[i]]; _tf[i] = (eo[mv.ep[i]] + mv.eo[i]) % 2; }
  for (let i = 0; i < 8; i++) { cp[i] = _tc[i]; co[i] = _to[i]; }
  for (let i = 0; i < 12; i++) { ep[i] = _te[i]; eo[i] = _tf[i]; }
}
// Apply move m to the permutation part only (corner/edge positions).
function applyPerm(cp, ep, m) {
  const mv = MV[m];
  for (let i = 0; i < 8; i++) _tc[i] = cp[mv.cp[i]];
  for (let i = 0; i < 12; i++) _te[i] = ep[mv.ep[i]];
  for (let i = 0; i < 8; i++) cp[i] = _tc[i];
  for (let i = 0; i < 12; i++) ep[i] = _te[i];
}
function undoPerm(cp, ep, m) { applyPerm(cp, ep, INV[m]); }

// ---------- binomial coefficients ----------
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK[n] = new Array(13).fill(0);
  CNK[n][0] = 1;
  for (let k = 1; k <= n; k++) CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
}

// ---------- coordinates ----------
// Corner orientation: base-3 over the first 7 corners (the 8th follows).
function twistOf(co) { let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + co[i]; return t; }
function twistToCo(t, co) { let s = 0; for (let i = 0; i < 7; i++) { co[i] = t % 3; s += co[i]; t = (t / 3) | 0; } co[7] = (3 - (s % 3)) % 3; }
// Edge orientation: base-2 over the first 11 edges.
function flipOf(eo) { let f = 0; for (let i = 10; i >= 0; i--) f = f * 2 + eo[i]; return f; }
function flipToEo(f, eo) { let s = 0; for (let i = 0; i < 11; i++) { eo[i] = f & 1; s += eo[i]; f >>= 1; } eo[11] = s % 2; }
// UD slice: combinatorial rank of the (reversed) positions of the 4 slice edges
// (FR FL BL BR, ep values 8..11). Solved = 0.
function sliceOf(ep) {
  const p = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) p.push(i);
  let s = 0;
  for (let j = 0; j < 4; j++) s += CNK[11 - p[3 - j]][j + 1];
  return s;
}
function sliceToEp(s, ep) {
  const q = [0, 0, 0, 0];
  let rem = s, hi = 11;
  for (let j = 3; j >= 0; j--) {
    let qq = j;
    for (let c = hi; c >= j; c--) if (CNK[c][j + 1] <= rem) { qq = c; break; }
    q[j] = qq; rem -= CNK[qq][j + 1]; hi = qq - 1;
  }
  const isSlice = new Array(12).fill(false);
  for (let j = 0; j < 4; j++) isSlice[11 - q[j]] = true;
  let si = 0, ni = 0;
  for (let i = 0; i < 12; i++) { if (isSlice[i]) ep[i] = 8 + (si++); else ep[i] = ni++; }
}
// Permutation index (Lehmer code) of an 8-permutation.
function permIndex8(p) {
  let idx = 0;
  for (let i = 0; i < 8; i++) { let c = 0; for (let j = i + 1; j < 8; j++) if (p[j] < p[i]) c++; idx += c * FACT[7 - i]; }
  return idx;
}
function permFromIndex8(idx, p) {
  const used = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 0; i < 8; i++) { const f = FACT[7 - i]; const c = (idx / f) | 0; idx %= f; p[i] = used.splice(c, 1)[0]; }
}
// Lehmer code of the 4 slice edges (ep[8..11] minus 8).
function permIndex4slice(ep) {
  let idx = 0;
  for (let i = 0; i < 4; i++) { const a = ep[8 + i] - 8; let c = 0; for (let j = i + 1; j < 4; j++) if (ep[8 + j] - 8 < a) c++; idx += c * FACT[3 - i]; }
  return idx;
}
function permFromIndex4(idx, p) {
  const used = [0, 1, 2, 3];
  for (let i = 0; i < 4; i++) { const f = FACT[3 - i]; const c = (idx / f) | 0; idx %= f; p[i] = used.splice(c, 1)[0]; }
}

// ---------- facelet parsing ----------
function parseFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CF[i][ori]] !== 'U' && s[CF[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const a = s[CF[i][ori]], col1 = s[CF[i][(ori + 1) % 3]], col2 = s[CF[i][(ori + 2) % 3]];
    let j = -1;
    for (let k = 0; k < 8; k++) if (CC[k][0] === a && CC[k][1] === col1 && CC[k][2] === col2) { j = k; break; }
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); cp[i] = j; co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EF[i][0]], b = s[EF[i][1]];
    let j = -1, o = 0;
    for (let k = 0; k < 12; k++) if (EC[k][0] === a && EC[k][1] === b) { j = k; break; }
    if (j < 0) for (let k = 0; k < 12; k++) if (EC[k][0] === b && EC[k][1] === a) { j = k; o = 1; break; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}
function toFacelets(cp, co, ep, eo) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CF[i][(n + co[i]) % 3]] = CC[cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EF[i][(n + eo[i]) % 2]] = EC[ep[i]][n];
  return out.join('');
}
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------- move tables (computed from the model) ----------
const wcp = new Array(8), wco = new Array(8), wep = new Array(12), weo = new Array(12);
const tcp = new Array(8), tco = new Array(8), tep = new Array(12), teo = new Array(12);
function resetWork() {
  for (let i = 0; i < 8; i++) { wcp[i] = i; wco[i] = 0; }
  for (let i = 0; i < 12; i++) { wep[i] = i; weo[i] = 0; }
}
function copyWork() {
  for (let i = 0; i < 8; i++) { tcp[i] = wcp[i]; tco[i] = wco[i]; }
  for (let i = 0; i < 12; i++) { tep[i] = wep[i]; teo[i] = weo[i]; }
}
const TWM = new Uint16Array(2187 * 18);
const FLM = new Uint16Array(2048 * 18);
const SLM = new Uint16Array(495 * 18);
const CPM = new Uint16Array(40320 * 10);
const EPM = new Uint16Array(40320 * 10);
const MPM = new Uint16Array(24 * 10);
function buildMoveTables() {
  for (let t = 0; t < 2187; t++) {
    resetWork(); twistToCo(t, wco);
    for (let m = 0; m < 18; m++) { copyWork(); applyMove(tcp, tco, tep, teo, m); TWM[t * 18 + m] = twistOf(tco); }
  }
  for (let f = 0; f < 2048; f++) {
    resetWork(); flipToEo(f, weo);
    for (let m = 0; m < 18; m++) { copyWork(); applyMove(tcp, tco, tep, teo, m); FLM[f * 18 + m] = flipOf(teo); }
  }
  for (let s = 0; s < 495; s++) {
    resetWork(); sliceToEp(s, wep);
    for (let m = 0; m < 18; m++) { copyWork(); applyMove(tcp, tco, tep, teo, m); SLM[s * 18 + m] = sliceOf(tep); }
  }
  for (let c = 0; c < 40320; c++) {
    resetWork(); permFromIndex8(c, wcp);
    for (let mi = 0; mi < 10; mi++) { copyWork(); applyMove(tcp, tco, tep, teo, P2[mi]); CPM[c * 10 + mi] = permIndex8(tcp); }
  }
  for (let e = 0; e < 40320; e++) {
    resetWork(); permFromIndex8(e, wep);
    for (let mi = 0; mi < 10; mi++) { copyWork(); applyMove(tcp, tco, tep, teo, P2[mi]); EPM[e * 10 + mi] = permIndex8(tep); }
  }
  for (let mp = 0; mp < 24; mp++) {
    resetWork();
    const p4 = [0, 0, 0, 0]; permFromIndex4(mp, p4);
    for (let i = 0; i < 4; i++) wep[8 + i] = 8 + p4[i];
    for (let mi = 0; mi < 10; mi++) { copyWork(); applyMove(tcp, tco, tep, teo, P2[mi]); MPM[mp * 10 + mi] = permIndex4slice(tep); }
  }
}

// ---------- pruning tables (breadth-first search from solved) ----------
function buildPrun(nA, nB, moveA, moveB, nMoves) {
  const N = nA * nB;
  const prun = new Uint8Array(N).fill(255);
  const q = new Int32Array(N);
  let qh = 0, qt = 0;
  prun[0] = 0; q[qt++] = 0;
  while (qh < qt) {
    const s = q[qh++];
    const d = prun[s];
    const a = (s / nB) | 0, b = s % nB;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveA[a * nMoves + m] * nB + moveB[b * nMoves + m];
      if (prun[ns] === 255) { prun[ns] = d + 1; q[qt++] = ns; }
    }
  }
  return prun;
}
let STP, SFP, MCP, MEP;
function buildPrunTables() {
  STP = buildPrun(495, 2187, SLM, TWM, 18);
  SFP = buildPrun(495, 2048, SLM, FLM, 18);
  MCP = buildPrun(24, 40320, MPM, CPM, 10);
  MEP = buildPrun(24, 40320, MPM, EPM, 10);
}

// ---------- search (node-budgeted IDA*, deterministic) ----------
// Move order: after a move on face `last`, the next move may not be on the
// same face, and opposite faces are allowed only in the order U D, R L, F B
// (so a sequence and its opposite-face swap are never both explored).
const NEXT1 = [];
const NEXT2 = [];
for (let last = 0; last <= 6; last++) {
  const n1 = [], n2 = [];
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (last !== 6 && (f === last || f === last - 3)) continue;
    n1.push(m);
  }
  for (let mi = 0; mi < 10; mi++) {
    const f = P2F[mi];
    if (last !== 6 && (f === last || f === last - 3)) continue;
    n2.push(mi);
  }
  NEXT1.push(n1);
  NEXT2.push(n2);
}
const IN_P2 = new Uint8Array(18);
for (const m of P2) IN_P2[m] = 1;

let nodes = 0, nodeLimit = 0, aborted = false;
let bestSol = null, bestLen = 23;
const path1 = new Array(24);
const path2 = new Array(24);
const sCp = new Array(8), sEp = new Array(12);

// Phase 2: exact-depth search inside G1. Returns true when a solution of
// length `togo` is found; its moves land in path2[0..togo-1].
function phase2(cp, ep, mp, depth, togo, last) {
  if (++nodes > nodeLimit) { aborted = true; return false; }
  let h = MCP[mp * 40320 + cp]; const h2 = MEP[mp * 40320 + ep]; if (h2 > h) h = h2;
  if (togo === 0) return h === 0;
  if (h > togo) return false;
  if (aborted) return false;
  const next = NEXT2[last];
  for (let k = 0; k < next.length; k++) {
    const mi = next[k];
    path2[depth] = P2[mi];
    if (phase2(CPM[cp * 10 + mi], EPM[ep * 10 + mi], MPM[mp * 10 + mi], depth + 1, togo - 1, P2F[mi])) return true;
    if (aborted) return false;
  }
  return false;
}

// Try to complete a phase-1 prefix of length d1 (the cube is in G1).
// Phase-2 depth is deepened from its heuristic minimum; only totals shorter
// than the current best are accepted.
function startPhase2(d1) {
  const cp = permIndex8(sCp);
  const ep = permIndex8(sEp);
  const mp = permIndex4slice(sEp);
  let h = MCP[mp * 40320 + cp]; const h2 = MEP[mp * 40320 + ep]; if (h2 > h) h = h2;
  const last = d1 === 0 ? 6 : ((path1[d1 - 1] / 3) | 0);
  for (let d2 = h; d1 + d2 < bestLen; d2++) {
    if (phase2(cp, ep, mp, 0, d2, last)) {
      bestSol = path1.slice(0, d1).concat(path2.slice(0, d2));
      bestLen = d1 + d2;
      return;
    }
    if (aborted) return;
  }
}

// Phase 1: exact-depth search for a prefix of length `togo` that reaches G1.
// At a leaf in G1, phase 2 is attempted (unless the last phase-1 move is
// itself a phase-2 move, in which case that prefix is redundant).
function phase1(depth, togo, tw, fl, sl, last) {
  if (++nodes > nodeLimit) { aborted = true; return; }
  if (togo === 0) {
    let h = STP[sl * 2187 + tw]; const h2 = SFP[sl * 2048 + fl]; if (h2 > h) h = h2;
    if (h === 0 && (depth === 0 || !IN_P2[path1[depth - 1]])) startPhase2(depth);
    return;
  }
  let h = STP[sl * 2187 + tw]; const h2 = SFP[sl * 2048 + fl]; if (h2 > h) h = h2;
  if (h > togo) return;
  if (aborted) return;
  const next = NEXT1[last];
  for (let k = 0; k < next.length; k++) {
    const m = next[k];
    const ntw = TWM[tw * 18 + m], nfl = FLM[fl * 18 + m], nsl = SLM[sl * 18 + m];
    applyPerm(sCp, sEp, m);
    path1[depth] = m;
    phase1(depth + 1, togo - 1, ntw, nfl, nsl, (m / 3) | 0);
    undoPerm(sCp, sEp, m);
    if (aborted) return;
  }
}

// Solve one cube: deepen the phase-1 depth d1 from 0 upward; each d1 that
// yields a shorter total solution lowers bestLen, which bounds the loop.
function solveCube(cp, co, ep, eo) {
  const tw0 = twistOf(co), fl0 = flipOf(eo), sl0 = sliceOf(ep);
  bestSol = null; bestLen = 23; aborted = false;
  for (let d1 = 0; d1 < bestLen && !aborted; d1++) {
    for (let i = 0; i < 8; i++) sCp[i] = cp[i];
    for (let i = 0; i < 12; i++) sEp[i] = ep[i];
    phase1(0, d1, tw0, fl0, sl0, 6);
  }
  return bestSol;
}

// Round 2: inverse of a cube state. If T solves C^-1 (C^-1 * T = I) then
// T^-1 solves C. The inverse has the same optimal length but a different
// search tree, so solving both and taking the shorter can beat solving one.
function invertCube(cp, co, ep, eo) {
  const icp = new Array(8), ico = new Array(8), iep = new Array(12), ieo = new Array(12);
  for (let i = 0; i < 8; i++) { icp[cp[i]] = i; ico[cp[i]] = (3 - co[i]) % 3; }
  for (let i = 0; i < 12; i++) { iep[ep[i]] = i; ieo[ep[i]] = eo[i]; }
  return { cp: icp, co: ico, ep: iep, eo: ieo };
}

// ---------- main ----------
const TOTAL_NODES = 60000000;
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildMoveTables();
buildPrunTables();

const ids = readdirSync(I).sort();
const n = ids.length;
for (let ci = 0; ci < n; ci++) {
  const id = ids[ci];
  const cube = parseFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(id + '/cube.txt names no cube');
  const share = Math.floor((TOTAL_NODES - nodes) / (n - ci));
  const half = Math.floor(share / 2);
  nodeLimit = nodes + half;
  const solA = solveCube(cube.cp, cube.co, cube.ep, cube.eo);
  let sol = solA ? solA.slice() : null;
  const inv = invertCube(cube.cp, cube.co, cube.ep, cube.eo);
  nodeLimit = nodes + (share - half);
  const solB = solveCube(inv.cp, inv.co, inv.ep, inv.eo);
  if (solB) {
    const cand = solB.slice().reverse().map((m) => INV[m]);
    if (!sol || cand.length < sol.length) sol = cand;
  }
  let out = '';
  if (sol) {
    const cp = cube.cp.slice(), co = cube.co.slice(), ep = cube.ep.slice(), eo = cube.eo.slice();
    for (const m of sol) applyMove(cp, co, ep, eo, m);
    let ok = true;
    for (let i = 0; i < 8; i++) if (cp[i] !== i || co[i] !== 0) ok = false;
    for (let i = 0; i < 12; i++) if (ep[i] !== i || eo[i] !== 0) ok = false;
    if (ok) out = sol.map(moveName).join(' ');
    else console.error(id + ': solution does not solve (bug), len ' + sol.length);
  } else {
    console.error(id + ': no solution found');
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), out + '\n');
}
console.error('nodes used: ' + nodes + ' / ' + TOTAL_NODES);
