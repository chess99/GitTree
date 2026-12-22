use crate::git::GitCli;
use crate::models::{GitExecResult, UpstreamRewrite};
use git2::{BranchType, Oid, Repository, RepositoryState, StatusOptions};
use serde::{Deserialize, Serialize};
use std::path::Path;

/// Follow a continuous sequence of tracking-ref updates back through later
/// fast-forwards. A rewrite matters only if HEAD still contains discarded history.
pub fn detect_rewrite(
    repo: &Repository,
    reference: &str,
    head: Oid,
    tip: Oid,
) -> Option<UpstreamRewrite> {
    if !reference.starts_with("refs/remotes/")
        || repo.is_shallow()
        || !repo.reference_has_log(reference).ok()?
    {
        return None;
    }
    let log = repo.reflog(reference).ok()?;
    let mut cursor = tip;
    for entry in log.iter().take(64) {
        let old = entry.id_old();
        if entry.id_new() != cursor || old.is_zero() {
            return None;
        }
        if old == cursor || repo.graph_descendant_of(cursor, old).ok()? {
            cursor = old;
            continue;
        }
        let shared = repo.merge_base(head, old).ok()?;
        if shared == tip || repo.graph_descendant_of(tip, shared).ok()? {
            return None;
        }
        return Some(UpstreamRewrite {
            previous_tip: old.to_string(),
            local_commits: repo.graph_ahead_behind(head, old).ok()?.0,
        });
    }
    None
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResetSnapshot {
    pub local_branch: String,
    pub local_oid: String,
    pub remote_branch: String,
    pub remote_oid: String,
    pub dirty: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResetPreview {
    pub snapshot: ResetSnapshot,
    pub ahead: usize,
    pub behind: usize,
    pub in_progress: bool,
    pub rewrite: Option<UpstreamRewrite>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResetResult {
    pub result: GitExecResult,
    pub backup_branch: Option<String>,
}

pub fn preview(path: &Path, remote_branch: &str) -> Result<ResetPreview, String> {
    let repo = Repository::open(path).map_err(|e| e.to_string())?;
    let head = repo.head().map_err(|_| "RESET_NO_BRANCH")?;
    if !head.is_branch() {
        return Err("RESET_NO_BRANCH".into());
    }
    let local_branch = head.shorthand().ok_or("RESET_NO_BRANCH")?.to_owned();
    let local = head.target().ok_or("RESET_NO_BRANCH")?;
    let remote = repo
        .find_branch(remote_branch, BranchType::Remote)
        .map_err(|_| "RESET_TARGET_CHANGED")?;
    let target = remote.get().target().ok_or("RESET_TARGET_CHANGED")?;
    let reference = remote.get().name().ok_or("RESET_TARGET_CHANGED")?;
    let (ahead, behind) = repo
        .graph_ahead_behind(local, target)
        .map_err(|e| e.to_string())?;
    let mut opts = StatusOptions::new();
    opts.include_ignored(false)
        .include_untracked(true)
        .recurse_untracked_dirs(true);
    let dirty = repo
        .statuses(Some(&mut opts))
        .map_err(|e| e.to_string())?
        .len();
    Ok(ResetPreview {
        snapshot: ResetSnapshot {
            local_branch,
            local_oid: local.to_string(),
            remote_branch: remote_branch.to_owned(),
            remote_oid: target.to_string(),
            dirty,
        },
        ahead,
        behind,
        in_progress: repo.state() != RepositoryState::Clean,
        rewrite: detect_rewrite(&repo, reference, local, target),
    })
}

pub fn reset_to_remote(
    path: &Path,
    expected: &ResetSnapshot,
    mode: &str,
    backup: bool,
) -> Result<ResetResult, String> {
    if !matches!(mode, "soft" | "mixed" | "keep" | "hard") {
        return Err("Unsupported reset mode".into());
    }
    let current = preview(path, &expected.remote_branch)?;
    if current.snapshot.dirty != expected.dirty || (mode == "hard" && current.snapshot.dirty > 0) {
        return Err("RESET_DIRTY".into());
    }
    if current.snapshot != *expected || expected.local_oid == expected.remote_oid {
        return Err("RESET_TARGET_CHANGED".into());
    }
    if current.in_progress {
        return Err("RESET_IN_PROGRESS".into());
    }
    let backup_branch = if backup {
        let repo = Repository::open(path).map_err(|e| e.to_string())?;
        let commit = repo
            .find_commit(Oid::from_str(&expected.local_oid).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        let timestamp = chrono::Utc::now().format("%Y%m%d-%H%M%S-%3f");
        let name = format!("backup/{}-{timestamp}", expected.local_branch);
        repo.branch(&name, &commit, false)
            .map_err(|e| e.to_string())?;
        Some(name)
    } else {
        None
    };
    // Always use the reviewed OID, even if another fetch moves the ref.
    let result = GitCli::reset_to_commit(path, &expected.remote_oid, mode);
    Ok(ResetResult {
        result,
        backup_branch,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const REMOTE: &str = "refs/remotes/origin/main";

    fn commit(repo: &Repository, message: &str, parent: Option<Oid>) -> Oid {
        let sig = git2::Signature::now("Test", "test@example.com").unwrap();
        let tree = repo
            .find_tree(repo.treebuilder(None).unwrap().write().unwrap())
            .unwrap();
        let parent = parent.map(|oid| repo.find_commit(oid).unwrap());
        repo.commit(
            None,
            &sig,
            &sig,
            message,
            &tree,
            &parent.iter().collect::<Vec<_>>(),
        )
        .unwrap()
    }

    fn setup(path: &Path) -> (Repository, Oid) {
        let repo = Repository::init(path).unwrap();
        repo.remote("origin", "https://example.invalid/test.git")
            .unwrap();
        repo.config()
            .unwrap()
            .set_bool("core.logallrefupdates", true)
            .unwrap();
        let initial = commit(&repo, "initial", None);
        repo.reference("refs/heads/main", initial, true, "initial")
            .unwrap();
        repo.set_head("refs/heads/main").unwrap();
        repo.reference(REMOTE, initial, true, "clone").unwrap();
        repo.find_branch("main", BranchType::Local)
            .unwrap()
            .set_upstream(Some("origin/main"))
            .unwrap();
        (repo, initial)
    }

    #[test]
    fn rewrite_survives_later_fetch_and_distinguishes_local_commits() {
        let dir = tempfile::tempdir().unwrap();
        let (repo, base) = setup(dir.path());
        let old = commit(&repo, "old remote", Some(base));
        repo.reference(REMOTE, old, true, "fetch: fast-forward")
            .unwrap();
        let replacement = commit(&repo, "new root", None);
        repo.reference(REMOTE, replacement, true, "fetch: forced-update")
            .unwrap();
        let tip = commit(&repo, "later fetch", Some(replacement));
        repo.reference(REMOTE, tip, true, "fetch: fast-forward")
            .unwrap();
        let status = crate::git::GitReader::get_repo_status(dir.path()).unwrap();
        let rewrite = status.upstream_rewrite.unwrap();
        assert_eq!(rewrite.previous_tip, old.to_string());
        assert_eq!(rewrite.local_commits, 0);
        let local = commit(&repo, "local work", Some(base));
        repo.reference("refs/heads/main", local, true, "work")
            .unwrap();
        let review = preview(dir.path(), "origin/main").unwrap();
        assert_eq!(review.rewrite.unwrap().local_commits, 1);
        let reset = reset_to_remote(dir.path(), &review.snapshot, "keep", true).unwrap();
        assert!(reset.result.success, "{}", reset.result.stderr);
        assert_eq!(repo.head().unwrap().target(), Some(tip));
        let saved = repo
            .find_branch(&reset.backup_branch.unwrap(), BranchType::Local)
            .unwrap();
        assert_eq!(saved.get().target(), Some(local));
        assert!(saved.upstream().is_err());
        assert!(crate::git::GitReader::get_repo_status(dir.path())
            .unwrap()
            .upstream_rewrite
            .is_none());
    }

    #[test]
    fn switched_branch_and_in_progress_merge_block_reset_without_creating_backups() {
        let dir = tempfile::tempdir().unwrap();
        let (repo, base) = setup(dir.path());
        let tip = commit(&repo, "next", Some(base));
        repo.reference(REMOTE, tip, true, "fetch").unwrap();
        let review = preview(dir.path(), "origin/main").unwrap();
        repo.reference("refs/heads/other", base, false, "branch")
            .unwrap();
        repo.set_head("refs/heads/other").unwrap();
        assert_eq!(
            reset_to_remote(dir.path(), &review.snapshot, "keep", true).unwrap_err(),
            "RESET_TARGET_CHANGED"
        );
        repo.set_head("refs/heads/main").unwrap();
        std::fs::write(repo.path().join("MERGE_HEAD"), format!("{tip}\n")).unwrap();
        assert_eq!(
            reset_to_remote(dir.path(), &review.snapshot, "keep", true).unwrap_err(),
            "RESET_IN_PROGRESS"
        );
        assert_eq!(repo.branches(Some(BranchType::Local)).unwrap().count(), 2);
        assert_eq!(repo.head().unwrap().target(), Some(base));
    }

    #[test]
    fn normal_divergence_missing_reflog_and_stale_preview_are_safe() {
        let dir = tempfile::tempdir().unwrap();
        let (repo, base) = setup(dir.path());
        let local = commit(&repo, "local", Some(base));
        let remote = commit(&repo, "remote", Some(base));
        repo.reference("refs/heads/main", local, true, "work")
            .unwrap();
        repo.reference(REMOTE, remote, true, "fetch: fast-forward")
            .unwrap();
        let review = preview(dir.path(), "origin/main").unwrap();
        assert!(review.rewrite.is_none());
        assert_eq!((review.ahead, review.behind), (1, 1));
        repo.reflog_delete(REMOTE).unwrap();
        assert!(preview(dir.path(), "origin/main")
            .unwrap()
            .rewrite
            .is_none());
        let next = commit(&repo, "next", Some(remote));
        repo.reference(REMOTE, next, true, "fetch").unwrap();
        assert_eq!(
            reset_to_remote(dir.path(), &review.snapshot, "hard", true).unwrap_err(),
            "RESET_TARGET_CHANGED"
        );
        let review = preview(dir.path(), "origin/main").unwrap();
        std::fs::write(dir.path().join("notes.txt"), "do not lose").unwrap();
        assert_eq!(
            reset_to_remote(dir.path(), &review.snapshot, "keep", true).unwrap_err(),
            "RESET_DIRTY"
        );
        let review = preview(dir.path(), "origin/main").unwrap();
        assert_eq!(
            reset_to_remote(dir.path(), &review.snapshot, "hard", true).unwrap_err(),
            "RESET_DIRTY"
        );
        assert_eq!(repo.head().unwrap().target(), Some(local));
        assert_eq!(repo.branches(Some(BranchType::Local)).unwrap().count(), 1);
    }
}
