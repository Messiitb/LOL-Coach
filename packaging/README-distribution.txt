LOL Coach v3.3.1 · Windows 便携完整版
=======================================

【这是什么】
LOL Coach 是一个只读官方公开数据与本机资料的英雄联盟 ADC 对局教练：
BP 实时教练、赛前预案、实战指挥、LOL 助手（选人/对局分析）、VOD 复盘台、
局内悬浮层与装备推荐、离线语音包与语音提醒，全部在这台电脑上运行。

【系统要求】
- Windows 10 / 11 64 位 桌面系统，并安装 Microsoft Edge WebView2 Runtime
  （Windows 11 与新版 Windows 10 通常自带；若提示缺少，请到微软官网安装 Evergreen WebView2 Runtime）。
- 解压后约占 500 MB，建议保留 1.5 GB 以上空闲磁盘空间（含首次启动后的缓存与对局数据）。
- 无需安装 Node.js、Python 或其他运行库：本包已内置 Node 运行时、独立 Python 环境
  以及视频处理、小地图识别所需的全部本机依赖。

【怎么启动】
1. 将压缩包完整解压到任意文件夹（路径可含中文；不要直接在压缩包内双击运行）。
2. 双击 Start-LOL-Coach.cmd（或直接运行 LoLCoach.exe）。
3. 首次启动需要几秒钟启动本地服务（127.0.0.1:8768），随后打开“LOL Coach”桌面窗口。
   托盘图标可显示/隐藏窗口，右键可退出。
4. 想先体验？在首页点击“演示一局”，会用合成数据完整走一遍 BP→实战→复盘，无需启动游戏。

【怎么用】
- 真实对局：启动英雄联盟客户端并进入对局后，本软件只读官方 Live Client Data 接口（127.0.0.1:2999）
  与本机 LCU 公开接口；不读内存、不注入、不改游戏文件、不替你操作。选人/BP 使用 LCU 只读接口。
- 局内悬浮层 / 小地图识别 / 屏幕识读：在“实战指挥”页开启屏幕共享并选择游戏窗口；
  程序只处理你主动共享的屏幕图像，不写盘、不上传。识别所需 Python + OpenCV + ONNX Runtime 已内置。
- VOD 复盘：进入“VOD 复盘台”，上传本地录像（≤4 GB）或录入逐局记录；取帧、统计与图表由随包 Python、
  imageio-ffmpeg 与 Pillow 在本机完成。首次调用会加载模型与 Python，稍等几秒即可。
- 语音：内置离线“御姐教练声线”120 句，可在“设置 → 语音设置”试听、启用/停用、逐句管理；全部本机播放，不联网。
- 软件更新：桌面版启动约 10 秒后会自动在后台读取 GitHub Releases 的最新 update.json（每天最多 1 次，只读取版本清单，不上传任何数据；可在“设置 → 关于我们”关闭“启动时自动检查更新”，关闭后仍可手动“检查更新”）。
  发现新版本且未忽略时，首页顶部会出现更新横幅、设置齿轮出现红点；设置 → 关于我们 → 检查更新可随时手动检查。
  点击“立即更新”会自动下载（可取消）、校验大小与 SHA256 并解压，完成后可选“立即重启”或“稍后”（下次启动时自动替换并重启），个人数据 live-coach-data（设置/复盘记录/语音文件）不受影响。忽略某版本后不再提示该版本，但手动检查仍会显示新版本。
- 桌面壳专属的置顶、BP 侧浮窗与局内覆盖层由 LoLCoach.exe 提供；也可用 Edge/Chrome 打开
  http://127.0.0.1:8768/ 使用全部网页功能。

【数据与隐私】
- 全部数据只保存在本文件夹的 live-coach-data 子目录（报告、VOD 记录/截图、语音导入、闪现报点、窗口缓存等）。
- 平时不登录、不上传；桌面版仅在你开启“启动时自动检查更新”时每天至多 1 次、或在你点击“检查更新/立即更新”时访问 GitHub Releases 读取版本清单。把本软件分享给别人时，请分享原始压缩包，不要把你自己的
  live-coach-data\reports、live-coach-data\lol-vod、live-coach-data\desktop-webview2 等个人数据一起打包。

【常见问题】
- 端口 8768 被占用：先完全退出正在运行的 LOL Coach（托盘图标右键退出），或关闭占用 8768 的程序后重试。
- 桌面窗口打不开 / 白屏：确认系统已安装 Edge WebView2 Runtime；也可先运行 Start-LOL-Coach.cmd，
  再用 Edge/Chrome 手动打开 http://127.0.0.1:8768/ ，网页端功能完整可用。
- 安全软件提示：本程序是未签名的本地小工具（自编译 C# 启动器 + 本地 Node 服务），可能被误报；
  可添加信任后运行。软件不修改系统目录、不写注册表、不安装系统服务或驱动。
- VOD / 小地图 / 自动抓屏不可用：确认 live-coach\vendor\python 目录完整（勿被安全软件隔离）。
- 请勿删除或拆散 runtime、live-coach、live-coach-data、LoLCoach.exe 及其三个 DLL 的相对位置。

【第三方组件】
- Node.js（MIT）、Python 3.12（PSF License）、NumPy（BSD）、Pillow（HPND）、OpenCV（Apache-2.0）、
  ONNX Runtime（MIT）、imageio-ffmpeg / FFmpeg（遵循其随附许可）、protobuf / flatbuffers / packaging（各自开源许可）、
  LoL-AI-Coach（https://github.com/zhanglbthu/LoL-AI-Coach ，本地内嵌方法脚本，仅本机只读使用）、
  Microsoft Edge WebView2 SDK（按微软许可）。
- 英雄、装备与图标等素材来自 Riot Data Dragon / CommunityDragon 公开数据；本项目与 Riot Games、腾讯无关。

【附带文档】
- MANUAL-zh.md：开发者使用说明全文（功能边界、数据来源、各页面说明与排障）。
- 重新打包：在源码根目录运行 build-release.ps1，可重新生成同款分发包。
