# Privacy Policy

**GitTree** is a local-first desktop Git client built with Tauri v2, Rust, and React.

## Data Collection

- **No Telemetry or Analytics**: GitTree does not collect, track, or transmit usage analytics, crash reports, telemetry, or personal user data to any developer-controlled or third-party servers.
- **Local Storage Only**: Repository lists, workspace settings, labels, and preferences are stored locally on your machine using your operating system's application data directory.
- **Network Requests**: GitTree contacts your configured Git remotes when you explicitly trigger Git remote operations (`clone`, `fetch`, `pull`, `push`, remote branch/tag actions) or enable optional background auto-fetch, using your local Git credentials, SSH agent, and `.gitconfig`.
- **Updates**: Manual and optional startup checks contact the public GitHub Releases API with the app version in the user agent. When you confirm an in-app update, GitTree downloads the manifest and package from GitHub Releases. These requests do not include your repository list, Git credentials or working files.

## Security

- Untrusted newly discovered repositories block automatic local hook execution and external tool launches until explicitly trusted by the user.
- Exported diagnostics automatically redact detected credentials, tokens, and local home/clone directory paths.

## Contact

For privacy or security questions, please open an issue at [github.com/yuandaowang/GitTree/issues](https://github.com/yuandaowang/GitTree/issues).
