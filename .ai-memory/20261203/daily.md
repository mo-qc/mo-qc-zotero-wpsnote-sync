# 工作日志 - 2026-12-03

session-id: 20261202-2152（同会话延续）

## [00:30] 真机验证: zotero-dev MCP 装机回归（Plan/2 GATE-4）

- 动作：xpi install + reload（v0.2.0）；包 1 新播种验证（清空 pref → reload → deep-read 播种成功 → 恢复原 pref → reload）；Craft 真实同步 2KRXL348 两次
- 结果：initialized ✓ / 菜单 10 项 ✓ / wps\_\* 四工具注册 ✓ / 新播种 deep-read 自包含 ✓ / 存量 pref 不迁移且已恢复 ✓ / Craft 更新成功且幂等稳定 ✓ / 错误台本插件零报错 ✓
- 环境限制：WPS 本地 18930 未监听（WPS 笔记未启动）→ WPS 目标 initialize HTTP 0，非本批回归；WPS 链真机待服务启动后复验
- 证据归档：Plan/2 GATE-4
