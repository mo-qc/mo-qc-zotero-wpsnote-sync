# 工作日志 - 2026-12-06

session-id: 优化与发布 v0.2.2

## [上午] 优化实施（Wave 1-7）

- 动作：静态审计（3 路）→ 修复正确性/安全/性能 → 每 Wave 全量门禁
- 结果：单测 280 → 356；lint/tsc/contract/build 全绿；模板标题 9.01ms→0.01ms、正文 8.97ms→3.61ms（同进程基准）
- 关键改动：映射 `libraryID:itemKey` + 文件权威存储、MCP 写 fail-closed、冲突/部分失败语义、自保存 token、并发与 Craft 取消、WPS 响应校验与重试、惰性模板、build 不再自动 bump

## [中午] 真机复验（zotero-dev MCP）

- 六项清单全过：迁移后 pref 9331 字节不变、群组库探针轮询后保留、MCP 401/400/写工具门控、Craft 只读轮询 1808ms、设置页令牌/预览/工作台、reload 窗口关闭与 16ms 落盘
- 真实双目标同步两次：第二次 craftDocId/hash 不变、WPS noteId 不变、14.7s→1.2s
- 修正：craftSync 搜索兜底归属比较统一为 mappingKeyFor（对照实验表明现行不可达，属口径统一）
- 证据：doc/HANDOFF.md §〇结果表

## [下午] 发布 v0.2.2

- 提交：`2430ead` feat（59 文件）、`40aa3f2` chore: release v0.2.2；annotated tag `v0.2.2` 已推送 main 与 tag
- CI：Release run `47612336990` 成功；Release `v0.2.2` XPI 可下载（153712 bytes，SHA-256 `f70c3380374be4d2671bf05198ead4ed2c2ad418885fa3d40ffc9b055f35564a`），manifest=0.2.2
- update.json / update-beta.json（固定 release tag 的 assets）均已指向 v0.2.2 与对应 update_link
- 装机：Release XPI 本机安装 + reload，version=0.2.2、alive=true、23 条映射全部带库前缀、meta v=2
- 未覆盖：WPS 本地端（18930 未启动）与真实 429 限流端到端、AI 快捷分析真实模型调用
