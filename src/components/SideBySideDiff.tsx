import type { ReactNode } from "react";
import type { DiffHunk, SideBySideRow } from "../lib/diff";
import { t, useLanguage } from "../i18n";

interface SideBySideDiffProps {
  diff: { rows: SideBySideRow[]; hunks: DiffHunk[] };
  leftLabel: string;
  rightLabel: string;
  renderHunkActions?: (hunk: DiffHunk) => ReactNode;
}

function DiffCode({
  text,
  tokens,
  markClassName,
}: {
  text: string;
  tokens: SideBySideRow["leftTokens"];
  markClassName: string;
}) {
  if (!tokens) return <span className="sbs-code">{text || " "}</span>;
  return (
    <span className="sbs-code">
      {tokens.map((token, idx) =>
        token.changed ? (
          <mark key={idx} className={markClassName}>
            {token.text}
          </mark>
        ) : (
          <span key={idx}>{token.text}</span>
        )
      )}
    </span>
  );
}

export function SideBySideDiff({
  diff,
  leftLabel,
  rightLabel,
  renderHunkActions,
}: SideBySideDiffProps) {
  useLanguage();
  const seenHunks = new Set<number>();

  return (
    <div className="sbs-diff-container">
      <div className="sbs-diff-header">
        <span>{leftLabel}</span>
        <span>{rightLabel}</span>
      </div>
      <div className="sbs-diff-rows">
        {diff.rows.map((row, idx) => {
          const startsHunk = row.hunkId !== undefined && !seenHunks.has(row.hunkId);
          if (row.hunkId !== undefined) seenHunks.add(row.hunkId);
          const hunk = row.hunkId !== undefined ? diff.hunks[row.hunkId] : null;
          return (
            <div key={idx}>
              {startsHunk && hunk && (
                <div className="sbs-hunk-bar">
                  <span className="sbs-hunk-label">
                    {t("history.hunkLabel", { num: hunk.id + 1 })}
                  </span>
                  {renderHunkActions && (
                    <div className="sbs-hunk-actions">{renderHunkActions(hunk)}</div>
                  )}
                </div>
              )}
              <div className={`sbs-row sbs-${row.kind}`}>
                <div className="sbs-cell sbs-left">
                  <span className="sbs-ln">{row.leftLineNo ?? ""}</span>
                  <DiffCode text={row.leftText} tokens={row.leftTokens} markClassName="sbs-word-del" />
                </div>
                <div className="sbs-cell sbs-right">
                  <span className="sbs-ln">{row.rightLineNo ?? ""}</span>
                  <DiffCode text={row.rightText} tokens={row.rightTokens} markClassName="sbs-word-add" />
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
