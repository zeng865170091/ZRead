# 安全免安装在线更新（0.3.5）

关于页可由用户主动检查版本；仅显示经签名验证且高于当前版本的发布。更新前确认并完整保存阅读数据，下载到程序目录内新建的 `.zread-update-*` 文件夹。固定官方仓库 HTTPS 路径及 GitHub 发布资源重定向白名单，最大 100 MiB。清单 Ed25519 签名涵盖版本、长度、SHA256 和精确 URL；下载后的文件和更新器本身再次验证。无公钥、签名错误、未知地址、降级或摘要不一致时不执行。

Windows 中仅支持将程序命名为 `zread.exe`。通过同目录已验签的新程序辅助模式等待旧进程退出，复制并校验替换文件，将原程序重命名为更新目录下 `previous.exe`，再将新程序移入原位置并启动。替换失败或新程序进程无法启动时，尝试原子恢复旧 EXE。已启动后才发生的程序故障不自动降级数据库；旧 EXE 保留供人工恢复，必要时先从旧版相容的数据备份恢复。更新目录的 EXE 副本可在确认新版运行正常后手工清理，不删除书架及应用数据。

## 首次启用签名发布（用户授权发布时）

当前开发阶段未配置生产签名公钥，也未发布签名 EXE；此时关于页明示在线更新未启用。普通 GitHub 推送仍只做测试，不打包、不发布。仅用户明确需求时打包免安装程序。

1. 在你控制的安全电脑上创建 Ed25519 私钥（OpenSSL）。仅保存在你自己的安全位置，不提交到仓库、不发送私钥内容：
   ```sh
   openssl genpkey -algorithm ED25519 -out zread-update-private.pem
   python scripts/sign-update-manifest.py --key zread-update-private.pem --print-public-key
   ```
2. 把输出的 **64 字符公钥（非私钥）** 配入 GitHub 仓库 Actions 变量 `ZREAD_UPDATE_PUBLIC_KEY`；本地构建也可通过同名环境变量设置。首次用该公钥构建的 EXE 需手动替换一次。定期安全备份自己的私钥；更换公钥需要再次手动安装信任新的公钥版本。
3. 确认要发布的正确版本及源码提交，按需构建免安装 `zread.exe`。在可信签名电脑上运行：
   ```sh
   python scripts/sign-update-manifest.py --key zread-update-private.pem --version 0.3.5 --exe zread.exe --out zread-update.json
   ```
   如果发布后续版本，应对应修改版本参数，且必须与 EXE 的内置版本一致。签名脚本只本地读取并签名，不上传、不覆盖已有清单。
4. 经发布授权，在该仓库创建对应公开 GitHub Release tag `v0.3.5`（或后续版本），同时放入 `zread.exe` 与 `zread-update.json`，使最新正式版链接可用。不使用 GitHub Actions 临时构建产物 ZIP 代替签名发布。

验收：模拟签名的合法清单、篡改大小/摘要/地址、版本比较、回滚和前端确认/保存顺序；开发期间未执行下载的 EXE，实际签名发布及两版 Windows 程序的联网替换/重启仍须启用后验收。

## 0.3.9：离线发布验收

发布前先使用可信公钥而不是私钥运行只读验证，版本参数必须对应当次构建：
```sh
python scripts/verify-update-manifest.py --manifest zread-update.json --exe zread.exe --public-key <已配入构建的64字符公钥> --version 0.3.9
```
检查通过会报告版本、长度、SHA256 与公钥 SHA256 指纹；与应用关于页检查更新时的公钥指纹核对。验证脚本不下载、不上传、不执行 EXE。原生更新器在下载、清单写入、复核、辅助进程启动任一步骤失败时，清理本次临时目录中的候选文件，不触碰当前运行程序和旧版备份。正式签名密钥仍由用户自己保管，尚未配置发布。本次仅离线测试合成文件。
