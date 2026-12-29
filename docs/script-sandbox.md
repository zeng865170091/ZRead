# 纯 JS 书源兼容边界

- 导入的所有书源默认未授权沙箱，即使 JSON 内含 scriptAllowed 字段。用户在书源管理选择单一书源并确认后才允许执行，随后手动启用。撤回后静态重检、禁用含脚本的书源；编辑/替换源时清除授权与旧诊断。
- 仅支持明确的全段或尾部 `@js:` / `<js>...</js>`，搜索 URL 可返回声明式地址或参数，列表脚本返回 JSON 数组，字段脚本返回纯 JSON 数据。输入为 result、key、page、baseUrl，声明式提取可作为脚本前缀。Java 调用、jsLib、JSONPath 自带脚本过滤、多段复杂混合、登录及付费脚本仍不支持。
- QuickJS-Emscripten release-sync 0.32.0 固定依赖，Worker 内每次创建并释放新运行时/上下文。没有宿主函数、网络、文件、系统命令、Java、凭据、DOM 或模块加载器暴露；不执行 pending jobs。用户提供的 URL 输出仍经同源请求计划编译与原生安全重验。UI 仅渲染文本。
- 24 MiB guest heap、256 KiB stack、150ms 解释器 interrupt deadline、单次输入/输出 2 MiB、脚本长度 16384；每链路最多 1024 脚本调用及 15 秒执行等待预算。解释器内置操作可能无法及时中断，因此实际 Worker 外层 3.5 秒硬超时会终止整个 Worker，下一次重新初始化。Tauri CSP 允许本地 WebAssembly 载入，不允许 JS eval 或任意网络。
- 回归：纯结果、全新隔离上下文、宿主/Java 不存在、无限循环、栈/内存/输出上限、跨域和凭据 URL 拒绝。实际 Chromium 用与 Tauri 同型 CSP 验证显式开关、正常链路、耗时内置操作触发外层终止、下一次工作恢复、撤回权限，无外部 HTTP。仅使用自建合成脚本，不执行用户分享的真实第三方源 JS。
