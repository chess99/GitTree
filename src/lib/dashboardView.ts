import type { Project, ProjectStatus } from '../types';
import { canUseGit, isNonRepo } from './projectStatus';

export type BoardDensity = 'detail' | 'simple';
export type BoardLayout = 'list' | 'grid';
export type BoardGroupBy = 'none' | 'label' | 'folder' | 'host';
export type BoardSortBy = 'favorite' | 'activity' | 'name' | 'dirty' | 'custom';
export type LabelMatchMode = 'any' | 'all';

export type WorktreeFilter = 'all' | 'clean' | 'dirty';
export type SyncFilter =
  | 'all'
  | 'synced'
  | 'out_of_sync'
  | 'needs_push'
  | 'needs_pull'
  | 'diverged'
  | 'ready'
  | 'local_only'
  | 'not_configured'
  | 'error';

export interface StatusFilterPair {
  worktreeFilter: WorktreeFilter;
  syncFilter: SyncFilter;
}

export interface DashboardFilterCriteria {
  searchQuery: string;
  worktreeFilter?: WorktreeFilter;
  syncFilter?: SyncFilter;
  /** Legacy single-status filter supported for backward compatibility in callers/tests. */
  statusFilter?: ProjectStatus | 'all';
  selectedLabels: string[];
  labelMatchMode?: LabelMatchMode;
  favoritesOnly: boolean;
  showArchived: boolean;
}

export function statusFilterToPair(statusFilter: ProjectStatus | 'all'): StatusFilterPair {
  switch (statusFilter) {
    case 'dirty':
      return { worktreeFilter: 'dirty', syncFilter: 'all' };
    case 'needs_sync':
      return { worktreeFilter: 'dirty', syncFilter: 'out_of_sync' };
    case 'synced':
      return { worktreeFilter: 'clean', syncFilter: 'synced' };
    case 'needs_push':
    case 'needs_pull':
    case 'diverged':
    case 'ready':
    case 'local_only':
    case 'not_configured':
    case 'error':
      return { worktreeFilter: 'all', syncFilter: statusFilter };
    case 'all':
    default:
      return { worktreeFilter: 'all', syncFilter: 'all' };
  }
}

export function resolveStatusFilterPair(criteria: {
  worktreeFilter?: WorktreeFilter;
  syncFilter?: SyncFilter;
  statusFilter?: ProjectStatus | 'all';
}): StatusFilterPair {
  const worktree = criteria.worktreeFilter ?? 'all';
  const sync = criteria.syncFilter ?? 'all';
  if (worktree !== 'all' || sync !== 'all') {
    return { worktreeFilter: worktree, syncFilter: sync };
  }
  if (criteria.statusFilter !== undefined) {
    return statusFilterToPair(criteria.statusFilter);
  }
  return { worktreeFilter: 'all', syncFilter: 'all' };
}

function isProjectWorktreeDirty(project: Project): boolean {
  return (
    project.projectStatus === 'dirty' ||
    project.projectStatus === 'needs_sync' ||
    (project.gitStatus?.uncommittedFiles ?? 0) > 0
  );
}

function matchesWorktreeFilter(project: Project, worktreeFilter: WorktreeFilter): boolean {
  if (worktreeFilter === 'all') return true;
  if (!canUseGit(project)) return false;
  const dirty = isProjectWorktreeDirty(project);
  return worktreeFilter === 'dirty' ? dirty : !dirty;
}

function matchesSyncFilter(project: Project, syncFilter: SyncFilter): boolean {
  if (syncFilter === 'all') return true;
  if (!canUseGit(project)) {
    const status = isNonRepo(project) ? 'not_configured' : 'error';
    return syncFilter === status;
  }

  const git = project.gitStatus;
  switch (syncFilter) {
    case 'synced':
      if (git) {
        return (
          git.hasRemote &&
          Boolean(git.upstream) &&
          git.unpushedCommits === 0 &&
          git.behindCommits === 0
        );
      }
      return project.projectStatus === 'synced';
    case 'needs_push':
      return project.projectStatus === 'needs_push' || (git?.unpushedCommits ?? 0) > 0;
    case 'needs_pull':
      return project.projectStatus === 'needs_pull' || (git?.behindCommits ?? 0) > 0;
    case 'diverged':
      return (
        project.projectStatus === 'diverged' ||
        ((git?.unpushedCommits ?? 0) > 0 && (git?.behindCommits ?? 0) > 0)
      );
    case 'out_of_sync':
      return (
        project.projectStatus === 'needs_sync' ||
        project.projectStatus === 'needs_push' ||
        project.projectStatus === 'needs_pull' ||
        project.projectStatus === 'diverged' ||
        (git?.unpushedCommits ?? 0) > 0 ||
        (git?.behindCommits ?? 0) > 0
      );
    case 'ready':
      if (git) {
        return git.hasRemote && !git.upstream;
      }
      return project.projectStatus === 'ready';
    case 'local_only':
      return project.projectStatus === 'local_only' || git?.hasRemote === false;
    case 'not_configured':
    case 'error':
      return false;
    default:
      return true;
  }
}

