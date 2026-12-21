import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Tag, X } from 'lucide-react';
import {
  labelColorClass,
  MAX_LABEL_CHARS,
  MAX_LABELS,
  mergeLabels,
  validateLabel,
} from '../../lib/labels';

interface ImportLabelsFieldProps {
  labels: string[];
  inputValue: string;
  onInputChange: (value: string) => void;
  onChange: (labels: string[]) => void;
  suggestions: string[];
  disabled?: boolean;
}

export function ImportLabelsField({
  labels,
  inputValue,
  onInputChange,
  onChange,
  suggestions,
  disabled = false,
}: ImportLabelsFieldProps) {
  const { t } = useTranslation('dashboard');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const availableSuggestions = useMemo(() => {
    const selectedKeys = new Set(labels.map((l) => l.toLowerCase()));
    const query = inputValue.trim().toLowerCase();
    return suggestions
      .filter(
        (name) =>
          !selectedKeys.has(name.toLowerCase()) &&
          (!query || name.toLowerCase().includes(query))
      )
      .slice(0, 8);
  }, [labels, suggestions, inputValue]);

  const addLabel = (raw: string) => {
    const result = validateLabel(raw);
    if (!result.ok) {
      if (result.reason === 'tooLong') {
        setErrorMsg(t('addModal.labels.tooLong', { max: MAX_LABEL_CHARS }));
      } else if (result.reason === 'invalidChars') {
        setErrorMsg(t('addModal.labels.invalidChars'));
      }
      return;
    }

    const exists = labels.some((l) => l.toLowerCase() === result.value.toLowerCase());
    if (!exists && labels.length >= MAX_LABELS) {
      setErrorMsg(t('addModal.labels.maxReached', { max: MAX_LABELS }));
      return;
    }

    setErrorMsg(null);
    onChange(mergeLabels(labels, [result.value]));
    onInputChange('');
  };

  const handleRemove = (labelToRemove: string) => {
    setErrorMsg(null);
    onChange(labels.filter((l) => l !== labelToRemove));
  };

  return (
    <div className="space-y-2 pt-1">
      <div className="flex items-center justify-between">
        <label className="text-xs font-semibold text-gray-700 dark:text-gray-300 flex items-center gap-1.5">
          <Tag className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
          <span>{t('addModal.labels.title')}</span>
        </label>
        <span className="text-[11px] font-mono text-gray-400">
          {t('addModal.labels.counter', { count: labels.length, max: MAX_LABELS })}
        </span>
      </div>

      {labels.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {labels.map((label) => (
            <span
              key={label}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] border font-medium ${labelColorClass(
                label
              )}`}
            >
              <span>{label}</span>
              <button
                type="button"
                disabled={disabled}
                onClick={() => handleRemove(label)}
                aria-label={t('addModal.labels.removeTooltip', { label })}
                className="opacity-60 hover:opacity-100 hover:text-rose-600 disabled:opacity-30"
              >
                <X className="w-2.5 h-2.5" />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="flex gap-2">
        <input
          type="text"
          value={inputValue}
          disabled={disabled}
          onChange={(e) => {
            if (errorMsg) setErrorMsg(null);
            onInputChange(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.stopPropagation();
              addLabel(inputValue);
            }
          }}
          placeholder={t('addModal.labels.placeholder')}
          className="flex-1 h-8 px-3 text-xs bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg outline-none focus:border-teal-500 disabled:opacity-50"
        />
        <button
          type="button"
          disabled={disabled || !inputValue.trim()}
          onClick={() => addLabel(inputValue)}
          className="px-3 h-8 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 border border-gray-200 dark:border-gray-700 rounded-lg text-xs font-medium text-gray-700 dark:text-gray-200 inline-flex items-center gap-1 disabled:opacity-50 shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>{t('addModal.labels.add')}</span>
        </button>
      </div>

      {errorMsg && (
        <p className="text-[11px] text-rose-600 dark:text-rose-400" role="alert">
          {errorMsg}
        </p>
      )}

      {availableSuggestions.length > 0 && labels.length < MAX_LABELS && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-gray-400">{t('addModal.labels.suggestions')}</span>
          {availableSuggestions.map((sug) => (
            <button
              key={sug}
              type="button"
              disabled={disabled}
              onClick={() => addLabel(sug)}
              className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded text-[11px] border border-dashed border-gray-300 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:border-teal-500 hover:text-teal-700 dark:hover:text-teal-300 hover:bg-teal-50/60 dark:hover:bg-teal-950/40 transition-colors disabled:opacity-40"
            >
              <Plus className="w-2.5 h-2.5" />
              <span>{sug}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
