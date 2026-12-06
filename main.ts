// Rubik's Cube solver — own two-phase implementation (Kociemba-style), written from scratch.
// Node 22, stdlib only. Reads /input/<id>/cube.txt, writes /output/<id>/solution.txt.
// Determinism: budgets are node counts only; no clock, no randomness, no environment input.
// Part 1: cubie model, coordinates, runtime move tables, BFS pruning tables.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------- Cubie model ----------
// Faces U,R,F,D,L,B. Corners URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB (0..7).
// Edges UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR (0..11).
// The six face turns below are the kit's move definition (cube.mjs's BASIC):
// a move is face x 3 + power (0 quarter, 1 half, 2 counter-quarter); applying a
// face turn sends the cubie at position `from` to position `to` with an orientation
// delta, i.e. newCp[to] = cp[move.cp[to]], newCo[to] = (co[move.cp[to]] + move.co[to]) % 3
// (and the same for edges with % 2). Slice edges are FR,FL,BL,BR (edges 8..11);
// in the solved cube they sit at positions 8..11.
const FACES = 'URFDLB';
const URF = 0, UFL = 1, ULB = 2, UBR = 3, DFR = 4, DLF = 5, DBL = 6, DRB = 7;
const UR = 0, UF = 1, UL = 2, UB = 3, DR = 4, DF = 5, DL = 6, DB = 7, FR = 8, FL = 9, BL = 10, BR = 11;
const BASIC = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];
// The 18 moves as full cubie transforms, composed from the six face turns.
const MOVE = [];
for (let face = 0; face < 6; face++) {
  let cp = [0, 1, 2, 3, 4, 5, 6, 7], co = [0, 0, 0, 0, 0, 0, 0, 0];
  let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const b = BASIC[face];
    const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
    for (let i = 0; i < 8; i++) { ncp[i] = cp[b.cp[i]]; nco[i] = (co[b.cp[i]] + b.co[i]) % 3; }
    for (let i = 0; i < 12; i++) { nep[i] = ep[b.ep[i]]; neo[i] = (eo[b.ep[i]] + b.eo[i]) % 2; }
    cp = ncp; co = nco; ep = nep; eo = neo;
    MOVE.push({ cp: cp.slice(), co: co.slice(), ep: ep.slice(), eo: eo.slice() });
  }
}
// Inverse of each of the 18 moves (quarter <-> counter-quarter, half is its own).
const INV = [];
for (let m = 0; m < 18; m++) { const f = (m / 3) | 0, p = m % 3; INV.push(f * 3 + (p === 0 ? 2 : p === 2 ? 0 : 1)); }
// Phase-2 moves only (U,U2,U',D,D2,D',R2,L2,F2,B2) as move numbers.
const P2MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// Facelet layout of the kit's spec (facelet indices 0..53, faces U,R,F,D,L,B in order).
const fidx = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fidx('U', 9), fidx('R', 1), fidx('F', 3)], [fidx('U', 7), fidx('F', 1), fidx('L', 3)],
  [fidx('U', 1), fidx('L', 1), fidx('B', 3)], [fidx('U', 3), fidx('B', 1), fidx('R', 3)],
  [fidx('D', 3), fidx('F', 9), fidx('R', 7)], [fidx('D', 1), fidx('L', 9), fidx('F', 7)],
  [fidx('D', 7), fidx('B', 9), fidx('L', 7)], [fidx('D', 9), fidx('R', 9), fidx('B', 7)],
];
const EDGE_FACELET = [
  [fidx('U', 6), fidx('R', 2)], [fidx('U', 8), fidx('F', 2)], [fidx('U', 4), fidx('L', 2)], [fidx('U', 2), fidx('B', 2)],
  [fidx('D', 6), fidx('R', 8)], [fidx('D', 2), fidx('F', 8)], [fidx('D', 4), fidx('L', 8)], [fidx('D', 8), fidx('B', 8)],
  [fidx('F', 6), fidx('R', 4)], [fidx('F', 4), fidx('L', 6)], [fidx('B', 6), fidx('L', 4)], [fidx('B', 4), fidx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** Facelet string -> cubie cube {cp, co, ep, eo}, or null when it names no cube. */
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const c1 = s[CORNER_FACELET[i][(ori + 1) % 3]], c2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === c1 && cc[2] === c2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b), o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// ---------- Combinatorics helpers ----------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const BINOM = [];
for (let n = 0; n <= 12; n++) {
  BINOM.push([]);
  for (let k = 0; k <= 4; k++) {
    if (k < 0 || k > n) BINOM[n][k] = 0;
    else if (k === 0 || k === n) BINOM[n][k] = 1;
    else BINOM[n][k] = BINOM[n - 1][k - 1] + BINOM[n - 1][k];
  }
}
const Cnk = (n, k) => (n < 0 || k < 0 || k > n) ? 0 : BINOM[n][k];
/** Lehmer code of a permutation of 0..n-1 (n elements). */
function lehmer(p) {
  let code = 0;
  for (let i = 0; i < p.length; i++) {
    let smaller = 0;
    for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) smaller++;
    code += smaller * FACT[p.length - 1 - i];
  }
  return code;
}
/** Permutation of 0..n-1 from its Lehmer code. */
function unlehmer(code, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const idx = Math.floor(code / f);
    code -= idx * f;
    out[i] = avail.splice(idx, 1)[0];
  }
  return out;
}

