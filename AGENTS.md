## 版本发布硬规则

- 每次打包、安装或交付插件前，必须先递增插件版本号，并同步更新 `package.json`、`package-lock.json` 和 `package.json` 中的 `config.version`；不得复用原始版本号。
- 验证构建时也按新版本号构建，避免安装器因版本相同而跳过更新。

## Zotero → Craft 验证要求

- Zotero 侧使用 `zotero-dev` 触发同步并检查状态和日志；Craft 侧优先使用 Craft API 核对同步内容，需要验证实际渲染时使用 `TRAE-browseruse` 检查 Craft 网页版。
- 不直接操作 Zotero 或 Craft 桌面客户端界面；上述途径不可用时，说明阻塞，不回退到桌面点击。
- 本地测试通过不能代替 Craft 端验收。重新同步同一篇论文后，分别核对公式、表格和图注。
