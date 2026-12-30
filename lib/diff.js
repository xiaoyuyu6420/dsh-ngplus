// 零依赖的行级 diff：给 0.3.0 M8（回退前文件 diff 预览）用。
// 只做「预览」：对超大文件 / 超多行直接放弃（tooManyLines / truncated），不做完整补丁，不写盘。

/** 粗判二进制：前 8000 字节里出现 NUL。 */
export function isProbablyBinary(buf) {
  if (!Buffer.isBuffer(buf)) return false;
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i += 1) if (buf[i] === 0) return true;
  return false;
}

/** 统一换行后按行切开；末尾换行不产生空行。 */
export function splitLines(text) {
  const norm = String(text ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (norm === "") return [];
  const arr = norm.split("\n");
  if (arr.length > 0 && arr[arr.length - 1] === "") arr.pop();
  return arr;
}

/**
 * 行级差异（LCS）。
 * @returns {{added:number|null, removed:number|null, hunks:Array<{oldStart:number,newStart:number,lines:Array<{t:" "|"+"|"-",s:string}>}>, truncated:boolean, tooManyLines:boolean}}
 */
export function diffLines(beforeText, afterText, options = {}) {
  const maxLines = options.maxLines ?? 800;
  const maxOutputLines = options.maxOutputLines ?? 160;
  const context = options.context ?? 3;
  const a = splitLines(beforeText ?? "");
  const b = splitLines(afterText ?? "");
  const empty = (flags) => ({ added: null, removed: null, hunks: [], truncated: true, tooManyLines: false, ...flags });
  if (a.length > maxLines || b.length > maxLines) return empty({ tooManyLines: true });

  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA -= 1; endB -= 1; }
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const n = midA.length;
  const m = midB.length;

  const seq = [];
  // 公共前缀（上下文）
  for (let i = 0; i < start; i += 1) seq.push({ t: " ", s: a[i], o: i + 1, n: i + 1 });

  let oi = start + 1;
  let ni = start + 1;
  let added = 0;
  let removed = 0;
  if (n === 0) {
    for (const line of midB) { seq.push({ t: "+", s: line, o: oi, n: ni }); ni += 1; added += 1; }
  } else if (m === 0) {
    for (const line of midA) { seq.push({ t: "-", s: line, o: oi, n: ni }); oi += 1; removed += 1; }
  } else {
    // 后缀 DP：dp[i*(m+1)+j] = LCS(midA[i..], midB[j..])
    const stride = m + 1;
    const dp = new Int32Array((n + 1) * stride);
    for (let i = n - 1; i >= 0; i -= 1) {
      for (let j = m - 1; j >= 0; j -= 1) {
        dp[i * stride + j] = midA[i] === midB[j]
          ? dp[(i + 1) * stride + j + 1] + 1
          : Math.max(dp[(i + 1) * stride + j], dp[i * stride + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (midA[i] === midB[j]) {
        seq.push({ t: " ", s: midA[i], o: oi, n: ni });
        i += 1; j += 1; oi += 1; ni += 1;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + j + 1]) {
        seq.push({ t: "-", s: midA[i], o: oi, n: ni });
        i += 1; oi += 1; removed += 1;
      } else {
        seq.push({ t: "+", s: midB[j], o: oi, n: ni });
        j += 1; ni += 1; added += 1;
      }
    }
    for (; i < n; i += 1) { seq.push({ t: "-", s: midA[i], o: oi, n: ni }); oi += 1; removed += 1; }
    for (; j < m; j += 1) { seq.push({ t: "+", s: midB[j], o: oi, n: ni }); ni += 1; added += 1; }
  }
  // 公共后缀（上下文）
  const tailLen = a.length - endA;
  for (let k = 0; k < tailLen; k += 1) seq.push({ t: " ", s: a[endA + k], o: endA + k + 1, n: endB + k + 1 });

  // 变更区间 + 上下文，合并重叠
  const ranges = [];
  for (let i = 0; i < seq.length; i += 1) {
    if (seq[i].t === " ") continue;
    const from = Math.max(0, i - context);
    const to = Math.min(seq.length - 1, i + context);
    const last = ranges[ranges.length - 1];
    if (last !== undefined && from <= last[1] + 1) last[1] = Math.max(last[1], to);
    else ranges.push([from, to]);
  }

  const hunks = [];
  let truncated = false;
  let budget = maxOutputLines;
  for (const [from, to] of ranges) {
    if (budget <= 0) { truncated = true; break; }
    const lines = [];
    for (let i = from; i <= to; i += 1) {
      if (budget <= 0) { truncated = true; break; }
      lines.push({ t: seq[i].t, s: seq[i].s });
      budget -= 1;
    }
    if (lines.length > 0) hunks.push({ oldStart: seq[from].o, newStart: seq[from].n, lines });
    if (truncated) break;
  }
  return { added, removed, hunks, truncated, tooManyLines: false };
}