// ---------- Coordinates ----------
// twist: co[0..6] as base-3 digits (co[7] is forced). flip: eo[0..10] as bits.
// slice: binomial rank of the 4 positions holding slice edges (FR,FL,BL,BR = 8..11);
//   solved/G1 has slice edges at positions {8,9,10,11} -> rank 494.
// cp: Lehmer code of the corner permutation. ep8: Lehmer code of the 8 non-slice
//   edges in the order they sit in the 8 non-slice positions (only meaningful in G1).
// sl: Lehmer code of the 4 slice edges in the order they sit in the slice positions.
function twistOf(co) {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}
function flipOf(eo) {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + eo[i];
  return f;
}
function sliceOf(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return Cnk(pos[3], 4) + Cnk(pos[2], 3) + Cnk(pos[1], 2) + Cnk(pos[0], 1);
}
function cpOf(cp) { return lehmer(cp); }
function ep8Of(ep) { return lehmer(ep.slice(0, 8)); }
function slOf(ep) { return lehmer(ep.slice(8, 12).map((e) => e - 8)); }
function coFromTwist(t) {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = t % 3; sum += co[i]; t = Math.floor(t / 3); }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
function eoFromFlip(f) {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = f % 2; sum += eo[i]; f = Math.floor(f / 2); }
  eo[11] = sum % 2;
  return eo;
}
function epFromSlice(s) {
  // Unrank: the 4 positions holding slice edges, largest first.
  const pos = [];
  let rem = s;
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (Cnk(p + 1, k) <= rem) p++;
    pos.push(p);
    rem -= Cnk(p, k);
  }
  pos.sort((a, b) => a - b);
  const ep = new Array(12);
  let si = 0, ni = 0;
  for (let i = 0; i < 12; i++) {
    if (si < 4 && pos[si] === i) { ep[i] = 8 + si; si++; }
    else { ep[i] = ni; ni++; }
  }
  return ep;
}
const ID_CP = [0, 1, 2, 3, 4, 5, 6, 7];
const ID_EP = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const ZERO_CO = [0, 0, 0, 0, 0, 0, 0, 0];
const ZERO_EO = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
// Edge permutation of a G1 cube with the given ep8 (non-slice order) and sl (slice order).
function epFromG1(ep8, sl) {
  const p8 = unlehmer(ep8, 8), p4 = unlehmer(sl, 4);
  const ep = new Array(12);
  for (let i = 0; i < 8; i++) ep[i] = p8[i];
  for (let i = 0; i < 4; i++) ep[8 + i] = 8 + p4[i];
  return ep;
}

