/**
 * UI 层门面：向后保持 `./ui` 的导入路径不变。
 *
 * 实现已按职责拆分到 `src/modules/ui/`：
 * - shared  通用小工具（转义 / 窗口 / 标签 / item 查找）
 * - dialogs 结果提示与对话框（冲突 / 删除映射）
 * - history 文献笔记档案窗口
 * - pull    取回修改（WPS / Craft 回流）
 * - sync    成稿主线（生成 / 更新笔记 + 可选 AI 深化）
 * - menu    右键 / 工具菜单注册
 */
export { runSync } from "./ui/sync";
export { openSyncHistory, closeSyncHistoryWindow } from "./ui/history";
export { pullFromWps, pullFromCraft, pullFromAllTargets } from "./ui/pull";
export { registerMenus, unregisterMenus, analyzeSelection } from "./ui/menu";
