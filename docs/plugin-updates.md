# 内置插件独立更新

P-Sign、Prism 和自定义背景都可在插件详情顶部导出当前安装版本的 ZIP。导出不依赖 Codex 的连接或插件的开关。ZIP 只包含插件文件和预编译渲染入口，配色、收藏和权限等本机设置不随包导出。

「设置与更新 → 内置插件更新」默认开启，独立于 Sparkle 的 Packpier 软件更新。后台检查有单独的周期和偏好。手动检查也使用同一插件源，点击更新时只下载选中插件的 ZIP。停用的插件可以更新，仍保持停用。更新保留用户排序和原有的插件数据目录。

## 软件与插件的一致性

- 新装或首次迁移到支持独立更新的宿主时，为三个内置插件保存初始 ZIP。后续软件更新保留已安装版本，其中包括之前独立安装的版本。
- `Resources/PluginBootstrapPins.json` 记录随已发布宿主提供的初始 ZIP 摘要。发布软件时保留历史摘要，并将该次发布 App 内 `Contents/Resources/Marketplace/Runtime/bootstrap-pins.json` 中新增的摘要合并进去。这样新宿主仍可识别旧安装。摘要只应来自可信的构建产物。
- 已签名的更新写入独立的插件版本记录，当前版和上一版随同一原子写入保存。重新打开 Packpier 时会重新验证记录。窗口宿主替换目标插件的渲染入口，加载失败时恢复旧版。
- 独立更新适用于渲染层。涉及 Prism/背景 Swift 服务变更的更新应设置对应的最低宿主版本。第三方 ZIP 继续走单独的导入、授权和运行路径。

## 单插件发布产物

1. 生成当次要发布的插件版本。运行 `Scripts/plugin-archives.py` 更新源码 ZIP，再跑 `Scripts/build.sh` 生成预编译运行包。复制 App 中 `Contents/Resources/Marketplace/Runtime/<id>.zip` 为 `<id>-<version>.zip`。插件包和更新清单可在独立的 GitHub Release 中提供。
2. 为候选版本制作 JSON 清单（下例的摘要需要用实际 ZIP 的 SHA-256 构造）。保留同一清单里其他插件当前有效的条目。

```json
{
  "schema": 1,
  "plugins": [{
    "id": "prism",
    "version": "0.1.16",
    "minHostVersion": "0.1.34",
    "rendererAPI": 1,
    "url": "https://github.com/JFireworm/packpier/releases/download/plugin-feed/prism-0.1.16.zip",
    "sha256": "<64 characters, lowercase hex>",
    "notes": {"zh-Hans": "更新说明", "en": "Release notes"}
  }]
}
```

3. 签名内容是 UTF-8 前缀 `Packpier built-in plugin feed v1\n`（末尾为实际 LF），紧接清单的原始字节。运行 `python3 Scripts/release.py --sign-plugin-payload <prefixed-payload>`。脚本使用当前「登录」钥匙串中的 `JMWFireworm.packpier` 签名，经 `PackpierPluginPublicKey` 验证后输出 Base64 签名。发布文件 `plugins.json` 保存两个 Base64 字段，`manifest` 是原始清单，`signature` 是签名。先上传插件 ZIP，再替换 `plugin-feed` Release 中的清单。这个 Release 始终保留为非 Latest。

## 本地试用

运行 `make check` 验证三个 ZIP 的离线导出、单插件更新、验签拒绝、宿主升级版本保留和窗口加载回退。运行 `Tests/plugin-updates.py --preview <新 .app 路径>` 可从 `build/Packpier.app` 生成独立试用 App。它使用隔离库和临时签名验证同一更新流程，可试用 Prism 更新和自定义背景的版本限制。
