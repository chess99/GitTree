import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import i18n from '../../i18n';
import { useTransferStore, type Transfer } from '../../stores/useTransferStore';
import { TransferPanel } from './TransferPanel';

beforeEach(async () => {
  await i18n.changeLanguage('zh-CN');
  const now = Date.now();
  const upload: Transfer = {
    id: 1,
    operation: 'push',
    path: '/example/project',
    destination: 'origin/main',
    status: 'running',
    phase: 'writing',
    percent: 68,
    lines: ['Writing objects: 68%'],
    started: now - 160000,
    lastActivity: now - 125000,
  };
  useTransferStore.setState({
    tasks: [upload, { ...upload, id: 2, destination: 'origin/feature', path: '/example/other', status: 'done', finished: now }],
  });
});

afterEach(() => {
  cleanup();
  useTransferStore.setState({ tasks: [] });
});

it('shows a stalled transfer, keeps it running and clears only completed tasks', () => {
  render(<TransferPanel />);
  fireEvent.click(screen.getByRole('button', { name: 'Git 任务' }));
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '68');
  expect(screen.getByText('origin/main')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '继续等待' }));
  expect(screen.queryByText('继续等待')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '清除已结束任务' }));
  expect(useTransferStore.getState().tasks.map((task) => task.status)).toEqual(['running']);
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.getByRole('button', { name: 'Git 任务' })).toHaveAttribute('aria-expanded', 'false');
});

it('exposes the cancel button while verifying an interrupted push', () => {
  const now = Date.now();
  useTransferStore.setState({
    tasks: [
      {
        id: 3,
        channelId: 99,
        operation: 'push',
        path: '/example/project',
        destination: 'origin/main',
        status: 'checking',
        phase: 'waiting',
        lines: [],
        started: now - 5000,
        lastActivity: now - 1000,
      },
    ],
  });
  render(<TransferPanel />);
  fireEvent.click(screen.getByRole('button', { name: 'Git 任务' }));
  expect(screen.getByRole('button', { name: '取消任务' })).toBeEnabled();
});
