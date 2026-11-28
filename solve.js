// A faster drop-in for makefun-diff 1.0.0: run(input) returns exactly the patch
// makefun-diff 1.0.0 returns for { old, new }, computed with integer line ids
// and a banded Myers search instead of jsdiff-style path objects.
//
// The rule reproduced (the reference's own header): a text is cut after every
// "\n" (a "\r" is part of its line; a last line with no "\n" is a line too, and
// is not equal to the same text with one). The common prefix of the lines is
// kept, then the common suffix of the lines left. Between them, Myers's greedy
// search runs from the first lines: for d = 0, 1, 2, ... and each diagonal
// k = x - y, the furthest point a path of d edits reaches on k extends the
// (d-1)-point on k - 1 by one deletion or the one on k + 1 by one insertion,
// whichever reaches further into the old text, the deletion on a tie; a move
// past either text's end is no candidate, and no edge diagonal is pruned. From
// that point every run of lines equal in both is followed as far as it goes.
// The first path to reach both ends is the script. The patch then lists, per
// hunk (change runs at most 6 kept lines apart, up to 3 kept lines of context
// around each run), its deletions before its insertions, and a line that ends
// its text with no newline is written with one and followed by a "%" line.
//
// The search here runs in a band around the final diagonal kF = aLen - bLen:
// at level d only diagonals with |k - kF| <= dHat - d are computed, where dHat
// is an upper bound on the edit distance (from a common subsequence built out
// of unique-line anchors and greedy segment matches: any common subsequence
// of length L gives dHat = aLen + bLen - 2L >= the true distance). Inside the
// band every value equals the unbanded search's: a band diagonal's two
// predecessors are in the previous level's band or are diagonals the full
// search does not have either, and the winning path itself stays in the band
// (its diagonal at level d is within the remaining edits of kF). If the end
// is not reached by dHat (the bound was wrong), the search is redone with
// dHat = aLen + bLen, the full width.

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;
const KEEP = '=';
const DELETE = '-';
const INSERT = '+';

/** In the search, a diagonal with no path. */
const NONE = -2;

/**
 * A text's lines without their "\n": parts[i] is line i's text, count the line
 * count, and lastHasNl whether the last line carries a "\n" (it does not only
 * when the text is non-empty and does not end in one). Every line but the last
 * carries one.
 */
function splitLines(text) {
  const parts = text.split('\n');
  const bare = parts[parts.length - 1] !== '';
  return { parts, count: bare ? parts.length : parts.length - 1, lastHasNl: !bare };
}

/**
 * An upper bound on the middle slices' edit distance: aLen + bLen - 2L for a
 * common subsequence of length L, built from lines unique in both middles
 * (anchors: their longest chain increasing in both texts) and greedy in-order
 * matches inside the segments between anchors.
 */
function estimateD(aIds, aOff, aLen, bIds, bOff, bLen, numIds) {
  const cntA = new Int32Array(numIds);
  const cntB = new Int32Array(numIds);
  for (let i = 0; i < aLen; i++) cntA[aIds[aOff + i]]++;
  for (let j = 0; j < bLen; j++) cntB[bIds[bOff + j]]++;
  // B-middle positions per id, CSR layout.
  const csr = new Int32Array(numIds + 1);
  for (let i = 0; i < numIds; i++) csr[i + 1] = csr[i] + cntB[i];
  const pos = new Int32Array(bLen);
  const fill = new Int32Array(numIds);
  for (let j = 0; j < bLen; j++) {
    const id = bIds[bOff + j];
    pos[csr[id] + fill[id]++] = j;
  }
  // Greedy in-order matches of aIds[a0..a1) against bIds[b0..b1) positions.
  const seg = (a0, a1, b0, b1) => {
    let p = b0;
    let c = 0;
    for (let i = a0; i < a1; i++) {
      const id = aIds[aOff + i];
      const s = csr[id];
      const e = csr[id + 1];
      let lo = s;
      let hi = e;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (pos[mid] < p) lo = mid + 1;
        else hi = mid;
      }
      if (lo < e && pos[lo] < b1) {
        c++;
        p = pos[lo] + 1;
      }
    }
    return c;
  };
  // Anchor candidates: lines unique in both middles, in A order with their B
  // positions; their longest increasing chain (patience, with parent links).
  const candA = new Int32Array(aLen);
  const candB = new Int32Array(aLen);
  let candN = 0;
  for (let i = 0; i < aLen; i++) {
    const id = aIds[aOff + i];
    if (cntA[id] === 1 && cntB[id] === 1) {
      candA[candN] = i;
      candB[candN] = pos[csr[id]];
      candN++;
    }
  }
  const tails = new Int32Array(candN);
  const tailVal = new Int32Array(candN);
  const parent = new Int32Array(candN).fill(-1);
  let chain = 0;
  for (let i = 0; i < candN; i++) {
    const v = candB[i];
    let lo = 0;
    let hi = chain;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tailVal[mid] < v) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) parent[i] = tails[lo - 1];
    tails[lo] = i;
    tailVal[lo] = v;
    if (lo === chain) chain++;
  }
  const anchors = new Int32Array(chain);
  for (let i = tails[chain - 1], t = chain - 1; t >= 0; t--, i = parent[i]) anchors[t] = i;
  let L = 0;
  let pa = -1;
  let pb = -1;
  for (let t = 0; t < chain; t++) {
    const i = candA[anchors[t]];
    const j = candB[anchors[t]];
    L += 1 + seg(pa + 1, i, pb + 1, j);
    pa = i;
    pb = j;
  }
  L += seg(pa + 1, aLen, pb + 1, bLen);
  return aLen + bLen - 2 * L;
}

