import { useCallback, useEffect, useRef, useState } from "react";
import { getFileTree, getVaultIndex } from "../lib/vaultApi";
import type { FileNode, VaultIndex } from "../types";

const INDEX_REFRESH_DELAY_MS = 1800;

const EMPTY_INDEX: VaultIndex = {
  revision: 0,
  notes: [],
  backlinks: {},
  tags: {},
  graph_nodes: [],
  graph_edges: [],
  assets: {},
};

export interface ScheduledRefreshOptions {
  includeTree?: boolean;
  forceIndex?: boolean;
}

export function useVaultData() {
  const [tree, setTree] = useState<FileNode[]>([]);
  const [vaultIndex, setVaultIndex] = useState<VaultIndex>(EMPTY_INDEX);
  const latestIndexRef = useRef<VaultIndex>(EMPTY_INDEX);
  const timerRef = useRef<number | null>(null);
  const scheduledRef = useRef({ includeTree: false, forceIndex: false });

  const refreshIndex = useCallback(async (vPath: string, force = false) => {
    const known = force ? undefined : latestIndexRef.current.revision;
    const next = await getVaultIndex(vPath, known);
    if (next && next.revision >= latestIndexRef.current.revision) {
      latestIndexRef.current = next;
      setVaultIndex(next);
    }
    return latestIndexRef.current;
  }, []);

  const refreshVault = useCallback(
    async (vPath: string) => {
      const [nextTree, nextIndex] = await Promise.all([
        getFileTree(vPath),
        refreshIndex(vPath),
      ]);
      setTree(nextTree);
      return { tree: nextTree, index: nextIndex };
    },
    [refreshIndex]
  );

  const cancelScheduledRefresh = useCallback(() => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
    scheduledRef.current = { includeTree: false, forceIndex: false };
  }, []);

  const scheduleIndexRefresh = useCallback(
    (vPath: string, options: ScheduledRefreshOptions = {}) => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      scheduledRef.current.includeTree ||= options.includeTree ?? false;
      scheduledRef.current.forceIndex ||= options.forceIndex ?? false;
      timerRef.current = window.setTimeout(async () => {
        const { includeTree, forceIndex } = scheduledRef.current;
        cancelScheduledRefresh();
        try {
          const [nextTree] = await Promise.all([
            includeTree ? getFileTree(vPath) : null,
            refreshIndex(vPath, forceIndex),
          ]);
          if (nextTree) setTree(nextTree);
        } catch (err) {
          console.error("Failed to refresh vault index:", err);
        }
      }, INDEX_REFRESH_DELAY_MS);
    },
    [refreshIndex, cancelScheduledRefresh]
  );

  useEffect(() => cancelScheduledRefresh, [cancelScheduledRefresh]);

  return {
    tree,
    vaultIndex,
    refreshIndex,
    refreshVault,
    scheduleIndexRefresh,
    cancelScheduledRefresh,
  };
}
