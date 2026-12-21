import { useState } from 'react';
import { ArrowUpCircle, ExternalLink, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import toast from 'react-hot-toast';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { tauriApi } from '../../lib/tauri';
import { useWorkspaceStore } from '../../stores/useWorkspaceStore';

function formatPublishedDate(raw: string | null | undefined, language: string): string | null {
  if (!raw) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  try {
    return new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(parsed);
  } catch {
    return parsed.toISOString().slice(0, 10);
  }
}

export function UpdateModal() {
  const { t, i18n } = useTranslation(['settings', 'common']);
  const { updateInfo, isUpdateModalOpen, closeUpdateModal, skipUpdateVersion } = useWorkspaceStore(
    useShallow((s) => ({
      updateInfo: s.updateInfo,
      isUpdateModalOpen: s.isUpdateModalOpen,
      closeUpdateModal: s.closeUpdateModal,
      skipUpdateVersion: s.skipUpdateVersion,
    }))
  );

  const [progress, setProgress] = useState<number | null>(null);
  const installing = progress !== null;
  useEscapeKey(isUpdateModalOpen && !installing, closeUpdateModal);

  if (!isUpdateModalOpen || !updateInfo) return null;

  const publishedDate = formatPublishedDate(updateInfo.publishedAt, i18n.language);
  const notes = updateInfo.releaseNotes?.trim();

  const handleInstall = async () => {
    setProgress(0);
    try {
      await tauriApi.installUpdate(updateInfo.latestVersion, setProgress);
    } catch {
      toast.error(t('settings:update.installFailed'));
      setProgress(null);
    }
  };

  const handleOpenDownload = async () => {
    try {
      await tauriApi.openExternalUrl(updateInfo.releaseUrl);
      closeUpdateModal();
    } catch (e: unknown) {
      toast.error(t('settings:update.openDownloadFailed', { error: String(e) }));
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 select-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="update-modal-title"
    >
      <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden flex flex-col max-h-[82vh]">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-gray-100 dark:border-gray-800 shrink-0">
          <div className="flex items-center gap-2">
            <ArrowUpCircle className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
            <h2
              id="update-modal-title"
              className="text-sm font-bold text-gray-900 dark:text-gray-100"
            >
              {t('settings:update.modalTitle')}
            </h2>
          </div>
          <button
            type="button"
            disabled={installing}
            onClick={closeUpdateModal}
            aria-label={t('common:actions.close')}
            className="p-1 rounded-md text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto text-xs">
          <div className="p-3.5 rounded-xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200/80 dark:border-teal-800/70 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-gray-900 dark:text-gray-100">
                {t('settings:update.versionTransition', {
                  current: updateInfo.currentVersion,
                  latest: updateInfo.latestVersion,
                })}
              </span>
              {publishedDate && (
                <span className="text-[11px] text-gray-500 dark:text-gray-400">
                  {t('settings:update.publishedAt', { date: publishedDate })}
                </span>
              )}
            </div>
            {updateInfo.releaseName && (
              <div className="text-[11px] text-teal-700 dark:text-teal-300 font-medium">
                {updateInfo.releaseName}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="font-semibold text-gray-700 dark:text-gray-300">
              {t('settings:update.releaseNotes')}
            </div>
            <div className="p-3.5 rounded-xl bg-gray-50 dark:bg-gray-950/60 border border-gray-200/80 dark:border-gray-800 max-h-60 overflow-y-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-gray-700 dark:text-gray-300 select-text">
              {notes || t('settings:update.noReleaseNotes')}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 px-5 py-3 border-t border-gray-100 dark:border-gray-800 bg-gray-50/50 dark:bg-gray-950/30 shrink-0 text-xs">
          <button
            type="button"
            disabled={installing}
            onClick={() => skipUpdateVersion(updateInfo.latestVersion)}
            className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 font-medium"
          >
            {t('settings:update.skipVersion')}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={installing}
              onClick={() => void handleOpenDownload()}
              className="px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 text-teal-700 dark:text-teal-300 hover:underline disabled:opacity-50"
            >
              <span>{t('settings:update.downloadButton')}</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </button>
            {updateInfo.canInstall && (
              <button
                type="button"
                disabled={installing}
                onClick={() => void handleInstall()}
                className="px-4 py-1.5 bg-teal-600 hover:bg-teal-700 text-white rounded-lg font-semibold disabled:opacity-60"
              >
                {t(installing ? 'settings:update.installing' : 'settings:update.install')}
                {installing && progress > 0 && progress < 100 && ` ${progress}%`}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