/**
 * The edit runs of the middle slices (aIds[aOff .. aOff+aLen) into
 * bIds[bOff .. bOff+bLen)) as flat [kind, count] pairs appended to `out`, by
 * the reference's search run in the band |k - kF| <= dHat - d (see the file
 * header). levels[d] holds, per band diagonal of that d, the last old line
 * consumed after its snake (NONE for no path); the winning path is walked
 * back with the same choice rule that built it. Returns false when the end
 * was not reached by dHat.
 */
function editRunsBanded(aIds, aOff, aLen, bIds, bOff, bLen, dHat, out) {
  const kF = aLen - bLen;
  const levels = [];
  const los = [];
  // d = 0: the snake from the start. Each level's array carries two NONE pads
  // at each end (values sit at j + 2), so predecessor reads at the band's
  // edges land on a pad instead of needing a bounds check.
  let x = -1;
  let y = -1;
  while (x + 1 < aLen && y + 1 < bLen && aIds[aOff + x + 1] === bIds[bOff + y + 1]) {
    x++;
    y++;
  }
  levels.push(new Int32Array([NONE, NONE, x, NONE, NONE]));
  los.push(0);
  if (x + 1 >= aLen && y + 1 >= bLen) {
    if (x + 1 > 0) out.push(KEEP, x + 1);
    return true;
  }
  let foundD = -1;
  let foundK = 0;
  for (let d = 1; d <= dHat; d++) {
    let kLo = Math.max(-d, kF - (dHat - d));
    let kHi = Math.min(d, kF + (dHat - d));
    if ((kLo + d) & 1) kLo++;
    if ((kHi + d) & 1) kHi--;
    const count = ((kHi - kLo) >> 1) + 1;
    const prev = levels[d - 1];
    const prevLo = los[d - 1];
    // Predecessor indices into prev (padded): delJ = baseDel + j, insJ =
    // baseIns + j, both always inside prev's padded length.
    const baseDel = (kLo - 1 - prevLo) / 2 + 2;
    const baseIns = (kLo + 1 - prevLo) / 2 + 2;
    const cur = new Int32Array(count + 4);
    cur[0] = NONE;
    cur[1] = NONE;
    cur[count + 2] = NONE;
    cur[count + 3] = NONE;
    levels.push(cur);
    los.push(kLo);
    let hit = false;
    for (let j = 0; j < count; j++) {
      const k = kLo + 2 * j;
      const delPath = prev[baseDel + j];
      const insPath = prev[baseIns + j];
      const canDel = delPath !== NONE && delPath + 1 < aLen;
      const canIns = insPath !== NONE && insPath - k < bLen;
      if (!canDel && !canIns) {
        cur[j + 2] = NONE;
        continue;
      }
      const byDel = canDel ? delPath + 1 : NONE;
      const byIns = canIns ? insPath : NONE;
      let cx = byDel >= byIns ? delPath + 1 : insPath;
      let cy = cx - k;
      while (cx + 1 < aLen && cy + 1 < bLen && aIds[aOff + cx + 1] === bIds[bOff + cy + 1]) {
        cx++;
        cy++;
      }
      cur[j + 2] = cx;
      if (cx + 1 >= aLen && cy + 1 >= bLen) {
        foundD = d;
        foundK = k;
        hit = true;
        break;
      }
    }
    if (hit) break;
  }
  if (foundD < 0) return false;

  // Walk the winning path back: at each d, the same choice rule over the
  // stored (d-1) level names the predecessor; the snake above it is the run
  // of kept lines between the point after its edit and the point it reached.
  const segKind = [];
  const segCount = [];
  let bx = levels[foundD][(foundK - los[foundD]) / 2 + 2];
  let k = foundK;
  for (let d = foundD; d >= 1; d--) {
    const prev = levels[d - 1];
    const prevLo = los[d - 1];
    const delPath = prev[(k - 1 - prevLo) / 2 + 2];
    const insPath = prev[(k + 1 - prevLo) / 2 + 2];
    const canDel = delPath !== NONE && delPath + 1 < aLen;
    const canIns = insPath !== NONE && insPath - k < bLen;
    if ((canDel ? delPath + 1 : NONE) >= (canIns ? insPath : NONE)) {
      const snake = bx - (delPath + 1);
      if (snake > 0) {
        segKind.push(KEEP);
        segCount.push(snake);
      }
      segKind.push(DELETE);
      segCount.push(1);
      bx = delPath;
      k -= 1;
    } else {
      const snake = bx - insPath;
      if (snake > 0) {
        segKind.push(KEEP);
        segCount.push(snake);
      }
      segKind.push(INSERT);
      segCount.push(1);
      bx = insPath;
      k += 1;
    }
  }
  if (bx + 1 > 0) {
    segKind.push(KEEP);
    segCount.push(bx + 1);
  }
  for (let i = segKind.length - 1; i >= 0; i--) out.push(segKind[i], segCount[i]);
  return true;
}

