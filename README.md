# ZRead

Windows 本地优先小说阅读器（0.1.1 基础版）。界面以编辑器工作台为参考，不依赖 VS Code 或常驻云服务。

## 当前功能

- 导入本地 TXT（UTF-8、带 BOM 的 UTF-16、GB18030），识别章节、长文本自动分块、目录跳转、阅读位置记忆。
- 启动进入独立书架首页，支持按书名／作者筛选、最近阅读、进度展示、选书续读及移除；阅读工作台仍有章节树。深浅主题、字号调节、工作台／精简／单行阅读区域；Alt+左右键切章，Esc 恢复工作台。此版本布局只改变应用内部阅读区域，并非系统级透明悬浮窗。
- 导入本地 Legado 风格 JSON 书源、按地址去重、启停、查看不兼容原因、删除；只执行满足明确限制的简单 CSS 规则。
- 已启用的书源并发搜索（3 个工作单元）、在线详情／目录／正文、按需缓存章节；取消搜索停止启动剩余请求，已发请求在超时内结束。
- Tauri 桌面数据保存在系统应用数据目录的 SQLite 文件，不上传书源、正文或阅读记录。开发时浏览器预览使用独立 IndexedDB，仅支持本地 TXT。

## MVP 书源兼容范围

这是阅读3.0 JSON 的**基础子集**，不是完整兼容引擎。搜索 URL 支持 GET 模板 `{{key}}` 和 `{{page}}`（当前只取第一页）；选择器字段支持 `@css:` 标准 CSS 与 `@text`、`@href` 等字段，支持搜索、详情（可选）、单页目录和单页正文。不支持 XPath、JSONPath、JS、登录、自定义请求头、跨域、重定向、分页目录／正文、网络代理或动态浏览器抓取。已识别的复杂规则导入后保留但禁用；其他不支持的规则会在解析中报错，不应把导入成功视为源可用。在实际授权来源接入前先用合成 HTML 夹具验证。

仅供阅读自己拥有合法访问权的内容。项目不内置任何真实小说、在线书源、网站账号或绕过付费方式。示意 fixture 使用 example.org，不会自动联网。不能把书源脚本放到高权限渲染进程运行；基础版原生网络层限制同源公网 IPv4、默认端口、无重定向、固定解析地址、12 秒超时与 2 MiB 响应上限。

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

开发阶段只交付免安装的 `zread.exe`。GitHub Actions 执行前端测试、类型检查、Rust 测试和免安装构建，产物 `ZRead-Windows-x64-EXE` 解压后直接运行（系统需要 WebView2）；更新时先退出旧程序，再覆盖 EXE，无需卸载。应用标识与 SQLite 数据目录保持不变，书架、书源及阅读进度不会因替换 EXE 而被主动清除。正式版本再规划签名与在线更新。Windows 实际交互及真实书源仍需验收。数据库为基础快照方案，总数据上限 64 MiB；后续会拆分章节缓存和元数据。

## 设计参考与许可

- [hadc188/reader](https://github.com/hadc188/reader)：Legado 桌面阅读和规则兼容规格参考。
- [aooiuu/any-reader](https://github.com/aooiuu/any-reader)：规则引擎和多端架构参考。
- [xiaoyangxea/code-novel-reader](https://github.com/xiaoyangxea/code-novel-reader)：工作台交互参考。
- 直接使用 Vue、Tauri、reqwest、rusqlite、encoding_rs 等标准开源组件，未将上述应用的源代码或书源复制到本仓库。本仓库依据现有 LICENSE 发布；第三方依赖保留各自许可，发布时应补齐依赖许可清单。
