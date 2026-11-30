# CheerUp · Windows 版（开发中）

用 [Tauri](https://tauri.app) 做：界面是网页技术画的（`ui/`），外面套一层很薄的壳（`src-tauri/`）。Mac 版在仓库根目录的 `main.swift`，两边互不影响。

进度：Mac 版的功能都已搬过来（看板、拉拉队、详情走势、搜索添加、设置、引导），等在 Windows 上实测。测试步骤见 [TESTING.md](TESTING.md)。

## 目录

| 位置 | 是什么 |
|---|---|
| `ui/core.js` | 配置、代码规则、行情解析、市场时段（照 Mac 版搬） |
| `ui/cheer.js` | 拉拉队的姿势和画法 |
| `ui/motion.js` | 拉拉队的动作数据：整套动作、喝咖啡、走开回来、换花球、被拖时的晃 |
| `ui/detail.js` | 看板的详情区（走势图、区间条、指标）和小窗里的页面（添加 / 设置 / 引导）的画法 |
| `ui/pages.js` | 设置、搜索添加、引导的逻辑 |
| `ui/bubble.js` | 鼠标停在拉拉队身上时冒出的气泡 |
| `ui/board.js` | 看板（列表页）的画法和鼠标 |
| `ui/app.js` | 主程序：刷新、换页、收起展开、改配置 |
| `ui/host.js` | 和外壳说话；用浏览器打开时改走开发服务 |
| `dev/film.html` | 开发用：把拉拉队的动作画成连环画，和 Mac 版 `--film` 逐帧对照 |
| `dev/serve.py` | 开发时在浏览器里看界面：`python3 windows/dev/serve.py`，打开 http://127.0.0.1:5183 |
| `src-tauri/src/main.rs` | 外壳：取行情、读写配置、窗口大小和位置、托盘、快捷键、开机启动、截图里隐藏 |
| `src-tauri/src/shell.rs` | 和 Windows 窗口直接打交道的部分：点穿、不进任务栏、拖动、借键盘和还键盘 |
| `src-tauri/tauri.conf.json` | 窗口怎么开：透明、无边框、置顶、不抢焦点 |

## 编译

在 Mac 上直接编免安装版（需要 rustup 和 `brew install mingw-w64`），产物在 `windows/dist/`：

```bash
bash windows/build-on-mac.sh
```

在 Windows 上（需要 Rust 和 Node）：

```bash
cd windows
npx @tauri-apps/cli@2 build
```