/** The middle slices' edit runs: the banded search, redone at full width if its bound was wrong. */
function editRuns(aIds, aOff, aLen, bIds, bOff, bLen, numIds, out) {
  const dHat = estimateD(aIds, aOff, aLen, bIds, bOff, bLen, numIds);
  if (!editRunsBanded(aIds, aOff, aLen, bIds, bOff, bLen, dHat, out)) {
    out.length = 0;
    if (!editRunsBanded(aIds, aOff, aLen, bIds, bOff, bLen, aLen + bLen, out)) {
      throw new Error('makefun-diff: the search ended without reaching both ends');
    }
  }
}

/** One line as the patch writes it: its op, the line, and a "%" line after it when it had no newline. */
function written(op, lines, idx) {
  const hasNl = idx < lines.count - 1 || lines.lastHasNl;
  const s = lines.parts[idx];
  return hasNl ? op + s + '\n' : op + s + '\n%\n';
}

/** makefun-diff 1.0.0's patch of input.old into input.new. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const A = splitLines(input.old);
  const B = splitLines(input.new);
  const n = A.count;
  const m = B.count;

  // One integer id per distinct line content. A last line with no newline is
  // a different line from the same content with one, so it is interned under
  // its content plus "\n" (no content holds one: split removed them), which
  // no with-newline line's key can equal.
  const intern = new Map();
  const aIds = new Int32Array(n);
  const bIds = new Int32Array(m);
  for (let i = 0; i < n; i++) {
    const s = A.parts[i];
    let id = intern.get(s);
    if (id === undefined) {
      id = intern.size;
      intern.set(s, id);
    }
    aIds[i] = id;
  }
  for (let i = 0; i < m; i++) {
    const s = B.parts[i];
    let id = intern.get(s);
    if (id === undefined) {
      id = intern.size;
      intern.set(s, id);
    }
    bIds[i] = id;
  }
  const internBare = (s) => {
    const key = s + '\n';
    let id = intern.get(key);
    if (id === undefined) {
      id = intern.size;
      intern.set(key, id);
    }
    return id;
  };
  if (n > 0 && !A.lastHasNl) aIds[n - 1] = internBare(A.parts[n - 1]);
  if (m > 0 && !B.lastHasNl) bIds[m - 1] = internBare(B.parts[m - 1]);

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  const maxPre = n < m ? n : m;
  while (prefix < maxPre && aIds[prefix] === bIds[prefix]) prefix++;
  let suffix = 0;
  const maxSuf = Math.min(n - prefix, m - prefix);
  while (suffix < maxSuf && aIds[n - 1 - suffix] === bIds[m - 1 - suffix]) suffix++;

  // The edit runs, flat [kind, count] pairs, adjacent runs of a kind merged.
  const flat = [];
  const pushRun = (kind, count) => {
    const last = flat.length - 2;
    if (last >= 0 && flat[last] === kind) flat[last + 1] += count;
    else flat.push(kind, count);
  };
  if (prefix > 0) pushRun(KEEP, prefix);
  const mid = [];
  editRuns(aIds, prefix, n - prefix - suffix, bIds, prefix, m - prefix - suffix, intern.size, mid);
  for (let i = 0; i < mid.length; i += 2) pushRun(mid[i], mid[i + 1]);
  if (suffix > 0) pushRun(KEEP, suffix);

  // The change runs: each a stretch of deletions and insertions between two
  // kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let i = 0; i < flat.length; i += 2) {
    const kind = flat[i];
    const count = flat[i + 1];
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DELETE) {
      c.dels += count;
      o += count;
      deleted += count;
    } else {
      c.ins += count;
      p += count;
      inserted += count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h === undefined ? undefined : h[h.length - 1];
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written(KEEP, A, at));
      for (let i = 0; i < c.dels; i++) out.push(written(DELETE, A, c.o + i));
      for (let i = 0; i < c.ins; i++) out.push(written(INSERT, B, c.p + i));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(KEEP, A, at));
  }
  return out.join('');
}
