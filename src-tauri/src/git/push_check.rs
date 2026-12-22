//! Reconcile an interrupted single-branch push without retrying the write.
use super::{transfer::Transfer, GitCli};
use crate::models::GitExecResult;
use serde::{Deserialize, Serialize};
use std::{path::Path, time::Duration};

#[derive(Debug, Serialize, Deserialize)]
pub struct Target {
    remote: String,
    branch: String,
    oid: String,
}

#[derive(Serialize)]
pub struct PushResult {
    #[serde(flatten)]
    pub result: GitExecResult,
    pub target: Option<Target>,
}

impl Target {
    // Take the snapshot before starting Git. Never guess where a custom refspec,
    // mirror, multiple push URLs, or a separate push URL actually wrote.
    pub fn snapshot(path: &Path, remote: &str, branch: Option<&str>) -> Option<Self> {
        let repo = git2::Repository::open(path).ok()?;
        let config = repo.config().ok()?;
        let endpoint = repo.find_remote(remote).ok()?;
        let mut urls = config
            .multivar(&format!("remote.{remote}.url"), None)
            .ok()?;
        urls.next()?.ok()?;
        if urls.next().is_some()
            || endpoint.pushurl().is_some()
            || config
                .get_bool(&format!("remote.{remote}.mirror"))
                .unwrap_or(false)
            || config.get_entry(&format!("remote.{remote}.push")).is_ok()
            || config.get_bool("push.followTags").unwrap_or(false)
            || config
                .entries(Some(r"^url\..*\.pushinsteadof$"))
                .ok()?
                .next()
                .is_some()
        {
            return None;
        }

        let name = match branch.filter(|b| !b.is_empty()) {
            Some(name) => name.to_owned(),
            None => {
                let head = repo.head().ok()?;
                if !head.is_branch() {
                    return None;
                }
                let name = head.shorthand()?.to_owned();
                let mode = config
                    .get_string("push.default")
                    .unwrap_or_else(|_| "simple".into());
                if mode != "current"
                    && (!matches!(mode.as_str(), "simple" | "upstream")
                        || config.get_string(&format!("branch.{name}.remote")).ok()? != remote
                        || config.get_string(&format!("branch.{name}.merge")).ok()?
                            != format!("refs/heads/{name}"))
                {
                    return None;
                }
                name
            }
        };
        if !git2::Reference::is_valid_name(&format!("refs/heads/{name}"))
            || repo.find_reference(&format!("refs/tags/{name}")).is_ok()
        {
            return None;
        }
        let oid = repo.refname_to_id(&format!("refs/heads/{name}")).ok()?;
        Some(Self {
            remote: remote.into(),
            branch: name,
            oid: oid.to_string(),
        })
    }

    pub fn check(&self, path: &Path, timeout: Duration) -> Option<bool> {
        self.check_with(path, timeout, None)
    }

    pub fn check_cancellable(&self, path: &Path, transfer: &Transfer) -> Option<bool> {
        self.check_with(path, Duration::ZERO, Some(transfer))
    }

    fn check_with(
        &self,
        path: &Path,
        timeout: Duration,
        transfer: Option<&Transfer>,
    ) -> Option<bool> {
        if transfer.is_some_and(Transfer::is_cancelled) {
            return None;
        }
        // Revalidate IPC input and refuse to verify against a moved local branch.
        let current = Self::snapshot(path, &self.remote, Some(&self.branch))?;
        if current.oid != self.oid {
            return None;
        }
        let reference = format!("refs/heads/{}", self.branch);
        let result = match transfer {
            Some(t) => GitCli::run_git(
                path,
                &["ls-remote", "--refs", "--", &self.remote, &reference],
                t,
            ),
            None => GitCli::run_git(
                path,
                &["ls-remote", "--refs", "--", &self.remote, &reference],
                timeout,
            ),
        };
        if !result.success || transfer.is_some_and(Transfer::is_cancelled) {
            return None;
        }
        let matches = result
            .stdout
            .lines()
            .any(|line| line.split_once('\t') == Some((self.oid.as_str(), reference.as_str())));
        if matches {
            // Refresh the configured tracking ref through Git, without updating
            // FETCH_HEAD, changing the worktree or creating an upstream.
            let args = [
                "fetch",
                "--no-write-fetch-head",
                "--no-tags",
                "--no-recurse-submodules",
                "--",
                &self.remote,
                &reference,
            ];
            let _ = match transfer {
                Some(t) => GitCli::run_git(path, &args, t),
                None => GitCli::run_git(path, &args, timeout),
            };
        }
        Some(matches)
    }
}