// ---------- Runtime move tables ----------
// TWM[tw*18+m], FLM[fl*18+m], SLM[sl*18+m], CPM[cp*18+m] over all 18 moves;
// EPM2[ep8*10+i], SLM2[sl*10+i] over the 10 phase-2 moves only.
const TWM = new Int32Array(2187 * 18);
const FLM = new Int32Array(2048 * 18);
const SLM = new Int32Array(495 * 18);
const CPM = new Int32Array(40320 * 18);
const EPM2 = new Int32Array(40320 * 10);
const SLM2 = new Int32Array(24 * 10);
function buildMoveTables() {
  for (let tw = 0; tw < 2187; tw++) {
    const co = coFromTwist(tw);
    for (let m = 0; m < 18; m++) {
      const mv = MOVE[m], nc = new Array(8);
      for (let i = 0; i < 8; i++) nc[i] = (co[mv.cp[i]] + mv.co[i]) % 3;
      TWM[tw * 18 + m] = twistOf(nc);
    }
  }
  for (let fl = 0; fl < 2048; fl++) {
    const eo = eoFromFlip(fl);
    for (let m = 0; m < 18; m++) {
      const mv = MOVE[m], ne = new Array(12);
      for (let i = 0; i < 12; i++) ne[i] = (eo[mv.ep[i]] + mv.eo[i]) % 2;
      FLM[fl * 18 + m] = flipOf(ne);
    }
  }
  for (let sl = 0; sl < 495; sl++) {
    const ep = epFromSlice(sl);
    for (let m = 0; m < 18; m++) {
      const mv = MOVE[m], ne = new Array(12);
      for (let i = 0; i < 12; i++) ne[i] = ep[mv.ep[i]];
      SLM[sl * 18 + m] = sliceOf(ne);
    }
  }
  for (let p = 0; p < 40320; p++) {
    const cp = unlehmer(p, 8);
    for (let m = 0; m < 18; m++) {
      const mv = MOVE[m], nc = new Array(8);
      for (let i = 0; i < 8; i++) nc[i] = cp[mv.cp[i]];
      CPM[p * 18 + m] = lehmer(nc);
    }
  }
  for (let e = 0; e < 40320; e++) {
    const ep = epFromG1(e, 0);
    for (let i = 0; i < 10; i++) {
      const mv = MOVE[P2MOVES[i]], ne = new Array(12);
      for (let j = 0; j < 12; j++) ne[j] = ep[mv.ep[j]];
      EPM2[e * 10 + i] = ep8Of(ne);
    }
  }
  for (let s = 0; s < 24; s++) {
    const ep = epFromG1(0, s);
    for (let i = 0; i < 10; i++) {
      const mv = MOVE[P2MOVES[i]], ne = new Array(12);
      for (let j = 0; j < 12; j++) ne[j] = ep[mv.ep[j]];
      SLM2[s * 10 + i] = slOf(ne);
    }
  }
}

// ---------- BFS pruning tables ----------
// PRUN_ST[slice*2187+twist]: moves to reach (slice 494, twist 0), ignoring flip.
// PRUN_SF[slice*2048+flip]: moves to reach (slice 494, flip 0), ignoring twist.
// P2CP[sl*40320+cp], P2EP[sl*40320+ep8]: phase-2 moves to reach (sl 0, cp/ep8 0).
const PRUN_ST = new Int8Array(495 * 2187).fill(-1);
const PRUN_SF = new Int8Array(495 * 2048).fill(-1);
const P2CP = new Int8Array(24 * 40320).fill(-1);
const P2EP = new Int8Array(24 * 40320).fill(-1);
function bfs(tab, nStates, start, nextFn, nMoves) {
  tab[start] = 0;
  const q = [start];
  let head = 0;
  while (head < q.length) {
    const s = q[head++];
    const d = tab[s];
    for (let m = 0; m < nMoves; m++) {
      const ns = nextFn(s, m);
      if (tab[ns] < 0) { tab[ns] = d + 1; q.push(ns); }
    }
  }
  return q.length;
}
function buildPruningTables() {
  bfs(PRUN_ST, 495 * 2187, 494 * 2187 + 0, (s, m) => {
    const sl = (s / 2187) | 0, tw = s % 2187;
    return SLM[sl * 18 + m] * 2187 + TWM[tw * 18 + m];
  }, 18);
  bfs(PRUN_SF, 495 * 2048, 494 * 2048 + 0, (s, m) => {
    const sl = (s / 2048) | 0, fl = s % 2048;
    return SLM[sl * 18 + m] * 2048 + FLM[fl * 18 + m];
  }, 18);
  bfs(P2CP, 24 * 40320, 0, (s, i) => {
    const sl = (s / 40320) | 0, cp = s % 40320;
    return SLM2[sl * 10 + i] * 40320 + CPM[cp * 18 + P2MOVES[i]];
  }, 10);
  bfs(P2EP, 24 * 40320, 0, (s, i) => {
    const sl = (s / 40320) | 0, ep = s % 40320;
    return SLM2[sl * 10 + i] * 40320 + EPM2[ep * 10 + i];
  }, 10);
}

// ---------- Search ----------
// Node budget: every search budget is a node count only (never the clock).
let nodesUsed = 0;
let nodeLimit = 0;
let outOfNodes = false;
function tick() {
  if (++nodesUsed > nodeLimit) { outOfNodes = true; return false; }
  return true;
}
// Run fn with a node allowance; returns {result, used, exhausted}.
function runWithNodes(allowance, fn) {
  const before = nodesUsed;
  nodeLimit = before + allowance;
  outOfNodes = false;
  const result = fn();
  return { result, used: nodesUsed - before, exhausted: outOfNodes };
}

