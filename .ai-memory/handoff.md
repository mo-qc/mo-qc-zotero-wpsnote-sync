# Handoff Checkpoint

**更新时间**: 2026-12-06（**v0.2.2 已发布**：commit 2430ead/40aa3f2、tag v0.2.2、Release XPI 与 update manifests 均已验证并装机）
**当前目标**: v0.2.2 已发布并装机验证。后续候选见 doc/HANDOFF.md §〇「本轮未做」（Agent 自动确认收敛、AI 正文预算、WPS_KEEP 属性白名单、双目标状态拆分、图片异步化）

## 交接

- **已完成项**（带验证证据）：Plan/1 一致性清理；Plan/2 附件链（2026-12-03 纠偏：数值 ID / library-scoped key，14 用例）；Plan/3 Wave 1/2 修复（动态 FTL 文案、设置页横向溢出、XUL menulist、工作台 CSS/checkbox/下拉、轮询 pref 事件顺序、档案背景）；2026-12-04 v0.2.1 标签、GitHub Release XPI 与 update manifests 已发布；全量 280 单测 + tsc + lint + contract + build；本插件错误 0
- **相关文件**（精确路径）：`Plan/2`（GATE-5 附件纠偏）、`Plan/3`（续作审计表）、`doc/HANDOFF.md`、`.ai-memory/20261204/daily.md`
- **本轮优化**：映射库作用域键 + 文件权威存储、MCP 写 fail-closed、同步冲突/部分失败语义、自保存 token、并发与 Craft 取消、模板惰性渲染（标题 9.01ms→0.01ms）、build 不再自动 bump。352+ 单测 / contract / tsc / lint 全绿
- **真机复验**：六项清单全过（证据见 doc/HANDOFF.md §〇）；真实双目标同步幂等、pref 不再增长、关闭落盘 16ms；探针与 MCP 配置均已恢复
- **未完成项**（下一步 + 入口）：WPS 本地端（18930 未启动）与真实 429 限流端到端、AI 快捷分析模型调用；Plan/3 Wave 3 冲突/轮询对话框实机截图；Wave 4 最终四屏与证据归档；工作台“快捷分析一次”端到端（会调用模型并写子笔记，需择机）；WPS 链真机复验（启动 WPS 笔记使 18930 监听后 `api.syncItem`）；syncMapping 9.5KB pref 性能警告的存储迁移
- **阻塞项**：WPS 真机复验依赖 WPS 笔记客户端启动；快捷分析端到端依赖模型调用成本/环境
