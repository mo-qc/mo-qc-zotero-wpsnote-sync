pref("mcpInterfaceType", "cloud");
pref("mcpConfigJson", "");
pref("wpsMcpEndpoint", "https://ainote.kdocs.cn/mcp-svc/mcp");
pref("wpsMcpApiKey", "");
pref("localMcpUrl", "http://127.0.0.1:18930/mcp");
pref("localMcpToken", "");
pref("defaultTags", "Zotero");
pref("updateExisting", true);
pref("incrementalSync", true);
pref("promptOnConflict", false);
pref("titleTemplate", "[Zotero] {{title}}");
pref("bodyTemplate", "");
pref("syncMapping", "{}");
pref("syncIncludeAbstract", true);
pref("syncIncludeAttachments", true);
pref("syncIncludeAnnotations", true);
pref("syncIncludeTags", true);
pref("syncIncludeNotes", true);
pref("autoSyncEnabled", false);
pref("autoSyncOnModify", false);
pref("autoSyncTag", "");
// 自动同步的文献库白名单（JSON 数组的 libraryID）。空 = 未配置：
// 默认同步除订阅(feed)库外的所有库；配置后严格按所选库同步。
pref("autoSyncLibraries", "");
pref("syncConcurrency", 2);
pref("changePollEnabled", true);
pref("changePollInterval", 30);
pref("mcpServerWriteEnabled", false);
pref("mcpServerToken", "");
pref("syncTargetWps", true);
pref("syncTargetCraft", false);
pref("craftApiLink", "");
pref("craftApiToken", "");
pref("craftFolderId", "");
pref("colorSemanticMap", "");
pref("readingPreset", "full");
pref("craftArchiveByTag", false);
// paper-deconstruction 素材库目录（空 = 默认 {Zotero数据目录}/paper-materials）
pref("paperLibraryDir", "");
// 素材库记录是否生成 Zotero 笔记（随现有同步链进 WPS/Craft）
pref("paperMaterialSync", true);
