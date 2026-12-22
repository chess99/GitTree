# 应用内更新

启用“启动时自动检查更新”后，GitTree 会在启动时检查 GitHub Releases 上的最新正式版，每 24 小时最多自动检查一次。你也可以随时在设置中点击“检查更新”。

如果更新窗口中有“安装并重启”按钮，请先保存工作，等待正在运行的 Git 操作完成。点击按钮后，GitTree 会下载所选版本的安装包，验证签名和版本号，然后安装并重启。系统可能要求授权。

旧版客户端需要手动安装一次包含更新公钥的版本。如果没有“安装并重启”按钮，或更新失败，请点击“前往 GitHub 下载”。

## 配置更新签名

更新签名用于验证安装包的来源和版本，独立于 Windows 代码签名和 macOS 代码签名。

### 生成密钥

首次配置时，在可信设备上从项目根目录运行以下命令。

```sh
npm ci
mkdir -p ~/.tauri
npm run tauri -- signer generate -w ~/.tauri/gittree.key
```

按提示设置密码，离线备份私钥和密码。不要将私钥或密码提交到仓库。

### 配置 GitHub Actions

在仓库的 **Settings → Secrets and variables → Actions** 中添加以下配置。先保存私钥和密码，再添加公钥以启用签名。

| 类型 | 名称 | 值 |
| --- | --- | --- |
| Secret | `TAURI_SIGNING_PRIVATE_KEY` | `gittree.key` 的文件内容 |
| Secret | `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | 私钥密码 |
| Variable | `GITTREE_UPDATE_PUBLIC_KEY` | `gittree.key.pub` 的文件内容 |

## 发布与验证

确认 `package.json`、`src-tauri/Cargo.toml` 和 `src-tauri/tauri.conf.json` 中的版本一致，再推送对应的正式版标签，例如 `v1.2.3`。

[发布工作流](../.github/workflows/release.yml) 仅在 `yuandaowang/GitTree` 发布正式版时启用更新签名。构建时，公钥会编译进客户端。发布时，工作流对 Windows 和 Linux 安装包以及两种架构的 macOS 应用归档签名，将版本号写入签名，并把签名和下载地址汇总到同一 Release 的 `latest.json`。如果启用了 SignPath，更新签名在 Windows 代码签名完成后生成。

发布后，在 macOS、Windows 和 Linux 上从带有公钥的旧版执行更新，确认重启后显示目标版本。若安装包改名，请同步修改[签名脚本](../.github/scripts/sign-updates.mjs)和[测试](../.github/scripts/sign-updates.test.mjs)。

## 停用与密钥更换

- 删除 `GITTREE_UPDATE_PUBLIC_KEY` 后，新发布的版本不再附带更新清单，用户仍可通过 GitHub 手动下载。
- 如果私钥丢失或泄露，请立即停用签名，生成新密钥并替换 GitHub Actions 中的配置。使用旧公钥的客户端无法验证新签名，需要通知用户手动安装包含新公钥的版本。
