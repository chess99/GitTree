import { describe, expect, it } from 'vitest';
import {
  collapseLabelSpace,
  labelCatalog,
  labelColorClass,
  mergeLabels,
  validateLabel,
} from './labels';

describe('labels', () => {
  it('collapses surrounding and repeated spaces', () => {
    expect(collapseLabelSpace('  work   in   progress ')).toBe('work in progress');
  });

  it('validates label length and allowed characters', () => {
    expect(validateLabel('  Backend   API  ')).toEqual({ ok: true, value: 'Backend API' });
    expect(validateLabel('量化-策略 1')).toEqual({ ok: true, value: '量化-策略 1' });
    expect(validateLabel('   ')).toEqual({ ok: false, reason: 'empty' });
    expect(validateLabel('a'.repeat(25))).toEqual({ ok: false, reason: 'tooLong' });
    expect(validateLabel('bad#tag')).toEqual({ ok: false, reason: 'invalidChars' });
  });

  it('merges labels case-insensitively without duplicates up to max limit', () => {
    expect(mergeLabels(['Work', 'Backend'], ['work', 'Frontend', '  frontend  '])).toEqual([
      'Work',
      'Backend',
      'Frontend',
    ]);
    expect(
      mergeLabels(['L1', 'L2', 'L3', 'L4', 'L5', 'L6'], ['L7', 'L8', 'L9'])
    ).toHaveLength(8);
  });

  it('counts labels case-insensitively and sorts by count', () => {
    const catalog = labelCatalog([
      { labels: ['Work', 'home'] },
      { labels: ['work'] },
      { labels: [] },
    ]);
    expect(catalog).toEqual([
      { name: 'Work', count: 2 },
      { name: 'home', count: 1 },
    ]);
  });

  it('keeps the same color for the same label regardless of case', () => {
    expect(labelColorClass('Work')).toBe(labelColorClass('work'));
    expect(labelColorClass('Work').length).toBeGreaterThan(0);
  });
});