/** Apply active dashboard search, status, label, favorite, and archive filters consistently. */
export function filterProjects(
  projects: Project[],
  criteria: DashboardFilterCriteria
): Project[] {
  const {
    searchQuery,
    selectedLabels,
    labelMatchMode = 'any',
    favoritesOnly,
    showArchived,
  } = criteria;
  const { worktreeFilter, syncFilter } = resolveStatusFilterPair(criteria);

  return projects.filter((p) => {
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchesName = p.name.toLowerCase().includes(q);
      const matchesPath = p.localPath.toLowerCase().includes(q);
      const matchesRemote = (p.remoteUrl || '').toLowerCase().includes(q);
      const matchesBranch = canUseGit(p) && (p.gitStatus?.currentBranch || '').toLowerCase().includes(q);
      const matchesLabel = (p.labels || []).some((l) => l.toLowerCase().includes(q));
      if (!matchesName && !matchesPath && !matchesRemote && !matchesBranch && !matchesLabel) {
        return false;
      }
    }

    if (!matchesWorktreeFilter(p, worktreeFilter)) return false;
    if (!matchesSyncFilter(p, syncFilter)) return false;

    if (favoritesOnly && !p.favorite) return false;
    if (!showArchived && p.archived) return false;

    if (selectedLabels.length > 0) {
      const projectLabels = new Set((p.labels || []).map((l) => l.toLowerCase()));
      const matchesLabels =
        labelMatchMode === 'all'
          ? selectedLabels.every((sel) => projectLabels.has(sel.toLowerCase()))
          : selectedLabels.some((sel) => projectLabels.has(sel.toLowerCase()));
      if (!matchesLabels) return false;
    }

    return true;
  });
}

/** Keep only selected ids that are still visible under the active dashboard filters. */
export function pruneSelectedProjectIds(
  selectedIds: Iterable<string>,
  projects: Project[],
  criteria: DashboardFilterCriteria
): string[] {
  const visible = new Set(filterProjects(projects, criteria).filter(canUseGit).map((project) => project.id));
  const kept: string[] = [];
  for (const id of selectedIds) {
    if (visible.has(id)) kept.push(id);
  }
  return kept;
}

export type DashboardSubView = 'projects' | 'activity';

const WORKTREE_FILTERS = new Set<WorktreeFilter>(['all', 'clean', 'dirty']);
const SYNC_FILTERS = new Set<SyncFilter>([
  'all',
  'synced',
  'out_of_sync',
  'needs_push',
  'needs_pull',
  'diverged',
  'ready',
  'local_only',
  'not_configured',
  'error',
]);
const LEGACY_STATUS_FILTERS = new Set<ProjectStatus>([
  'not_configured',
  'local_only',
  'ready',
  'synced',
  'dirty',
  'needs_push',
  'needs_pull',
  'needs_sync',
  'diverged',
  'error',
]);

export interface DashboardViewPreference {
  density: BoardDensity;
  layout: BoardLayout;
  groupBy: BoardGroupBy;
  sortBy: BoardSortBy;
  worktreeFilter: WorktreeFilter;
  syncFilter: SyncFilter;
  selectedLabels: string[];
  labelMatchMode: LabelMatchMode;
  favoritesOnly: boolean;
  showArchived: boolean;
  searchQuery: string;
  dashboardView: DashboardSubView;
}

const DASHBOARD_VIEW_KEY = 'gittree.dashboard.view';
const WORKSPACE_SESSION_KEY = 'gittree.workspace.session';

export const DEFAULT_VIEW_PREF: DashboardViewPreference = {
  density: 'simple',
  layout: 'grid',
  groupBy: 'none',
  sortBy: 'favorite',
  worktreeFilter: 'all',
  syncFilter: 'all',
  selectedLabels: [],
  labelMatchMode: 'any',
  favoritesOnly: false,
  showArchived: false,
  searchQuery: '',
  dashboardView: 'projects',
};

