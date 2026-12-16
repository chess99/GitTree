import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { invoke } from '@tauri-apps/api/core';
import { afterEach, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { useWorkspaceStore } from '../../stores/useWorkspaceStore';
import type { Project } from '../../types';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { ProjectCard } from './ProjectCard';

const checkout: Project = {
  id: 'child',
  name: 'child',
  localPath: '/repos/parent/child',
  remoteUrl: 'https://example.com/child.git',
  remoteHost: 'custom',
  projectStatus: 'dirty',
  gitStatus: {
    isRepo: true,
    currentBranch: 'main',
    unpushedCommits: 0,
    behindCommits: 1,
    uncommittedFiles: 43,
    hasRemote: true,
    upstream: 'origin/main',
    remoteUrl: 'https://example.com/child.git',
    lastChecked: '',
  },
  createdAt: '2026-01-01',
  lastSynced: null,
  lastActivity: null,
  favorite: false,
  archived: false,
  trusted: false,
  labels: ['Books'],
};

afterEach(() => {
  cleanup();
  vi.mocked(invoke).mockReset();
});

it('keeps folder actions and hides stale Git data and local deletion for a former checkout', async () => {
  await i18n.changeLanguage('en-US');
  const folder: Project = { ...checkout, projectStatus: 'not_configured' };
  const store = useWorkspaceStore.getState();
  useWorkspaceStore.setState({ projects: [checkout] });
  store.openRepoTab(checkout);
  store.toggleSelectProject(checkout.id);
  useWorkspaceStore.setState({ projects: [folder] });
  expect(useWorkspaceStore.getState().activeTabId).toBe('home');
  expect(useWorkspaceStore.getState().selectedProjectIds.size).toBe(0);
  render(<><ProjectCard project={folder} /><ConfirmDialog /></>);

  expect(screen.getByText('Not a Git repository')).toBeVisible();
  expect(screen.getByText('Books')).toBeVisible();
  expect(screen.queryByText('main')).not.toBeInTheDocument();
  expect(screen.queryByText('43')).not.toBeInTheDocument();
  expect(screen.queryByText('Untrusted')).not.toBeInTheDocument();
  expect(screen.queryByText('example.com/child.git')).not.toBeInTheDocument();
  fireEvent.doubleClick(screen.getByText('child'));
  expect(useWorkspaceStore.getState().activeTabId).toBe('home');
  vi.mocked(invoke).mockResolvedValue(undefined);
  fireEvent.click(screen.getByText(folder.localPath));
  expect(invoke).toHaveBeenCalledWith('open_in_finder', { path: folder.localPath });
  fireEvent.click(screen.getByTitle('More actions'));
  expect(screen.getByText('Copy Local Path')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Open Workspace Tab' })).toBeNull();
  fireEvent.click(screen.getByTitle('Remove from project list'));
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.queryByRole('checkbox')).toBeNull();
  fireEvent.click(dialog.getByRole('button', { name: 'Remove' }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('delete_project', {
    projectId: folder.id,
    deleteLocalFiles: false,
  }));
});
