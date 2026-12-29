# ZRead

Windows 本地优先小说阅读器（0.2.7 PC 阅读与搜索完善版）。界面以编辑器工作台为参考，不依赖 VS Code 或常驻云服务。

## 当前功能

- 导入无 DRM 的文本 EPUB（单文件 64 MiB，读取 OPF 标题/作者和 spine 顺序，正文仅纯文本；校验 ZIP 目录、CRC、路径、文本解压容量及 XML，不执行脚本、访问外部资源或提取到文件系统。不支持加密、图像专用或异常 EPUB）。
- 导入本地 TXT（UTF-8、带 BOM 的 UTF-16、GB18030，单文件 64 MiB），识别章节、长文本自动分块、目录跳转、阅读位置记忆。
- 连续阅读默认开启：接近章末预加载下一章并无缝滚动，章节相对进度随实际阅读位置保存；有限渲染窗口和按需向上加载保留手动上一章／下一章。可在工作台关闭连续阅读。
- 启动进入独立书架首页，支持按书名／作者筛选、书架分组、按最近阅读／书名／作者／进度排序、进度展示、选书续读及移除；阅读工作台仍有章节树。深浅／暖色主题、等宽／无衬线／衬线字体、字号、行距及正文宽度；工作台／精简／单行阅读区域。应用内快捷键 Alt+左右切章、PageUp/PageDown 滚动、Ctrl+B 切换精简、Ctrl+F 正文检索、Esc 恢复工作台，可关闭快捷键。此版本布局只改变应用内部阅读区域，并非系统级透明悬浮窗。
- 导入本地 Legado 风格 JSON 书源、按地址去重（跳过或更新同地址书源）、分组筛选、批量启停、查看不兼容原因、删除；显式单源搜索测试及耗时/结果记录。
- 已启用的书源分组并发搜索（3 个工作单元），默认搜索 40 个书源、可选 100 或全部；每源可选 1–3 页，重复请求或无新结果即停止，全局最多 3000 条；展示进度与错误、取消后丢弃迟到结果。按同名同作者聚合，用户选择具体书源；在线详情／目录／正文、按需缓存章节。
- 在线书籍可刷新目录（仅接受不改动旧章节的追加目录）、查找同名同作者候选并经当前章名称唯一匹配/正文预取后确认换源；不复用旧源正文。可从当前章起缓存接下来 20/50/100 个未缓存章节，取消后停止新请求，清理缓存时保留当前可见章节。
- 书签保存当前章和阅读位置，支持命名、删除、跳转；正文检索支持本地全文和在线已缓存章节，精确匹配并跳转到对应文字位置（最多展示 200 处）。换源保留书架分组，书签必须唯一匹配新目录，重定位章节开头。
- Tauri 桌面数据保存在系统应用数据目录的 SQLite 文件，不上传书源、正文或阅读记录。开发时浏览器预览使用独立 IndexedDB，仅支持本地 TXT/EPUB。

## 书源兼容范围（0.2.x）

移植了阅读3.0 原版 GPL-3.0 规则拆分、组合与 HTML/JSONPath/XPath 结果逻辑。支持声明式 CSS、默认 class/tag/id/children/text 链及索引、XPath、静态 JSONPath、&&/||/%%、RE2 兼容的正则净化、受控目录分页与正文分页。正文分页只在已知下一章边界时跟随分页，不默默拼入下一章。

搜索支持同源 GET/POST、UTF-8、GBK（含常见 GB2312/CP936 别名）、GB18030 查询字符编码；声明式 URL 配置、JSON/Form 请求体和有限无凭据请求头。允许 Accept、Accept-Language、User-Agent、同源 Referer 和受限 Content-Type；禁止 Cookie、Authorization 或凭据字段，并在原生侧重新验证。目标详情/目录/内容仍限制同源 GET，尚不支持独立 URL 配置参数；搜索可选每源 1–3 页，只有请求计划实际变化才继续；后续页失败保留前页。复杂 JS、JSONPath 脚本过滤、登录、付费操作、WebView、跨域/重定向和不支持的 Java 正则仍明确禁用。导入的旧书源会重新进行静态检查，不自动启用原本禁用的源；10,000 条、单个书源文件 64 MiB，书源规则后台解析及列表分页展示。**静态检查通过不代表实际书源可用**，未对第三方书站发请求。

仅用于用户有合法访问权的内容。不内置真实小说、在线书源、账号或绕过付费方案。测试使用合成夹具。原生网络层限制同源公网 IPv4、默认端口、无重定向、固定解析地址、12 秒超时、64 KiB POST 请求体与 2 MiB 单响应上限；正则使用 RE2JS 限制失控回溯，JSONPath 不开启脚本求值。远程内容只渲染为文本。

## 开发与验证

需要 Node.js 22+；桌面开发另需 Rust stable、Windows C++ Build Tools 和 WebView2（参阅 [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)）。

```sh
npm ci
npm test
npm run build
# 浏览器离线预览
npm run dev
# Tauri Windows 桌面开发
npm run tauri -- dev
# Windows 免安装 EXE 构建
npm run tauri -- build --no-bundle
cargo test --manifest-path src-tauri/Cargo.toml
```

开发阶段只交付免安装的 `zread.exe`。普通开发分支推送只运行前端测试、类型检查和 Rust 测试；仅在用户明确要求时以 workflow_dispatch 或 `[build-exe]` 标记触发免安装构建。产物 `ZRead-Windows-x64-EXE` 解压后直接运行（系统需要 WebView2）；更新时先退出旧程序，再覆盖 EXE，无需卸载。应用标识与 SQLite 数据目录保持不变，书架、书源及阅读进度不会因替换 EXE 而被主动清除。正式版本再规划签名与在线更新。Windows 实际交互及真实书源仍需验收。数据库为基础快照方案，总数据上限 128 MiB；导入前检查候选容量，超限拒绝而不破坏旧数据；后续会拆分章节缓存和元数据。

## 设计参考与许可

- [hadc188/reader](https://github.com/hadc188/reader)：Legado 桌面阅读和规则兼容规格参考。
- [aooiuu/any-reader](https://github.com/aooiuu/any-reader)：规则引擎和多端架构参考。
- [xiaoyangxea/code-novel-reader](https://github.com/xiaoyangxea/code-novel-reader)：工作台交互参考。
- 阅读原版 GPL-3.0 解析逻辑的翻译与适配详见 [第三方声明](THIRD_PARTY_NOTICES.md)（上游固定提交及修改说明）。ZRead 原 MIT 署名保留在 LICENSES 中，0.2.0 的组合工程采用 GPL-3.0-only。第三方依赖保留各自许可。
