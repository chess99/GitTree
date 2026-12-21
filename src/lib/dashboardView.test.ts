import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project, ProjectStatus } from '../types';
import {
  DEFAULT_VIEW_PREF,
  filterProjects,
  groupProjects,
  pruneSelectedProjectIds,
  readDashboardView,
  readWorkspaceSession,
  reconcileRepoTabs,
  sortProjects,
  statusFilterToPair,
  submoduleTabTarget,
  writeDashboardView,
  writeWorkspaceSession,
  type DashboardFilterCriteria,
} from './dashboardView';

function project(overrides: Partial<Project> & Pick<Project, 'id' | 'name'>): Project {
  return {
    localPath: `/repos/${overrides.name}`,
    remoteUrl: null,
    remoteHost: 'local',
    projectStatus: 'ready',
    gitStatus: null,
    createdAt: '2026-01-01T00:00:00Z',
    lastSynced: null,
    lastActivity: null,
    favorite: false,
    archived: false,
    trusted: true,
    labels: [],
    ...overrides,
  };
}

const openCriteria: DashboardFilterCriteria = {
  searchQuery: '',
  worktreeFilter: 'all',
  syncFilter: 'all',
  selectedLabels: [],
  favoritesOnly: false,
  showArchived: true,
};

describe('filterProjects', () => {
  const projects = [
    project({
      id: 'a',
      name: 'Alpha',
      localPath: '/work/alpha',
      remoteUrl: 'https://example.com/alpha.git',
      projectStatus: 'dirty',
      labels: ['Work'],
      gitStatus: {
        isRepo: true,
        currentBranch: 'feature/search',
        unpushedCommits: 0,
        behindCommits: 0,
        uncommittedFiles: 2,
        hasRemote: true,
        upstream: 'origin/feature/search',
        remoteUrl: 'https://example.com/alpha.git',
        lastChecked: '',
      },
    }),
    project({ id: 'b', name: 'Beta', projectStatus: 'synced', favorite: true, labels: ['home'] }),
    project({ id: 'c', name: 'Gamma', projectStatus: 'local_only', archived: true }),
    project({
      id: 'd',
      name: 'Delta',
      projectStatus: 'needs_sync',
      gitStatus: {
        isRepo: true,
        currentBranch: 'main',
        unpushedCommits: 1,
        behindCommits: 1,
        uncommittedFiles: 0,
        hasRemote: true,
        upstream: 'upstream/main',
        remoteUrl: null,
        lastChecked: '',
      },
    }),
  ];

  it('matches name, path, remote, branch, and label', () => {
    expect(filterProjects(projects, { ...openCriteria, searchQuery: 'ALPHA' }).map((p) => p.id)).toEqual([
      'a',
    ]);
    expect(filterProjects(projects, { ...openCriteria, searchQuery: '/work/alpha' }).map((p) => p.id)).toEqual([
      'a',
    ]);
    expect(filterProjects(projects, { ...openCriteria, searchQuery: 'example.com' }).map((p) => p.id)).toEqual([
      'a',
    ]);
    expect(filterProjects(projects, { ...openCriteria, searchQuery: 'feature/search' }).map((p) => p.id)).toEqual([
      'a',
    ]);
    expect(filterProjects(projects, { ...openCriteria, searchQuery: 'home' }).map((p) => p.id)).toEqual(['b']);
  });

  it('treats dirty and needs_sync as the dirty status filter', () => {
    const ids = filterProjects(projects, { ...openCriteria, statusFilter: 'dirty' }).map((p) => p.id);
    expect(ids).toEqual(['a', 'd']);
  });

  it('matches needs_push, needs_pull, and out_of_sync across needs_sync and diverged states', () => {
    const extra = [
      ...projects,
      project({
        id: 'push-clean',
        name: 'PushClean',
        projectStatus: 'needs_push',
        gitStatus: { ...projects[0].gitStatus!, uncommittedFiles: 0, unpushedCommits: 3, behindCommits: 0 },
      }),
      project({
        id: 'push-dirty',
        name: 'PushDirty',
        projectStatus: 'needs_sync',
        gitStatus: { ...projects[0].gitStatus!, uncommittedFiles: 1, unpushedCommits: 3, behindCommits: 0 },
      }),
      project({
        id: 'pull-clean',
        name: 'PullClean',
        projectStatus: 'needs_pull',
        gitStatus: { ...projects[0].gitStatus!, uncommittedFiles: 0, unpushedCommits: 0, behindCommits: 2 },
      }),
      project({
        id: 'pull-dirty',
        name: 'PullDirty',
        projectStatus: 'needs_sync',
        gitStatus: { ...projects[0].gitStatus!, uncommittedFiles: 2, unpushedCommits: 0, behindCommits: 2 },
      }),
      project({
        id: 'div-clean',
        name: 'DivClean',
        projectStatus: 'diverged',
        gitStatus: { ...projects[0].gitStatus!, uncommittedFiles: 0, unpushedCommits: 1, behindCommits: 2 },
      }),
    ];

    expect(
      filterProjects(extra, { ...openCriteria, syncFilter: 'needs_push' }).map((p) => p.id)
    ).toEqual(['d', 'push-clean', 'push-dirty', 'div-clean']);

    expect(
      filterProjects(extra, { ...openCriteria, syncFilter: 'needs_pull' }).map((p) => p.id)
    ).toEqual(['d', 'pull-clean', 'pull-dirty', 'div-clean']);

    expect(
      filterProjects(extra, { ...openCriteria, syncFilter: 'out_of_sync' }).map((p) => p.id)
    ).toEqual(['d', 'push-clean', 'push-dirty', 'pull-clean', 'pull-dirty', 'div-clean']);

    // Orthogonal combinations: dirty + behind / clean + ahead / dirty + synced
    expect(
      filterProjects(extra, {
        ...openCriteria,
        worktreeFilter: 'dirty',
        syncFilter: 'needs_pull',
      }).map((p) => p.id)
    ).toEqual(['d', 'pull-dirty']);

    expect(
      filterProjects(extra, {
        ...openCriteria,
        worktreeFilter: 'clean',
        syncFilter: 'needs_push',
      }).map((p) => p.id)
    ).toEqual(['push-clean', 'div-clean']);

    expect(
      filterProjects(extra, {
        ...openCriteria,
        worktreeFilter: 'dirty',
        syncFilter: 'synced',
      }).map((p) => p.id)
    ).toEqual(['a']);
  });

  it('requires an explicit local status or a valid repository with no remote', () => {
    const local = project({
      id: 'local',
      name: 'Local',
      projectStatus: 'dirty',
      gitStatus: { ...projects[0].gitStatus!, hasRemote: false },
    });
    const list = [...projects, local];
    const ids = filterProjects(list, { ...openCriteria, statusFilter: 'local_only' }).map((p) => p.id);
    expect(ids).toEqual(['c', 'local']);
    expect(filterProjects(list, { ...openCriteria, statusFilter: 'dirty' })).toContain(local);
  });

  it('ignores old Git counters for ordinary folders and failed checks', () => {
    const stale = { ...projects[0].gitStatus!, uncommittedFiles: 43, hasRemote: false };
    const folder = project({ id: 'folder', name: 'Folder', projectStatus: 'not_configured', gitStatus: stale });
    const failed = project({ id: 'failed', name: 'Failed', projectStatus: 'error', gitStatus: stale });
    const unknown = project({ id: 'unknown', name: 'Unknown' });
    const list = [folder, failed, unknown];
    const byStatus = (statusFilter: ProjectStatus) => filterProjects(list, { ...openCriteria, statusFilter });
    expect(byStatus('dirty')).toEqual([]);
    expect(byStatus('local_only')).toEqual([]);
    expect(byStatus('not_configured')).toEqual([folder]);
    expect(byStatus('error')).toEqual([failed]);
    expect(
      filterProjects(list, { ...openCriteria, worktreeFilter: 'clean' })
    ).toEqual([unknown]);
    expect(
      filterProjects(list, { ...openCriteria, worktreeFilter: 'dirty' })
    ).toEqual([]);
    expect(pruneSelectedProjectIds(['folder', 'failed'], list, openCriteria)).toEqual([]);
  });

  it('applies favorites, archive, and label filters together', () => {
    expect(
      filterProjects(projects, { ...openCriteria, favoritesOnly: true, showArchived: false }).map((p) => p.id)
    ).toEqual(['b']);
    expect(
      filterProjects(projects, { ...openCriteria, selectedLabels: ['work'], showArchived: false }).map(
        (p) => p.id
      )
    ).toEqual(['a']);
  });

  it('matches any selected label by default (OR) and supports matching all (AND)', () => {
    const tagged = [
      ...projects,
      project({ id: 'e', name: 'Echo', labels: ['Work', 'Home'] }),
    ];

    // Default OR ('any'): selecting two non-overlapping labels returns projects matching either
    expect(
      filterProjects(tagged, { ...openCriteria, selectedLabels: ['work', 'home'] }).map((p) => p.id)
    ).toEqual(['a', 'b', 'e']);

    // Explicit AND ('all'): only projects carrying both labels match
    expect(
      filterProjects(tagged, {
        ...openCriteria,
        selectedLabels: ['work', 'home'],
        labelMatchMode: 'all',
      }).map((p) => p.id)
    ).toEqual(['e']);
  });
});

