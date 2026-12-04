# 工作日志 - 2026-12-02

session-id: 20261202-2152

## [22:55] 重构清理: v0.2.0 一致性清理（包 1，Plan/1）

- 文件：src/modules/agentTools.ts（paper-deconstruction 数据桥死岛 171 行删除 + 注册注释「六个工具」改「四个」）、src/modules/analysis/prompts.ts（预设 deep-deconstruct → deep-read 自包含深度精读，去四层素材表述）、package.json（删 sync:skill 死脚本）、test/toolRegistry.test.ts（mock 样例名 paper_material_search → wps_pull_note，断言语义不变）、.prettierignore（删 addon/content/skills/ 与 vendor/ 死条目）、zh-CN/en-US addon.ftl（对称删 20 旧键 + 2 空注释块）、typings/i10n.d.ts（build 重生成，-20 行）、README.md、doc/README-zhCN.md（对齐 v0.2.0：④ Archive/沉淀、去 Material records 与 vendor、contract 描述、Zotero 10+、并发数归 Process/加工、deep read/深度精读）
- 决策：预设只改 PRESET_PROMPTS 播种源码，老用户存量 pref 不迁移（prompts.ts:144-149 仅空 raw 播种）；文档 tab 名对齐界面 Archive/沉淀；测试入口以 test:unit 为准，不新增 vitest 配置
- 验证：tsc OK / lint:check OK / test:unit 263 passing / test:contract 195 键 OK / zotero-plugin build 0.2.0 OK（未 bump）/ 存在性锁全仓 grep 残留=0 / 双语键集合 diff 对称 / git 对账 -276+41
- 未验证：真机运行（用户选定验证深度 = 静态+单测+构建）；老用户存量 deep-deconstruct 预设仍引用已删方法论，需手动编辑（交付说明已提示）

## [23:20] 缺陷修复+文档: 包 2 附件异步 + 包 3 交接文档（Plan/2）

- 文件：src/modules/zoteroItem.ts（+getAttachmentDataUrlAsync/+hydrateAttachmentPaths，52 行）、syncEngine.ts（resolveImageSrc 改 await 异步版 + 渲染前 hydrate）、craftSync.ts（渲染前 hydrate）、agentTools.ts（删 extractItemData 死 import）、test/attachmentAssets.test.ts（新增 10 用例）、doc/HANDOFF.md（新增，交接方案 v0.2.0 版）
- 决策：resolveImageSrc 本就 async → 内部改异步零签名变化；extractItemData 保持同步供预览；hydrate 必须在 buildNoteXml（hash）之前；TDD 闭环（修前 TypeError → 修后 10 通过）
- 验证：新测试 10 passing / 全量 273 passing / tsc OK / lint OK / contract OK / build 0.2.0 OK / 主链同步 getFilePath 直接调用=0（Plan/2 GATE-1～3）
- 未验证：真机回归（远端附件场景 + 包 1 清理后的菜单/设置页）