function readPersistedStatusFilters(parsed: Record<string, unknown>): StatusFilterPair {
  const hasExplicitNew =
    typeof parsed.worktreeFilter === 'string' || typeof parsed.syncFilter === 'string';
  if (hasExplicitNew) {
    const worktreeFilter = WORKTREE_FILTERS.has(parsed.worktreeFilter as WorktreeFilter)
      ? (parsed.worktreeFilter as WorktreeFilter)
      : 'all';
    const syncFilter = SYNC_FILTERS.has(parsed.syncFilter as SyncFilter)
      ? (parsed.syncFilter as SyncFilter)
      : 'all';
    return { worktreeFilter, syncFilter };
  }

  if (typeof parsed.statusFilter === 'string' && LEGACY_STATUS_FILTERS.has(parsed.statusFilter as ProjectStatus)) {
    return statusFilterToPair(parsed.statusFilter as ProjectStatus);
  }
  return { worktreeFilter: 'all', syncFilter: 'all' };
}

function readLabelList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const label = item.trim();
    const key = label.toLowerCase();
    if (!label || seen.has(key)) continue;
    seen.add(key);
    labels.push(label);
    if (labels.length >= 40) break;
  }
  return labels;
}

export function readDashboardView(): DashboardViewPreference {
  try {
    const raw = localStorage.getItem(DASHBOARD_VIEW_KEY);
    if (!raw) return DEFAULT_VIEW_PREF;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const { worktreeFilter, syncFilter } = readPersistedStatusFilters(parsed);
    return {
      density: parsed.density === 'detail' ? 'detail' : 'simple',
      layout: parsed.layout === 'list' ? 'list' : 'grid',
      groupBy: ['none', 'label', 'folder', 'host'].includes(parsed.groupBy as string)
        ? (parsed.groupBy as BoardGroupBy)
        : 'none',
      sortBy: ['favorite', 'activity', 'name', 'dirty', 'custom'].includes(parsed.sortBy as string)
        ? (parsed.sortBy as BoardSortBy)
        : 'favorite',
      worktreeFilter,
      syncFilter,
      selectedLabels: readLabelList(parsed.selectedLabels),
      labelMatchMode: parsed.labelMatchMode === 'all' ? 'all' : 'any',
      favoritesOnly: parsed.favoritesOnly === true,
      showArchived: parsed.showArchived === true,
      searchQuery: typeof parsed.searchQuery === 'string' ? parsed.searchQuery.slice(0, 200) : '',
      dashboardView: parsed.dashboardView === 'activity' ? 'activity' : 'projects',
    };
  } catch {
    return DEFAULT_VIEW_PREF;
  }
}

export function writeDashboardView(pref: DashboardViewPreference) {
  try {
    localStorage.setItem(DASHBOARD_VIEW_KEY, JSON.stringify(pref));
  } catch {
    // ignore storage quota/access errors
  }
}

export interface PersistedRepoTab {
  id: string;
  title: string;
  repoPath: string;
  projectId: string;
  pinned?: boolean;
}

export interface PersistedWorkspaceSession {
  activeTabId: string;
  tabs: PersistedRepoTab[];
}

export function readWorkspaceSession(): PersistedWorkspaceSession | null {
  try {
    const raw = localStorage.getItem(WORKSPACE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.tabs)) return null;
    const tabs: PersistedRepoTab[] = [];
    for (const item of parsed.tabs) {
      if (!item || typeof item.id !== 'string' || typeof item.projectId !== 'string') continue;
      if (typeof item.repoPath !== 'string' || !item.repoPath.trim()) continue;
      tabs.push({
        id: item.id,
        title: typeof item.title === 'string' ? item.title : '',
        repoPath: item.repoPath,
        projectId: item.projectId,
        ...(item.pinned === true ? { pinned: true } : {}),
      });
      if (tabs.length >= 30) break;
    }
    return {
      activeTabId: typeof parsed.activeTabId === 'string' ? parsed.activeTabId : 'home',
      tabs,
    };
  } catch {
    return null;
  }
}

export function writeWorkspaceSession(session: PersistedWorkspaceSession) {
  try {
    localStorage.setItem(WORKSPACE_SESSION_KEY, JSON.stringify(session));
  } catch {
    // ignore storage quota/access errors
  }
}