describe('pruneSelectedProjectIds', () => {
  const projects = [
    project({ id: 'visible', name: 'Visible' }),
    project({ id: 'archived', name: 'Archived', archived: true }),
  ];

  it('drops selected repositories hidden by the current filter', () => {
    const kept = pruneSelectedProjectIds(['visible', 'archived', 'missing'], projects, {
      ...openCriteria,
      showArchived: false,
    });
    expect(kept).toEqual(['visible']);
  });
});

describe('readDashboardView', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('rejects unknown values, migrates legacy statusFilter, and caps stored labels and search text', () => {
    localStorage.setItem(
      'gittree.dashboard.view',
      JSON.stringify({
        density: 'detail',
        layout: 'list',
        groupBy: 'label',
        sortBy: 'name',
        statusFilter: 'not-a-status',
        selectedLabels: ['A', 'a', ...Array.from({ length: 50 }, (_, i) => `L${i}`)],
        labelMatchMode: 'all',
        favoritesOnly: true,
        showArchived: false,
        searchQuery: 'x'.repeat(250),
        dashboardView: 'projects',
      })
    );
    const stored = readDashboardView();
    expect(stored.worktreeFilter).toBe('all');
    expect(stored.syncFilter).toBe('all');
    expect(stored.selectedLabels).toHaveLength(40);
    expect(stored.selectedLabels[0]).toBe('A');
    expect(stored.labelMatchMode).toBe('all');
    expect(stored.searchQuery).toHaveLength(200);
    expect(stored.favoritesOnly).toBe(true);

    localStorage.setItem(
      'gittree.dashboard.view',
      JSON.stringify({ statusFilter: 'needs_sync' })
    );
    expect(readDashboardView().worktreeFilter).toBe('dirty');
    expect(readDashboardView().syncFilter).toBe('out_of_sync');
    expect(statusFilterToPair('needs_push')).toEqual({
      worktreeFilter: 'all',
      syncFilter: 'needs_push',
    });

    writeDashboardView({
      ...DEFAULT_VIEW_PREF,
      worktreeFilter: 'dirty',
      syncFilter: 'needs_pull',
    });
    expect(readDashboardView().worktreeFilter).toBe('dirty');
    expect(readDashboardView().syncFilter).toBe('needs_pull');

    localStorage.setItem('gittree.dashboard.view', '{');
    expect(readDashboardView().density).toBe('simple');
    expect(readDashboardView().labelMatchMode).toBe('any');
  });
});

