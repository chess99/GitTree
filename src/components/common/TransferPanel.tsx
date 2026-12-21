import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  ArrowDownUp,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  LoaderCircle,
  X,
} from 'lucide-react';
import { useWorkspaceStore } from '../../stores/useWorkspaceStore';
import { confirmDialog } from '../../stores/useConfirmStore';
import { useRepoStore } from '../../stores/useRepoStore';
import {
  cancelTransfer,
  clearFinished,
  isIdle,
  keepWaiting,
  recheck,
  useTransferStore,
  type Transfer,
} from '../../stores/useTransferStore';

function useClock(active: boolean) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

function duration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

function basename(path: string) {
  return path.split(/[\\/]/).filter(Boolean).pop();
}

const action =
  'rounded-md px-2 py-1 text-xs text-teal-700 hover:bg-teal-50 dark:text-teal-300 dark:hover:bg-teal-900/40 disabled:opacity-50';

async function checkAgain(task: Transfer) {
  if (await recheck(task)) {
    void useWorkspaceStore.getState().refreshSingleProjectByPath(task.path);
    const repo = useRepoStore.getState();
    if (repo.currentRepoPath === task.path) void repo.loadRepoData({ silent: true });
  }
}

function TaskRow({ task, now, background }: { task: Transfer; now: number; background?: () => void }) {
  const { t } = useTranslation('common');
  const threshold = useWorkspaceStore((s) => s.settings.gitCommandTimeoutSecs);
  const idle = isIdle(task, now, threshold);
  const running = task.status === 'running';
  const cancellable = running || task.status === 'queued';
  const success = task.status === 'done' || task.status === 'verified';
  const warn = idle || ['unknown', 'different', 'failed'].includes(task.status);
  const busy = useTransferStore((s) => s.tasks.some((other) => other.path === task.path && !other.finished));
  const cancel = async () => {
    if (running && ['pull', 'clone', 'submodule_add', 'submodule_update'].includes(task.operation)) {
      const confirmed = await confirmDialog({
        title: t('transfer.cancel'),
        message: t('transfer.cancelWarning'),
        confirmText: t('transfer.cancel'),
        cancelText: t('transfer.wait'),
        danger: true,
      });
      if (!confirmed) return;
    }
    await cancelTransfer(task.id);
  };
  const label = t(`transfer.${task.status === 'running' ? task.phase : task.status}` as const);

  return (
    <section className="p-4 space-y-2 text-xs text-gray-700 dark:text-gray-200">
      <div className="flex items-center gap-2">
        {warn ? (
          <AlertCircle className="size-4 shrink-0 text-amber-500" />
        ) : success ? (
          <CheckCircle2 className="size-4 shrink-0 text-teal-600" />
        ) : task.finished ? (
          <X className="size-4 shrink-0" />
        ) : (
          <LoaderCircle className="size-4 shrink-0 animate-spin text-teal-600" />
        )}
        <strong className="truncate" title={task.path}>
          {basename(task.path)}
        </strong>
        <span className="shrink-0">{t(`transfer.${task.operation}` as const)}</span>
        <span className="truncate text-gray-500 dark:text-gray-400" title={task.destination}>
          {task.destination}
        </span>
        <span className="ml-auto tabular-nums">{duration((task.finished ?? now) - task.started)}</span>
      </div>
      <div className="flex items-center gap-2" role="status">
        <span>{label}</span>
        {running && task.percent !== undefined && (
          <span className="ml-auto tabular-nums">{task.percent}%</span>
        )}
      </div>
      {running && task.percent !== undefined && (
        <div
          role="progressbar"
          aria-label={label}
          aria-valuenow={task.percent}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-1.5 rounded-full overflow-hidden bg-gray-100 dark:bg-gray-800"
        >
          <div
            className="h-full rounded-full bg-teal-600 transition-[width]"
            style={{ width: task.percent + '%' }}
          />
        </div>
      )}
      {running && task.detail && (
        <div className="tabular-nums break-words text-gray-500 dark:text-gray-400">{task.detail}</div>
      )}
      {idle && (
        <p className="text-amber-700 dark:text-amber-300">
          {t('transfer.idle', { time: duration(now - task.lastActivity) })}
        </p>
      )}
      {task.lines.length > 0 && (
        <details>
          <summary className="cursor-pointer text-gray-500 dark:text-gray-400 hover:underline">
            {t('transfer.output')}
          </summary>
          <pre className="mt-2 select-text max-h-36 overflow-auto whitespace-pre-wrap break-all bg-gray-950 text-gray-100 p-2 rounded-lg text-[11px]">
            {task.lines.join('\n')}
          </pre>
        </details>
      )}
      {(cancellable || background || (task.target && !success)) && (
        <div className="flex justify-end items-center gap-1">
          {cancellable && (
            <button
              type="button"
              className={action + ' mr-auto !text-rose-600 dark:!text-rose-400'}
              onClick={() => void cancel()}
            >
              {t('transfer.cancel')}
            </button>
          )}
          {idle && (
            <button type="button" className={action} onClick={() => keepWaiting(task.id)}>
              {t('transfer.wait')}
            </button>
          )}
          {task.target && task.finished && !success && (
            <button type="button" disabled={busy} className={action} onClick={() => void checkAgain(task)}>
              {t('transfer.recheck')}
            </button>
          )}
          {background && (
            <button type="button" className={action} onClick={background}>
              {t(task.finished ? 'actions.close' : 'transfer.background')}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

export function TransferDialog({ task, onClose }: { task: Transfer; onClose: () => void }) {
  const now = useClock(true);
  const { t } = useTranslation('common');
  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t(`transfer.${task.operation}` as const)}
        className="w-full max-w-md rounded-2xl border border-gray-200 bg-white shadow-2xl dark:border-gray-800 dark:bg-gray-900"
      >
        <TaskRow task={task} now={now} background={onClose} />
      </div>
    </div>
  );
}

export function TransferPanel() {
  const { t } = useTranslation('common');
  const tasks = useTransferStore((s) => s.tasks);
  const threshold = useWorkspaceStore((s) => s.settings.gitCommandTimeoutSecs);
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!panel.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  const active = tasks.filter((task) => !task.finished);
  const now = useClock(active.length > 0);
  const stalled = active.find((task) => isIdle(task, now, threshold));
  const current = stalled ?? active.find((t) => t.status !== 'queued') ?? active[0] ?? tasks[0];
  if (!current) return null;
  const attention = stalled || tasks.some((t) => ['failed', 'unknown', 'different'].includes(t.status));

  return (
    <aside ref={panel} aria-label={t('transfer.title')} className="text-xs text-gray-800 dark:text-gray-100">
      {open && (
        <div className="fixed top-11 right-3 w-[min(410px,85vw)] rounded-xl border border-gray-200 bg-white shadow-xl dark:border-gray-700 dark:bg-gray-900">
          <div className="flex items-center justify-between border-b border-gray-200 px-4 py-2 dark:border-gray-800">
            <strong>{t('transfer.title')}</strong>
            <button
              type="button"
              className={action}
              disabled={active.length === tasks.length}
              onClick={() => {
                clearFinished();
                if (!active.length) setOpen(false);
              }}
            >
              {t('transfer.clear')}
            </button>
          </div>
          <div className="max-h-[55vh] overflow-auto divide-y divide-gray-100 dark:divide-gray-800">
            {[...active, ...tasks.filter((task) => task.finished)].map((task) => (
              <TaskRow key={task.id} task={task} now={now} />
            ))}
          </div>
        </div>
      )}
      <button
        type="button"
        aria-label={t('transfer.title')}
        title={t('transfer.title')}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1.5 h-7 px-2 rounded-lg bg-white dark:bg-gray-900 hover:bg-teal-50 dark:hover:bg-teal-950 border border-gray-200 dark:border-gray-700"
      >
        {attention ? (
          <AlertCircle className="size-4 text-amber-500" />
        ) : (
          <ArrowDownUp className="size-4 text-teal-600" />
        )}
        {active.length > 0 && (
          <>
            <span className="hidden xl:inline truncate max-w-28">{basename(current.path)}</span>
            <span className="truncate max-w-36">
              {stalled
                ? t('transfer.stalled')
                : t(`transfer.${current.status === 'running' ? current.phase : current.status}` as const)}
            </span>
            {current.status === 'running' && current.percent !== undefined && ` ${current.percent}%`}
            <span className="tabular-nums">{duration(now - current.started)}</span>
            {active.length > 1 && <span className="font-semibold">×{active.length}</span>}
          </>
        )}
        {open ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
      </button>
    </aside>
  );
}
