import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import {
  cancelTransfer,
  clearFinished,
  hasActiveTransfer,
  isIdle,
  keepWaiting,
  parseProgress,
  recheck,
  runTransfer,
  useTransferStore,
  type Transfer,
} from './useTransferStore';

vi.mock('@tauri-apps/api/core', () => {
  let counter = 0;
  return {
    invoke: vi.fn(),
    Channel: class {
      id = ++counter;
    },
  };
});

const mocked = vi.mocked(invoke);
const tasks = () => useTransferStore.getState().tasks;
const args = { repoPath: '/demo', remote: 'origin', branch: 'main' };
const interrupted = {
  success: false,
  code: 128,
  stderr: 'unexpected disconnect',
  stdout: '',
  target: { remote: 'origin', branch: 'main', oid: 'a'.repeat(40) },
};

beforeEach(() => {
  mocked.mockReset();
  useTransferStore.setState({ tasks: [] });
});

describe('Git transfers', () => {
  it('shows the current phase and waits for remote confirmation after upload', () => {
    expect(parseProgress('Writing objects:  68% (301/442), 31.2 MiB | 2.4 MiB/s')).toEqual({
      phase: 'writing',
      percent: 68,
      detail: '(301/442), 31.2 MiB | 2.4 MiB/s',
    });
    expect(parseProgress('Writing objects: 100% (442/442), done.')).toMatchObject({
      phase: 'waiting',
      percent: undefined,
    });
    expect(parseProgress('remote: Resolving deltas: 85% (102/120)')).toMatchObject({
      phase: 'resolving',
      percent: 85,
    });
    expect(parseProgress('Receiving objects:  7% (7/100)')).toMatchObject({ phase: 'receiving', percent: 7 });
    expect(parseProgress('unknown message')).toEqual({});
  });

  it('measures inactivity from dispatch and the last progress event, excluding queue time', () => {
    const task: Transfer = {
      id: 1,
      path: '/demo',
      operation: 'push',
      status: 'running',
      phase: 'starting',
      started: 1_000,
      lastActivity: 6_000,
      lines: [],
    };
    expect(isIdle(task, 35_999, 30)).toBe(false);
    expect(isIdle(task, 36_000, 30)).toBe(true);

    const uploading = { ...task, lastActivity: 40_000, lines: ['Writing objects: 10%'] };
    expect(isIdle(uploading, 159_999, 30)).toBe(false);
    expect(isIdle(uploading, 160_000, 30)).toBe(true);
  });

  it('isolates tasks and cancels only the selected command', async () => {
    let finish!: (r: unknown) => void;
    mocked.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    const running = runTransfer('push', args);
    const { id, channelId } = tasks()[0];
    const { progress } = mocked.mock.calls[0][1] as { progress: { onmessage: (line: string) => void } };
    for (let i = 0; i < 100; i++) progress.onmessage('Counting objects: ' + i + '%');
    expect(tasks()[0].lines).toHaveLength(80);
    expect(isIdle(tasks()[0], tasks()[0].lastActivity + 120_000, 30)).toBe(true);
    keepWaiting(id);
    expect(isIdle(tasks()[0], Date.now(), 30)).toBe(false);
    await expect(runTransfer('pull', args)).rejects.toThrow();
    mocked.mockResolvedValueOnce({ success: true });
    await runTransfer('pull', { repoPath: '/another' });
    clearFinished();
    expect(tasks().map((t) => t.id)).toEqual([id]);
    mocked.mockResolvedValueOnce(true);
    await cancelTransfer(id);
    expect(mocked).toHaveBeenLastCalledWith('cancel_git_transfer', { id: channelId });
    finish({ ...interrupted, code: -2 });
    mocked.mockResolvedValueOnce(true);
    expect((await running).success).toBe(true);
    expect(tasks()[0].status).toBe('verified');
    expect(hasActiveTransfer('/demo')).toBe(false);
    expect(mocked).toHaveBeenLastCalledWith('git_check_push', {
      repoPath: '/demo',
      target: interrupted.target,
      progress: expect.objectContaining({ id: expect.any(Number) }),
      timeoutSecs: 10,
    });
  });

  it('allows cancelling an in-flight push verification', async () => {
    let finishCheck!: (result: boolean | null) => void;
    mocked.mockResolvedValueOnce({ ...interrupted, code: -2 }).mockReturnValueOnce(
      new Promise<boolean | null>((resolve) => {
        finishCheck = resolve;
      })
    );
    const running = runTransfer('push', args);
    await vi.waitFor(() => expect(tasks()[0].status).toBe('checking'));
    expect(hasActiveTransfer('/demo')).toBe(true);
    expect(hasActiveTransfer('/other')).toBe(false);
    const checkChannelId = tasks()[0].channelId;
    mocked.mockResolvedValueOnce(true);
    await cancelTransfer(tasks()[0].id);
    expect(mocked).toHaveBeenLastCalledWith('cancel_git_transfer', { id: checkChannelId });
    finishCheck(null);
    const res = await running;
    expect(res.success).toBe(false);
    expect(tasks()[0].status).toBe('unknown');
    expect(hasActiveTransfer('/demo')).toBe(false);
  });

  it('limits concurrent transfers and removes cancelled work from the queue', async () => {
    const complete: (() => void)[] = [];
    mocked.mockImplementation(
      () =>
        new Promise((resolve) => {
          complete.push(() => resolve({ success: true }));
        })
    );
    const work = Array.from({ length: 6 }, (_, n) => runTransfer('pull', { repoPath: '/' + n }));
    expect(mocked).toHaveBeenCalledTimes(4);
    expect(tasks()[0].status).toBe('queued');
    await cancelTransfer(tasks()[0].id);
    expect((await work[5]).code).toBe(-2);
    complete[0]();
    await work[0];
    expect(mocked).toHaveBeenCalledTimes(5);
    for (const done of complete.slice(1)) done();
    await Promise.all(work);
    expect(tasks().every((task) => task.finished)).toBe(true);
  });

  it('rechecks an uncertain result without issuing another push', async () => {
    mocked.mockResolvedValueOnce(interrupted).mockRejectedValueOnce('offline');
    expect((await runTransfer('push', args)).success).toBe(false);
    expect(tasks()[0].status).toBe('unknown');
    mocked.mockResolvedValueOnce(false);
    expect(await recheck(tasks()[0])).toBe(false);
    expect(tasks()[0].status).toBe('different');
    mocked.mockResolvedValueOnce(true);
    expect(await recheck(tasks()[0])).toBe(true);
    expect(mocked).toHaveBeenLastCalledWith('git_check_push', {
      repoPath: '/demo',
      target: interrupted.target,
      progress: expect.objectContaining({ id: expect.any(Number) }),
    });
    expect(mocked.mock.calls.filter(([cmd]) => cmd === 'git_push')).toHaveLength(1);
  });

  it('does not reinterpret rejections or guess a target for ambiguous pushes', async () => {
    mocked.mockResolvedValueOnce({ ...interrupted, stderr: '[rejected] non-fast-forward' });
    await runTransfer('push', args);
    expect(tasks()[0].status).toBe('failed');
    mocked.mockResolvedValueOnce({ ...interrupted, target: null });
    await runTransfer('push', args);
    expect(tasks()[0].status).toBe('unknown');
    expect(mocked).toHaveBeenCalledTimes(2);
  });
});
