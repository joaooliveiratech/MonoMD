export interface WordSegment {
  text: string;
  changed: boolean;
}

export interface SideBySideRow {
  kind: "same" | "add" | "del" | "mod";
  leftLineNo: number | null;
  rightLineNo: number | null;
  leftText: string;
  rightText: string;
  leftTokens?: WordSegment[];
  rightTokens?: WordSegment[];
  hunkId?: number;
}

export interface DiffHunk {
  id: number;
  oldLines: string[];
  newLines: string[];
  /** 0-based line range in the current (right) document */
  rightStart: number;
  rightEnd: number;
}

function lcsMatrix<T>(a: T[], b: T[]): number[][] {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }
  return dp;
}

export function computeWordDiff(
  oldLine: string,
  newLine: string
): { leftTokens: WordSegment[]; rightTokens: WordSegment[] } {
  const tokenize = (s: string) => s.match(/\S+|\s+/g) || [];
  const a = tokenize(oldLine);
  const b = tokenize(newLine);

  if (a.length * b.length > 40_000) {
    return {
      leftTokens: [{ text: oldLine, changed: oldLine !== newLine }],
      rightTokens: [{ text: newLine, changed: oldLine !== newLine }],
    };
  }

  const dp = lcsMatrix(a, b);
  const leftTokens: WordSegment[] = [];
  const rightTokens: WordSegment[] = [];

  const pushSeg = (arr: WordSegment[], text: string, changed: boolean) => {
    if (!text) return;
    const last = arr[arr.length - 1];
    if (last && last.changed === changed) {
      last.text += text;
    } else {
      arr.push({ text, changed });
    }
  };

  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      pushSeg(leftTokens, a[i], false);
      pushSeg(rightTokens, b[j], false);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      pushSeg(leftTokens, a[i], true);
      i++;
    } else {
      pushSeg(rightTokens, b[j], true);
      j++;
    }
  }
  while (i < a.length) {
    pushSeg(leftTokens, a[i], true);
    i++;
  }
  while (j < b.length) {
    pushSeg(rightTokens, b[j], true);
    j++;
  }

  return { leftTokens, rightTokens };
}

export function computeSideBySideDiff(
  oldText: string,
  newText: string
): { rows: SideBySideRow[]; hunks: DiffHunk[] } {
  const a = oldText.split(/\r?\n/);
  const b = newText.split(/\r?\n/);

  // Fast-path: strip identical prefix and suffix lines so small edits in large
  // documents (1,000+ lines) only run LCS on the tiny changed middle window.
  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && a[prefix] === b[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  type Op = { type: "same" | "del" | "add"; leftIdx?: number; rightIdx?: number };
  const ops: Op[] = [];

  for (let k = 0; k < prefix; k++) {
    ops.push({ type: "same", leftIdx: k, rightIdx: k });
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);

  if (midA.length * midB.length <= 250_000) {
    const dp = lcsMatrix(midA, midB);
    let i = 0;
    let j = 0;
    while (i < midA.length && j < midB.length) {
      if (midA[i] === midB[j]) {
        ops.push({ type: "same", leftIdx: prefix + i, rightIdx: prefix + j });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        ops.push({ type: "del", leftIdx: prefix + i });
        i++;
      } else {
        ops.push({ type: "add", rightIdx: prefix + j });
        j++;
      }
    }
    while (i < midA.length) ops.push({ type: "del", leftIdx: prefix + i++ });
    while (j < midB.length) ops.push({ type: "add", rightIdx: prefix + j++ });
  } else {
    const maxMid = Math.max(midA.length, midB.length);
    for (let k = 0; k < maxMid; k++) {
      if (k < midA.length && k < midB.length && midA[k] === midB[k]) {
        ops.push({ type: "same", leftIdx: prefix + k, rightIdx: prefix + k });
      } else {
        if (k < midA.length) ops.push({ type: "del", leftIdx: prefix + k });
        if (k < midB.length) ops.push({ type: "add", rightIdx: prefix + k });
      }
    }
  }

  for (let k = 0; k < suffix; k++) {
    ops.push({
      type: "same",
      leftIdx: a.length - suffix + k,
      rightIdx: b.length - suffix + k,
    });
  }

  const rows: SideBySideRow[] = [];
  const hunks: DiffHunk[] = [];
  let idx = 0;

  while (idx < ops.length) {
    if (ops[idx].type === "same") {
      const op = ops[idx];
      rows.push({
        kind: "same",
        leftLineNo: (op.leftIdx ?? 0) + 1,
        rightLineNo: (op.rightIdx ?? 0) + 1,
        leftText: a[op.leftIdx ?? 0],
        rightText: b[op.rightIdx ?? 0],
      });
      idx++;
      continue;
    }

    // Collect contiguous block of dels and adds as one hunk
    const delIndices: number[] = [];
    const addIndices: number[] = [];
    while (idx < ops.length && ops[idx].type !== "same") {
      if (ops[idx].type === "del" && ops[idx].leftIdx !== undefined) {
        delIndices.push(ops[idx].leftIdx!);
      } else if (ops[idx].type === "add" && ops[idx].rightIdx !== undefined) {
        addIndices.push(ops[idx].rightIdx!);
      }
      idx++;
    }

    const hunkId = hunks.length;
    const rightStart =
      addIndices.length > 0
        ? addIndices[0]
        : rows.length > 0
          ? rows[rows.length - 1].rightLineNo ?? 0
          : 0;
    const rightEnd =
      addIndices.length > 0 ? addIndices[addIndices.length - 1] + 1 : rightStart;

    hunks.push({
      id: hunkId,
      oldLines: delIndices.map((li) => a[li]),
      newLines: addIndices.map((ri) => b[ri]),
      rightStart,
      rightEnd,
    });

    const pairCount = Math.max(delIndices.length, addIndices.length);
    for (let k = 0; k < pairCount; k++) {
      const li = delIndices[k];
      const ri = addIndices[k];
      if (li !== undefined && ri !== undefined) {
        const { leftTokens, rightTokens } = computeWordDiff(a[li], b[ri]);
        rows.push({
          kind: "mod",
          leftLineNo: li + 1,
          rightLineNo: ri + 1,
          leftText: a[li],
          rightText: b[ri],
          leftTokens,
          rightTokens,
          hunkId,
        });
      } else if (li !== undefined) {
        rows.push({
          kind: "del",
          leftLineNo: li + 1,
          rightLineNo: null,
          leftText: a[li],
          rightText: "",
          hunkId,
        });
      } else if (ri !== undefined) {
        rows.push({
          kind: "add",
          leftLineNo: null,
          rightLineNo: ri + 1,
          leftText: "",
          rightText: b[ri],
          hunkId,
        });
      }
    }
  }

  return { rows, hunks };
}

export function applyHunkRestore(currentText: string, hunk: DiffHunk): string {
  const lines = currentText.split(/\r?\n/);
  const before = lines.slice(0, hunk.rightStart);
  const after = lines.slice(hunk.rightEnd);
  return [...before, ...hunk.oldLines, ...after].join("\n");
}
