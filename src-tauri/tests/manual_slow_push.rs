#[cfg(unix)]
#[test]
#[ignore = "runs a real push with a 31-second post-receive hook"]
fn remote_confirmation_after_31_seconds() {
    use app_lib::git::{transfer::Transfer, GitCli};
    use std::os::unix::fs::PermissionsExt;
    let source = tempfile::tempdir().unwrap();
    let remote = tempfile::tempdir().unwrap();
    let repo = git2::Repository::init(source.path()).unwrap();
    git2::Repository::init_bare(remote.path()).unwrap();
    repo.remote("origin", remote.path().to_str().unwrap())
        .unwrap();
    repo.set_head("refs/heads/main").unwrap();
    let sig = git2::Signature::now("Test", "test@example.com").unwrap();
    let tree = repo
        .find_tree(repo.treebuilder(None).unwrap().write().unwrap())
        .unwrap();
    repo.commit(Some("HEAD"), &sig, &sig, "initial", &tree, &[])
        .unwrap();
    let hook = remote.path().join("hooks/post-receive");
    std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
    std::fs::write(&hook, "#!/bin/sh\nsleep 31\n").unwrap();
    std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
    let start = std::time::Instant::now();
    let result = GitCli::with_repo_config(|| {
        GitCli::push_with_options(
            source.path(),
            "origin",
            Some("main"),
            false,
            false,
            Transfer::reserve(source.path(), tauri::ipc::Channel::new(|_| Ok(()))).unwrap(),
        )
    });
    assert!(result.success, "{:?}", result);
    assert!(start.elapsed().as_secs() >= 31);
}
