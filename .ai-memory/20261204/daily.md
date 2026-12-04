# 工作日志 - 2026-12-04

session-id: 20261202-2152（同会话延续）

## [00:37] 修复: Plan/3 UI 阻断 Bug + 附件 API 纠偏

- 动作：真机审计设置页/工作台/档案窗；修复动态 FTL 裸键、设置页横向溢出、工作台 XUL 下拉与 CSS 注入、行内 checkbox 不可见、轮询 pref 事件顺序、档案 CSS 变量、模板 chip Event realm；复审附件链并改为数值 ID / library-scoped key 查询
- 结果：四 tab scrollWidth=clientWidth=593；工作台 menulist popup=open、checkbox 14×14、刷新保留所选指令；库勾选与轮询开关 pref 写入/恢复正确；附件 14 例按真实 API mock；全量 280 单测 + tsc + lint + contract + build 全绿；本插件错误 0
- 限制：WPS 链待客户端启动复验；Plan/3 对话框实机验收与最终四屏仍待收尾
- 证据归档：Plan/3 续作审计表、Plan/2 GATE-5

## [06:40] 最终打包 + 装机实测

- 动作：`npx zotero-plugin build` 生成 v0.2.0 XPI；zotero-dev MCP 安装 + reload；真机驱动设置页/工作台/档案窗/菜单；Craft 真实同步连续两次
- 结果：XPI 145K，SHA-256 `a289fa8bafbb179d1902edf1145d4a8ad1759e0274453c13bd2eb5e1183406d5`；插件 initialized/alive=true；四 tab 无横向溢出；工作台下拉/checkbox/样式正常；Craft 两次成功且 noteId 不变（幂等）
- 环境限制：WPS 笔记未启动，127.0.0.1:18930 连接拒绝；WPS 链未完成端到端
- 新告警：syncMapping pref 写入约 9.5KB 触发 Zotero 性能警告；功能正常，已登记后续存储迁移项
- 证据归档：Plan/3 最终打包装机复验

## [14:22] 发布: v0.2.1 标签 + GitHub Release XPI

- 动作：版本 0.2.0→0.2.1；lint/tsc/280 单测/contract/build 全绿；本机安装 0.2.1 并确认 initialized/alive=true；提交 `52f2864`，推送 `main` 与 annotated tag `v0.2.1`
- 结果：GitHub Actions Release run `47280407845` 成功；Release `v0.2.1` 已发布 XPI（148103 bytes，SHA-256 `53c990c8346f47816d0ddcf3a02bd8dbd97818583644b28fcfcadfa8d9096bca`）；下载后 unzip 完整性通过、manifest=0.2.1；固定 `release` 标签的 update.json/update-beta.json 均指向 v0.2.1
- 证据归档：GitHub Release `v0.2.1`、Actions run `47280407845`