describe('reconcileRepoTabs', () => {
  const projects = [project({ id: 'p1', name: 'Renamed', localPath: '/new/path' })];

  it('drops missing projects, refreshes project and submodule paths, and keeps worktree paths', () => {
    const session = reconcileRepoTabs(
      {
        activeTabId: 'gone',
        tabs: [
          { id: 'p1', title: 'Old', repoPath: '/old/path', projectId: 'p1' },
          { id: 'wt:p1:/tmp/wt', title: 'Feature', repoPath: '/tmp/wt', projectId: 'p1' },
          { id: 'sm:p1:libs/child', title: 'Child', repoPath: '/tmp/child', projectId: 'p1' },
          { id: 'missing', title: 'Missing', repoPath: '/missing', projectId: 'missing' },
        ],
      },
      projects
    );
    expect(session.activeTabId).toBe('home');
    expect(session.tabs).toEqual([
      { id: 'p1', title: 'Renamed', repoPath: '/new/path', projectId: 'p1' },
      { id: 'wt:p1:/tmp/wt', title: 'Feature', repoPath: '/tmp/wt', projectId: 'p1' },
      { id: 'sm:p1:libs/child', title: 'Child', repoPath: '/new/path/libs/child', projectId: 'p1' },
    ]);
  });

  it('preserves pinned state and orders pinned tabs before unpinned tabs', () => {
    const projects = [
      project({ id: 'p1', name: 'One', localPath: '/p1' }),
      project({ id: 'p2', name: 'Two', localPath: '/p2' }),
      project({ id: 'p3', name: 'Three', localPath: '/p3' }),
    ];
    writeWorkspaceSession({
      activeTabId: 'p2',
      tabs: [
        { id: 'p1', title: 'One', repoPath: '/p1', projectId: 'p1' },
        { id: 'p2', title: 'Two', repoPath: '/p2', projectId: 'p2', pinned: true },
        { id: 'p3', title: 'Three', repoPath: '/p3', projectId: 'p3', pinned: true },
      ],
    });
    const read = readWorkspaceSession();
    localStorage.clear();
    const session = reconcileRepoTabs(read, projects);
    expect(session.activeTabId).toBe('p2');
    expect(session.tabs).toEqual([
      { id: 'p2', title: 'Two', repoPath: '/p2', projectId: 'p2', pinned: true },
      { id: 'p3', title: 'Three', repoPath: '/p3', projectId: 'p3', pinned: true },
      { id: 'p1', title: 'One', repoPath: '/p1', projectId: 'p1' },
    ]);
  });
});