// Edge permutation tracked through the phase-1 search (mutable, apply/undo per move).
const EP = new Array(12);
const EPT = new Array(12);
function resetEP(ep) { for (let i = 0; i < 12; i++) EP[i] = ep[i]; }
function epApply(m) {
  const p = MOVE[m].ep;
  for (let i = 0; i < 12; i++) EPT[i] = EP[p[i]];
  for (let i = 0; i < 12; i++) EP[i] = EPT[i];
}
function epUndo(m) { epApply(INV[m]); }

// ---------- Phase 2 ----------
// IDA* over (cp, ep8, sl) with the 10 phase-2 moves; bound = max(P2CP, P2EP).
const p2path = [];
function p2Bound(cp, ep, sl) {
  const a = P2CP[sl * 40320 + cp], b = P2EP[sl * 40320 + ep];
  return a > b ? a : b;
}
function p2DFS(cp, ep, sl, left, lastFace) {
  if (!tick()) return false;
  if (left === 0) return cp === 0 && ep === 0 && sl === 0;
  if (p2Bound(cp, ep, sl) > left) return false;
  for (let i = 0; i < 10; i++) {
    const m = P2MOVES[i], f = (m / 3) | 0;
    if (f === lastFace) continue;
    p2path.push(m);
    if (p2DFS(CPM[cp * 18 + m], EPM2[ep * 10 + i], SLM2[sl * 10 + i], left - 1, f)) return true;
    p2path.pop();
    if (outOfNodes) return false;
  }
  return false;
}
// Shortest phase-2 solution of length <= maxLen, or null. Sets outOfNodes on budget.
function p2Solve(cp, ep, sl, maxLen) {
  if (maxLen < 0) return null;
  const b = p2Bound(cp, ep, sl);
  if (b > maxLen) return null;
  for (let d = b; d <= maxLen; d++) {
    p2path.length = 0;
    if (p2DFS(cp, ep, sl, d, -1)) return p2path.slice();
    if (outOfNodes) return null;
  }
  return null;
}

// ---------- Phase 1 ----------
const p1path = [];
function p1Bound(tw, fl, sl) {
  const a = PRUN_ST[sl * 2187 + tw], b = PRUN_SF[sl * 2048 + fl];
  return a > b ? a : b;
}
// Try phase 2 from the current G1 state; on success appends its moves to p1path.
function tryPhase2(cp, T) {
  const r = p2Solve(cp, ep8Of(EP), slOf(EP), T - p1path.length);
  if (r) { for (const m of r) p1path.push(m); return true; }
  return false;
}
// Ascending: paths of exactly `left` more moves; phase 2 only at leaves already in G1.
function p1AscDFS(tw, fl, sl, cp, left, lastFace, T) {
  if (!tick()) return false;
  if (left === 0) {
    if (tw === 0 && fl === 0 && sl === 494) return tryPhase2(cp, T);
    return false;
  }
  if (p1Bound(tw, fl, sl) > left) return false;
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    epApply(m);
    p1path.push(m);
    if (p1AscDFS(TWM[tw * 18 + m], FLM[fl * 18 + m], SLM[sl * 18 + m], CPM[cp * 18 + m], left - 1, f, T)) return true;
    p1path.pop();
    epUndo(m);
    if (outOfNodes) return false;
  }
  return false;
}
// Deep-first: paths of up to `left` more moves; phase 2 at every node already in G1.
function p1DeepDFS(tw, fl, sl, cp, left, lastFace, T) {
  if (!tick()) return false;
  if (tw === 0 && fl === 0 && sl === 494) {
    if (tryPhase2(cp, T)) return true;
    if (outOfNodes) return false;
  }
  if (left === 0) return false;
  if (p1Bound(tw, fl, sl) > left) return false;
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    epApply(m);
    p1path.push(m);
    if (p1DeepDFS(TWM[tw * 18 + m], FLM[fl * 18 + m], SLM[sl * 18 + m], CPM[cp * 18 + m], left - 1, f, T)) return true;
    p1path.pop();
    epUndo(m);
    if (outOfNodes) return false;
  }
  return false;
}
let searchCompleted = false;
// Ascending search for a solution of total length <= T (phase-1 depths 0..12).
// Returns moves[] or null. searchCompleted is true only when the whole search
// finished without a solution, which proves no solution of length <= T exists.
function searchAscending(T, start) {
  searchCompleted = false;
  for (let d1 = 0; d1 <= 12 && d1 <= T; d1++) {
    resetEP(start.ep);
    p1path.length = 0;
    if (p1AscDFS(start.tw, start.fl, start.sl, start.cp, d1, -1, T)) return p1path.slice();
    if (outOfNodes) return null;
  }
  searchCompleted = true;
  return null;
}
// Deep-first search for a solution of total length <= T (phase-1 depth <= 12).
function searchDeep(T, start) {
  searchCompleted = false;
  resetEP(start.ep);
  p1path.length = 0;
  if (p1DeepDFS(start.tw, start.fl, start.sl, start.cp, 12, -1, T)) return p1path.slice();
  if (outOfNodes) return null;
  searchCompleted = true;
  return null;
}

