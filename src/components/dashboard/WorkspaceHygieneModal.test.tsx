import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import toast from 'react-hot-toast';
import i18n from '../../i18n';
import { tauriApi } from '../../lib/tauri';
import { useConfirmStore } from '../../stores/useConfirmStore';
import { useWorkspaceStore } from '../../stores/useWorkspaceStore';
import type { RepoHygieneReport, WorkspaceHygieneSummary } from '../../types';
import { WorkspaceHygieneModal } from './WorkspaceHygieneModal';

const busy = { name: 'topic/active', tip: 'abc', worktreePath: '/work/linked' };
const free = { name: 'topic/old', tip: 'def', worktreePath: null };
const success = { success: true, code: 0, stdout: '', stderr: '' };

function scan(gone: RepoHygieneReport['goneUpstreamBranches'], merged: string[] = []): WorkspaceHygieneSummary {
  return {
    globalName: '', globalEmail: '', scannedRepos: 1, totalGitDirBytes: 0,
    identityMismatchCount: 0, largeRepoCount: 0,
    staleBranchRepoCount: Number(merged.length > 0 || gone.some((b) => !b.worktreePath)),
    reports: [{
      projectId: 'app', projectName: 'app', localPath: '/app', localUserName: null,
      localUserEmail: null, identityMismatch: false, gitDirSizeBytes: 0, largeGitDir: false,
      mergedStaleBranches: merged, goneUpstreamBranches: gone, error: null,
    }],
  };
}

beforeEach(async () => {
  await i18n.changeLanguage('en-US');
  vi.spyOn(useConfirmStore.getState(), 'openConfirm').mockResolvedValue({ confirmed: true, checked: false });
  vi.spyOn(useWorkspaceStore.getState(), 'refreshSingleProject').mockResolvedValue(undefined);
  vi.spyOn(toast, 'error').mockReturnValue('error');
  vi.spyOn(toast, 'success').mockReturnValue('success');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('explains the worktree lock without offering to delete a checked-out branch', async () => {
  vi.spyOn(tauriApi, 'scanWorkspaceHygiene').mockResolvedValue(scan([busy]));
  render(<WorkspaceHygieneModal isOpen onClose={vi.fn()} />);
  expect(await screen.findByText(/topic\/active is checked out in \/work\/linked/)).toBeVisible();
  expect(screen.queryByRole('button', { name: /Clean Gone/ })).toBeNull();
});

it('confirms and force-deletes only available missing-upstream branches', async () => {
  vi.spyOn(tauriApi, 'scanWorkspaceHygiene').mockResolvedValueOnce(scan([busy, free])).mockResolvedValue(scan([busy]));
  const remove = vi.spyOn(tauriApi, 'gitDeleteBranch').mockResolvedValue(success);
  render(<WorkspaceHygieneModal isOpen onClose={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Clean Gone (1)' }));
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('missing upstreams')));
  const confirm = vi.mocked(useConfirmStore.getState().openConfirm).mock.calls[0][0];
  expect(confirm.message).toContain(free.name);
  expect(confirm.message).not.toContain(busy.name);
  expect(remove).toHaveBeenCalledTimes(1);
  expect(remove).toHaveBeenCalledWith('/app', free.name, true, undefined, free.tip);
  expect(screen.queryByRole('button', { name: /Clean Gone/ })).toBeNull();
});

it('reports individual Git errors and stale scans even after a partial success', async () => {
  vi.spyOn(tauriApi, 'scanWorkspaceHygiene').mockResolvedValue(scan([
    free, { ...free, name: 'changed' }, { ...free, name: 'done' },
  ]));
  vi.spyOn(tauriApi, 'gitDeleteBranch')
    .mockResolvedValueOnce({ ...success, success: false, stderr: 'error: cannot lock ref' })
    .mockRejectedValueOnce('BRANCH_CLEANUP_CHANGED')
    .mockResolvedValueOnce(success);
  render(<WorkspaceHygieneModal isOpen onClose={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Clean Gone (3)' }));
  expect(await screen.findByText(/cannot lock ref/)).toHaveTextContent(free.name);
  expect(screen.getByText(/upstream changed/)).toHaveTextContent('changed');
  expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Failed to delete 2 of 3'));
  expect(toast.success).not.toHaveBeenCalled();
  expect(screen.getByText(/deleted: done/)).toBeVisible();
});

it('keeps merged cleanup non-forcing and preserves the Git refusal', async () => {
  vi.spyOn(tauriApi, 'scanWorkspaceHygiene').mockResolvedValue(scan([], ['feature']));
  const remove = vi.spyOn(tauriApi, 'gitDeleteBranch')
    .mockResolvedValue({ ...success, success: false, stderr: 'branch is not fully merged' });
  render(<WorkspaceHygieneModal isOpen onClose={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Delete Merged (1)' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('branch is not fully merged');
  expect(remove).toHaveBeenCalledWith('/app', 'feature', false, undefined, undefined);
});