describe('submoduleTabTarget', () => {
  const owner = { id: 'p1', localPath: '/repos/app/' };

  it('keys a direct submodule by its path inside the project', () => {
    expect(submoduleTabTarget(owner, '/repos/app', 'libs/child')).toEqual({
      id: 'sm:p1:libs/child',
      repoPath: '/repos/app/libs/child',
    });
  });

  it('keys a nested submodule by its full path from the project root', () => {
    expect(submoduleTabTarget(owner, '/repos/app/libs/child', 'vendor/deep')).toEqual({
      id: 'sm:p1:libs/child/vendor/deep',
      repoPath: '/repos/app/libs/child/vendor/deep',
    });
  });

  it('normalizes Windows separators in the tab id', () => {
    expect(submoduleTabTarget({ id: 'p2', localPath: 'C:\\repos\\app' }, 'C:\\repos\\app', 'libs\\child').id).toBe(
      'sm:p2:libs/child'
    );
  });
});

describe('sortProjects', () => {
  it('orders by favorite, then by name', () => {
    const sorted = sortProjects(
      [
        project({ id: 'b', name: 'Bravo' }),
        project({ id: 'a', name: 'Alpha', favorite: true }),
      ],
      'favorite'
    );
    expect(sorted.map((p) => p.id)).toEqual(['a', 'b']);
  });

  it('orders dirtier repositories first', () => {
    const sorted = sortProjects(
      [
        project({ id: 'clean', name: 'Clean' }),
        project({
          id: 'dirty',
          name: 'Zed',
          gitStatus: {
            isRepo: true,
            currentBranch: 'main',
            unpushedCommits: 3,
            behindCommits: 0,
            uncommittedFiles: 1,
            hasRemote: true,
            upstream: null,
            remoteUrl: null,
            lastChecked: '',
          },
        }),
      ],
      'dirty'
    );
    expect(sorted.map((p) => p.id)).toEqual(['dirty', 'clean']);
  });
});

describe('groupProjects', () => {
  it('groups by host and safely falls back when remoteHost is missing', () => {
    const legacy = {
      ...project({ id: 'legacy', name: 'Legacy' }),
      remoteHost: undefined as unknown as Project['remoteHost'],
    };
    const gh = project({ id: 'gh', name: 'GH', remoteHost: 'github' });

    const groups = groupProjects([legacy, gh], 'host', {
      noLabel: 'No Label',
      root: 'Root',
    });

    expect(groups?.map(([k, list]) => [k, list.map((p) => p.id)])).toEqual([
      ['GITHUB', ['gh']],
      ['LOCAL', ['legacy']],
    ]);
  });
});

describe('localStorage write resilience', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('swallows QuotaExceededError in writeDashboardView and writeWorkspaceSession', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });

    expect(() => writeDashboardView(DEFAULT_VIEW_PREF)).not.toThrow();
    expect(() => writeWorkspaceSession({ activeTabId: 'home', tabs: [] })).not.toThrow();
  });
});