// ---------- Per-cube solve: secure a solution, then shorten cheaply ----------
// Phase A secures any solution of length <= 22 (40% of the cube budget).
// Phase B shortens one target at a time, each with a SMALL capped slice, and
// stops at the first failure -- proving "no shorter solution exists" is
// exhaustive and must never be allowed to drain the shared node pool, or the
// later cubes are left with nothing (that is what emptied i010 in the first
// full run: the pool hit 0 before the last cube). Unused budget rolls to the
// next cube via carry; the pool is shared across all 10 cubes.
const SHORTEN_CAP = 1_000_000;
const TOTAL_NODE_BUDGET = 100_000_000;
let pool = TOTAL_NODE_BUDGET;
let carry = 0;
let cubesLeft = 10; // set by main() before each cube; guarantees a fair share per cube
function solveCube(cube) {
  const tw = twistOf(cube.co), fl = flipOf(cube.eo), sl = sliceOf(cube.ep), cp = cpOf(cube.cp);
  if (tw === 0 && fl === 0 && sl === 494 && cp === 0 && cube.ep.every((e, i) => e === i)) return [];
  const start = { tw, fl, sl, cp, ep: cube.ep.slice() };
  // Fair share: never take more than an equal share of the remaining pool, so a
  // hard early cube cannot starve the later ones. Carry is capped so it cannot
  // inflate one cube's budget to the whole pool.
  const fairShare = Math.ceil(pool / Math.max(1, cubesLeft));
  const cubeBudget = Math.min(10_000_000 + Math.min(carry, 5_000_000), fairShare, pool);
  const beforeCube = nodesUsed;
  let best = null;
  // Phase A: target 22, ascending with 60% of the slice, then deep-first with the rest.
  const a22 = Math.floor(0.40 * cubeBudget);
  let r = runWithNodes(Math.floor(a22 * 0.6), () => searchAscending(22, start));
  if (r.result) best = r.result;
  else if (r.exhausted) {
    r = runWithNodes(Math.max(0, a22 - r.used), () => searchDeep(22, start));
    if (r.result) best = r.result;
  }
  // Phase B: shorten, one target at a time, small capped slices, stop at first failure.
  if (best) {
    for (let target = 21; target >= 14; target--) {
      const remaining = cubeBudget - (nodesUsed - beforeCube);
      if (remaining <= 0) break;
      const avail = Math.min(SHORTEN_CAP, remaining);
      r = runWithNodes(avail, () => searchAscending(target, start));
      if (r.result) { best = r.result; if (best.length <= 14) break; }
      else break; // completed (proven none <= target) or exhausted: keep best, stop
    }
  }
  if (!best) {
    // Safety net: secure any solution at all with a deep-first search at target 24,
    // capped by this cube's fair share so it cannot starve the remaining cubes.
    const fairShare2 = Math.ceil(pool / Math.max(1, cubesLeft));
    const rest = Math.max(0, fairShare2 - (nodesUsed - beforeCube));
    const r2 = runWithNodes(Math.min(rest, 20_000_000), () => searchDeep(24, start));
    if (r2.result) best = r2.result;
  }
  const used = nodesUsed - beforeCube;
  carry += Math.max(0, cubeBudget - used);
  pool -= used;
  return best || [];
}

// ---------- Main ----------
function main() {
  buildMoveTables();
  buildPruningTables();
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(I).sort();
  for (let n = 0; n < ids.length; n++) {
    const id = ids[n];
    cubesLeft = ids.length - n;
    const s = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const cube = fromFacelets(s);
    let moves = [];
    if (cube) moves = solveCube(cube);
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  }
}
main();