/** Drop tabs whose project was removed, and refresh paths from the current project list. */
export function reconcileRepoTabs(
  saved: PersistedWorkspaceSession | null,
  projects: Pick<Project, 'id' | 'name' | 'localPath'>[]
): PersistedWorkspaceSession {
  if (!saved) return { activeTabId: 'home', tabs: [] };
  const byId = new Map(projects.map((project) => [project.id, project]));
  const tabs: PersistedRepoTab[] = [];
  const seen = new Set<string>();
  for (const tab of saved.tabs) {
    const project = byId.get(tab.projectId);
    if (!project || seen.has(tab.id)) continue;
    seen.add(tab.id);
    const pinnedProp = tab.pinned ? { pinned: true } : {};
    const submodulePrefix = `sm:${project.id}:`;
    if (tab.id.startsWith(submodulePrefix)) {
      tabs.push({
        id: tab.id,
        title: tab.title || project.name,
        repoPath: joinRepoPath(project.localPath, tab.id.slice(submodulePrefix.length)),
        projectId: project.id,
        ...pinnedProp,
      });
      continue;
    }
    const keepsOwnPath = tab.id.startsWith('wt:') || tab.id.startsWith('sm:');
    tabs.push({
      id: keepsOwnPath ? tab.id : project.id,
      title: keepsOwnPath ? tab.title || project.name : project.name,
      repoPath: keepsOwnPath ? tab.repoPath : project.localPath,
      projectId: project.id,
      ...pinnedProp,
    });
  }
  const orderedTabs = [
    ...tabs.filter((tab) => tab.pinned),
    ...tabs.filter((tab) => !tab.pinned),
  ];
  const activeTabId = orderedTabs.some((tab) => tab.id === saved.activeTabId)
    ? saved.activeTabId
    : 'home';
  return { activeTabId, tabs: orderedTabs };
}

export function joinRepoPath(base: string, relative: string): string {
  return `${base.replace(/[\\/]+$/, '')}/${relative.replace(/^[\\/]+/, '')}`;
}

/**
 * Tab id and path for a submodule opened from `parentRepoPath`. The id is keyed by the path
 * relative to the owning project, so nested submodules get distinct tabs that survive a move.
 */
export function submoduleTabTarget(
  project: Pick<Project, 'id' | 'localPath'>,
  parentRepoPath: string,
  submodulePath: string
): { id: string; repoPath: string } {
  const repoPath = joinRepoPath(parentRepoPath, submodulePath);
  const root = project.localPath.replace(/[\\/]+$/, '');
  const insideRoot = repoPath.startsWith(`${root}/`) || repoPath.startsWith(`${root}\\`);
  const relative = insideRoot ? repoPath.slice(root.length + 1).replace(/\\/g, '/') : submodulePath;
  return { id: `sm:${project.id}:${relative}`, repoPath };
}

export function sortProjects(list: Project[], sortBy: BoardSortBy): Project[] {
  if (sortBy === 'custom') {
    return [...list];
  }
  return [...list].sort((a, b) => {
    if (sortBy === 'favorite') {
      if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
    } else if (sortBy === 'activity') {
      const aTime = a.lastActivity ? new Date(a.lastActivity).getTime() : 0;
      const bTime = b.lastActivity ? new Date(b.lastActivity).getTime() : 0;
      if (aTime !== bTime) return bTime - aTime;
    } else if (sortBy === 'dirty') {
      const aDirty = (a.gitStatus?.uncommittedFiles ?? 0) + (a.gitStatus?.unpushedCommits ?? 0);
      const bDirty = (b.gitStatus?.uncommittedFiles ?? 0) + (b.gitStatus?.unpushedCommits ?? 0);
      if (aDirty !== bDirty) return bDirty - aDirty;
    }
    return a.name.localeCompare(b.name);
  });
}

/** Group sorted projects by label, parent folder, or remote host while guarding missing metadata. */
export function groupProjects(
  projects: Project[],
  groupBy: BoardGroupBy,
  labels: { noLabel: string; root: string }
): Array<[string, Project[]]> | null {
  if (groupBy === 'none') return null;

  const map = new Map<string, Project[]>();
  const pushToGroup = (key: string, project: Project) => {
    const list = map.get(key) || [];
    list.push(project);
    map.set(key, list);
  };

  if (groupBy === 'label') {
    for (const p of projects) {
      if (!p.labels || p.labels.length === 0) {
        pushToGroup(labels.noLabel, p);
      } else {
        for (const l of p.labels) {
          pushToGroup(l, p);
        }
      }
    }
  } else if (groupBy === 'folder') {
    for (const p of projects) {
      const parts = (p.localPath || '').split(/[/\\]/).filter(Boolean);
      const parent = parts.length > 1 ? parts[parts.length - 2] : labels.root;
      pushToGroup(parent, p);
    }
  } else if (groupBy === 'host') {
    for (const p of projects) {
      const key = (p.remoteHost || 'local').toUpperCase();
      pushToGroup(key, p);
    }
  }

  return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
}
