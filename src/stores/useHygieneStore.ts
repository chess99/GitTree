import { create } from 'zustand';
import { tauriApi } from '../lib/tauri';
import type { HygieneAction, HygieneOutcome, RepoHygieneReport, WorkspaceHygieneSummary } from '../types';
import { useWorkspaceStore } from './useWorkspaceStore';

type Kind = HygieneAction['kind'];

export interface HygieneResult extends Omit<HygieneOutcome, 'report'> {
  kind: Kind;
  beforeBytes: number;
  afterBytes: number | null;
}

export function needsAttention(report: RepoHygieneReport) {
  return !!(report.error || report.identityMismatch || report.largeGitDir || report.branches.length);
}

export function summarize(reports: RepoHygieneReport[]) {
  return {
    scannedRepos: reports.length,
    totalGitDirBytes: reports.reduce((sum, report) => sum + report.gitDirSizeBytes, 0),
    identityMismatchCount: reports.filter((r) => r.identityMismatch).length,
    largeRepoCount: reports.filter((r) => r.largeGitDir).length,
    staleBranchRepoCount: reports.filter((r) => r.branches.some((b) => b.state === 'merged')).length,
  };
}

export function failed(result: HygieneResult) {
  return !!result.error || result.failures.length > 0;
}

interface HygieneState {
  scan: WorkspaceHygieneSummary | null;
  baseline: ReturnType<typeof summarize> | null;
  loading: boolean;
  scanError: string | null;
  pending: Record<string, Kind>;
  results: Record<string, HygieneResult[]>;
  rescan: () => Promise<void>;
  run: (report: RepoHygieneReport, action: HygieneAction) => Promise<void>;
  dismiss: (id: string, kind: Kind) => void;
}

// Keep active operations and failures across modal close/reopen, never on disk.
export const useHygieneStore = create<HygieneState>((set, get) => ({
  scan: null,
  baseline: null,
  loading: false,
  scanError: null,
  pending: {},
  results: {},

  rescan: async () => {
    if (get().loading || Object.keys(get().pending).length) return;
    set({ loading: true, scanError: null });
    try {
      const scan = await tauriApi.scanWorkspaceHygiene();
      set((state) => {
        const previous = new Map(state.scan?.reports.map((r) => [r.projectId, r.localPath]));
        const results: HygieneState['results'] = {};
        for (const { projectId, localPath } of scan.reports) {
          if (previous.get(projectId) !== localPath) continue;
          const errors = state.results[projectId]?.filter(failed);
          if (errors?.length) results[projectId] = errors;
        }
        return { scan, baseline: summarize(scan.reports), results, loading: false };
      });
    } catch (error) {
      set({ scanError: String(error), loading: false });
    }
  },

  run: async (report, action) => {
    const { projectId: id, localPath } = report;
    const { scan, pending, loading, scanError } = get();
    if (!scan?.reports.includes(report) || !report.trusted || report.error || pending[id] || loading || scanError) return;
    set({ pending: { ...pending, [id]: action.kind } });
    let result: HygieneOutcome;
    try {
      result = await tauriApi.runHygieneAction(id, localPath, action);
    } catch (error) {
      result = { report, error: String(error), deleted: [], failures: [] };
    }
    const { report: updated, ...outcome } = result;
    const entry: HygieneResult = {
      kind: action.kind, ...outcome, beforeBytes: report.gitDirSizeBytes,
      afterBytes: updated.error ? null : updated.gitDirSizeBytes,
    };
    // Apply to the latest scan, not the one captured before another repo finished.
    set((state) => {
      const remaining = { ...state.pending };
      delete remaining[id];
      const current = state.scan!;
      return {
        pending: remaining,
        scan: { ...current, reports: current.reports.map((r) => r === report ? updated : r) },
        results: {
          ...state.results,
          [id]: [entry, ...(state.results[id] ?? []).filter((prev) => prev.kind !== action.kind)],
        },
      };
    });
    if (result.deleted.length || action.kind === 'identity') {
      void useWorkspaceStore.getState().refreshSingleProject(id, true);
    }
  },

  dismiss: (id, kind) => set((state) => ({
    results: { ...state.results, [id]: state.results[id]?.filter((r) => r.kind !== kind) ?? [] },
  })),
}));
