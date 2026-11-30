// CheerUp Windows 版的外壳。界面全部在 ui/ 里用网页画；这里只做网页做不到的事：
//   · 窗口：透明、无边框、置顶、不抢焦点、不进任务栏，透明的地方点穿（shell.rs）
//   · 窗口大小和位置：按「右上角钉在哪」摆，和 Mac 版一样，变大变小时右上角的按钮不离开鼠标
//   · 取行情：腾讯的接口是 GBK 编码、不允许网页跨域取，所以由这里去取、转成文字交给网页
//   · 读写配置文件 %USERPROFILE%\.cheerup\config.json（和 Mac 版的 ~/.cheerup/config.json 同一种格式）
//   · 托盘图标、全局快捷键（Ctrl+Alt+S 隐藏/显示，Ctrl+Alt+D 展开/收起看板）、开机启动、截图里隐藏

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod shell;

use std::io::Read as _;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use serde_json::{Map, Value};
use tauri::menu::{MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt as _, Modifiers, Shortcut, ShortcutState};

/// 外壳的运行状态。网页和 watcher 线程都会读写
#[derive(Default)]
pub struct Shell {
    /// 网页上「有内容」的矩形（x, y, 宽, 高），单位是网页里的像素。鼠标在这些矩形外面时整窗点穿
    pub rects: Mutex<Vec<[f64; 4]>>,
    /// 正在拖动：按下那一刻鼠标离窗口左上角多远（屏幕像素）
    pub drag: Mutex<Option<(i32, i32)>>,
    /// 右上角钉在哪（屏幕像素）。窗口变大变小都以它为准
    pub anchor: Mutex<Option<(i32, i32)>>,
    /// 网页想要的窗口大小（网页像素），用来在拖到另一块屏幕后按新屏幕的缩放重新算
    pub want: Mutex<(f64, f64)>,
    pub shown: AtomicBool,
    /// 鼠标是不是在「有内容」的地方
    pub inside: AtomicBool,
    pub hotkey_ok: AtomicBool,
}

// ───────────── 文件 ─────────────

/// 配置目录：%USERPROFILE%\.cheerup（测试时可以用 CHEERUP_HOME 换一个，不碰正式配置）
fn config_dir(app: &AppHandle) -> PathBuf {
    if let Some(d) = std::env::var_os("CHEERUP_HOME") {
        return PathBuf::from(d);
    }
    app.path().home_dir().unwrap_or_else(|_| PathBuf::from(".")).join(".cheerup")
}

const DEFAULT_CONFIG: &str = r#"{
  "stocks": ["sh000001", "600519", "00700", "AAPL", "NVDA", "hf_XAU"],
  "aliases": {},
  "refreshSeconds": 3,
  "opacity": 0.95,
  "hoverOpacity": 0.95,
  "fontSize": 11,
  "color": true,
  "theme": "dark",
  "label": "name",
  "menuBarIcon": true,
  "hideFromScreenShare": false,
  "detailAutoCloseSeconds": 5,
  "maxVisibleRows": 8
}
"#;

/// 先写到旁边的临时文件再改名：写到一半断电也不会留下半个配置
fn write_atomic(path: &PathBuf, text: &str) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

fn mtime_ms(path: &PathBuf) -> u64 {
    std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(Serialize)]
struct ConfigFile {
    text: Option<String>,
    mtime: u64,
    /// 这次是第一次运行：配置文件是刚刚新建的
    created: bool,
}

#[tauri::command]
fn config_read(app: AppHandle) -> ConfigFile {
    let path = config_dir(&app).join("config.json");
    let mut created = false;
    if !path.exists() {
        created = write_atomic(&path, DEFAULT_CONFIG).is_ok();
    }
    ConfigFile { text: std::fs::read_to_string(&path).ok(), mtime: mtime_ms(&path), created }
}

#[tauri::command]
fn config_mtime(app: AppHandle) -> u64 {
    mtime_ms(&config_dir(&app).join("config.json"))
}

#[tauri::command]
fn config_write(app: AppHandle, text: String) -> Result<u64, String> {
    let path = config_dir(&app).join("config.json");
    write_atomic(&path, &text)?;
    Ok(mtime_ms(&path))
}

fn safe_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 32 && name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
}

/// 上次拿到的行情存一份，下次启动先显示它，不用等网络
#[tauri::command]
fn cache_read(app: AppHandle, name: String) -> Option<String> {
    if !safe_name(&name) {
        return None;
    }
    std::fs::read_to_string(config_dir(&app).join(format!("cache_{name}.txt"))).ok()
}

#[tauri::command]
fn cache_write(app: AppHandle, name: String, text: String) {
    if safe_name(&name) {
        let _ = write_atomic(&config_dir(&app).join(format!("cache_{name}.txt")), &text);
    }
}

/// 程序自己记的东西（位置、收起没有、看的哪一页…），相当于 Mac 版的 UserDefaults
fn state_path(app: &AppHandle) -> PathBuf {
    config_dir(app).join("state.json")
}

fn load_state(app: &AppHandle) -> Map<String, Value> {
    std::fs::read_to_string(state_path(app))
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default()
}

static STATE_LOCK: Mutex<()> = Mutex::new(());

pub fn state_set(app: &AppHandle, key: &str, value: Value) {
    let _g = STATE_LOCK.lock().unwrap();
    let mut m = load_state(app);
    if m.get(key) == Some(&value) {
        return;
    }
    m.insert(key.to_string(), value);
    if let Ok(text) = serde_json::to_string_pretty(&Value::Object(m)) {
        let _ = write_atomic(&state_path(app), &text);
    }
}

#[tauri::command]
fn store_get(app: AppHandle) -> Value {
    Value::Object(load_state(&app))
}

#[tauri::command]
fn store_set(app: AppHandle, key: String, value: Value) {
    if key != "right" && key != "top" {
        state_set(&app, &key, value);
    }
}

// ───────────── 网络 ─────────────

/// 只许访问这几个行情服务器（和 Mac 版用的一样）
const HOSTS: &[&str] = &[
    "qt.gtimg.cn",
    "smartbox.gtimg.cn",
    "web.ifzq.gtimg.cn",
    "ifzq.gtimg.cn",
    "proxy.finance.qq.com",
    "push2his.eastmoney.com",
];

fn host_of(url: &str) -> Option<&str> {
    let rest = url.strip_prefix("https://")?;
    let end = rest.find(['/', '?']).unwrap_or(rest.len());
    Some(&rest[..end])
}

fn fetch(url: &str) -> Result<String, String> {
    let host = host_of(url).ok_or("bad url")?;
    if !HOSTS.contains(&host) {
        return Err(format!("host not allowed: {host}"));
    }
    let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(6)).build();
    let resp = agent
        .get(url)
        .set("Referer", "https://gu.qq.com")
        .set("User-Agent", "Mozilla/5.0")
        .call()
        .map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    resp.into_reader().take(4 << 20).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
    // 行情接口是 GBK（按 GB18030 解，能多认几个生僻字），其余接口是 UTF-8
    if host == "qt.gtimg.cn" {
        let (text, _, _) = encoding_rs::GB18030.decode(&bytes);
        Ok(text.into_owned())
    } else {
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    }
}

#[tauri::command]
async fn http_get(url: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || fetch(&url)).await.map_err(|e| e.to_string())?
}

// ───────────── 窗口 ─────────────

pub fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("main")
}

/// 屏幕上某个点所在那块屏幕的可用区域（不含任务栏）和缩放
fn work_area_at(win: &WebviewWindow, x: i32, y: i32) -> Option<((i32, i32, i32, i32), f64)> {
    let monitors = win.available_monitors().ok()?;
    let pick = monitors
        .iter()
        .find(|m| {
            let (p, s) = (m.position(), m.size());
            x >= p.x && x < p.x + s.width as i32 && y >= p.y && y < p.y + s.height as i32
        })
        .cloned()
        .or_else(|| win.primary_monitor().ok().flatten())?;
    let a = pick.work_area();
    let (l, t) = (a.position.x, a.position.y);
    Some(((l, t, l + a.size.width as i32, t + a.size.height as i32), pick.scale_factor()))
}

/// 按右上角的钉子摆窗口：放不下就往里挪，但钉子本身不动（下次变小时还回到原处）
fn place(app: &AppHandle) {
    let Some(win) = main_window(app) else { return };
    let sh = app.state::<Shell>();
    let (w, h) = *sh.want.lock().unwrap();
    if w <= 0.0 || h <= 0.0 {
        return;
    }
    let anchor = *sh.anchor.lock().unwrap();
    let (right, top) = match anchor {
        Some(a) => a,
        None => {
            // 第一次：主屏幕右下角，右边留 20、上沿离底 150（和 Mac 版一样）
            let Some(((_, _, r, b), s)) = win
                .primary_monitor()
                .ok()
                .flatten()
                .and_then(|m| work_area_at(&win, m.position().x + 1, m.position().y + 1))
            else {
                return;
            };
            let a = (r - (20.0 * s) as i32, b - (150.0 * s) as i32);
            *sh.anchor.lock().unwrap() = Some(a);
            a
        }
    };
    let Some(((l, t, r, b), s)) = work_area_at(&win, right - 1, top + 1) else { return };
    let (pw, ph) = ((w * s).ceil() as i32, (h * s).ceil() as i32);
    let m = (4.0 * s) as i32;
    let x = (right - pw).min(r - pw - m).max(l + m);
    let mut y = top.max(t + (2.0 * s) as i32);
    if y + ph > b - m {
        y = (b - m - ph).max(t + (2.0 * s) as i32);
    }
    shell::set_bounds(&win, x, y, pw, ph);
}

/// 网页按自己要画的东西算好窗口该多大（网页像素），这里按右上角钉住去摆
#[tauri::command]
fn set_frame(app: AppHandle, w: f64, h: f64) {
    *app.state::<Shell>().want.lock().unwrap() = (w, h);
    place(&app);
}

pub fn drag_finished(app: &AppHandle, right: i32, top: i32) {
    *app.state::<Shell>().anchor.lock().unwrap() = Some((right, top));
    state_set(app, "right", Value::from(right));
    state_set(app, "top", Value::from(top));
    // 拖到了另一块缩放不同的屏幕上：按那块屏幕的缩放重新算大小
    place(app);
}

#[tauri::command]
fn set_hit_rects(app: AppHandle, rects: Vec<[f64; 4]>) {
    *app.state::<Shell>().rects.lock().unwrap() = rects;
}

#[tauri::command]
fn start_drag(app: AppHandle) {
    if let Some(win) = main_window(&app) {
        if let Some(offset) = shell::cursor_offset(&win) {
            *app.state::<Shell>().drag.lock().unwrap() = Some(offset);
        }
    }
}

/// 截图和屏幕共享里看不见（Windows 10 2004 以上）
#[tauri::command]
fn set_capture_hidden(app: AppHandle, on: bool) -> Result<(), String> {
    main_window(&app).ok_or("no window")?.set_content_protected(on).map_err(|e| e.to_string())
}

#[tauri::command]
fn autostart_get(app: AppHandle) -> bool {
    app.autolaunch().is_enabled().unwrap_or(false)
}

#[tauri::command]
fn autostart_set(app: AppHandle, on: bool) -> Result<(), String> {
    let auto = app.autolaunch();
    if on { auto.enable() } else { auto.disable() }.map_err(|e| e.to_string())
}

#[derive(Serialize)]
struct Info {
    version: String,
    hotkey_ok: bool,
    shown: bool,
    inside: bool,
}

#[tauri::command]
fn shell_info(app: AppHandle) -> Info {
    let sh = app.state::<Shell>();
    Info {
        version: app.package_info().version.to_string(),
        hotkey_ok: sh.hotkey_ok.load(Ordering::SeqCst),
        shown: sh.shown.load(Ordering::SeqCst),
        inside: sh.inside.load(Ordering::SeqCst),
    }
}

pub fn set_shown(app: &AppHandle, show: bool) {
    let Some(win) = main_window(app) else { return };
    if !show {
        shell::release_keyboard(&win);
    }
    app.state::<Shell>().shown.store(show, Ordering::SeqCst);
    shell::show_window(&win, show);
    let _ = app.emit("shown", show);
}

fn toggle_shown(app: &AppHandle) {
    let now = app.state::<Shell>().shown.load(Ordering::SeqCst);
    set_shown(app, !now);
}

/// 气泡开着时，把 R / C / H 三个字母登记成全局快捷键（不抢焦点：别的键照常打进用户正在用的程序，
/// 只有这三个字母被接走）；气泡一收就撤掉。和 Mac 版一样
#[tauri::command]
fn bubble_keys(app: AppHandle, on: bool) {
    let gs = app.global_shortcut();
    for code in [Code::KeyC, Code::KeyR, Code::KeyH] {
        let k = Shortcut::new(None, code);
        if on {
            if !gs.is_registered(k) {
                let _ = gs.register(k);
            }
        } else if gs.is_registered(k) {
            let _ = gs.unregister(k);
        }
    }
}

/// 详情展开、翻到搜索或设置页时借键盘；回到普通列表时还回去（和 Mac 版一样）
#[tauri::command]
fn keyboard(app: AppHandle, on: bool) {
    if let Some(win) = main_window(&app) {
        if on { shell::take_keyboard(&win) } else { shell::release_keyboard(&win) }
    }
}

#[tauri::command]
fn hide_window(app: AppHandle) {
    set_shown(&app, false);
}

#[tauri::command]
fn quit(app: AppHandle) {
    app.exit(0);
}

// ───────────── 托盘 ─────────────

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let toggle = MenuItemBuilder::with_id("toggle", "显示 / 隐藏").build(app)?;
    let quit = MenuItemBuilder::with_id("quit", "退出").build(app)?;
    let menu = MenuBuilder::new(app).item(&toggle).separator().item(&quit).build()?;
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("CheerUp")
        .menu(&menu)
        .show_menu_on_left_click(false) // 左键是隐藏/显示，右键才出菜单
        .on_menu_event(|app, event| match event.id().as_ref() {
            "toggle" => toggle_shown(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                toggle_shown(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

// ───────────── 启动 ─────────────

fn main() {
    let show_key = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyS);
    let board_key = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyD);
    tauri::Builder::default()
        // 已经开着的时候再双击一次：不开第二个，把已有的小窗叫出来
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| set_shown(app, true)))
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    if shortcut.mods.is_empty() {
                        // 气泡开着时的 C / R / H
                        let letter = match shortcut.key {
                            Code::KeyC => "C",
                            Code::KeyR => "R",
                            Code::KeyH => "H",
                            _ => return,
                        };
                        let _ = app.emit("bubble-key", letter);
                    } else if *shortcut == show_key {
                        toggle_shown(app);
                    } else if *shortcut == board_key {
                        // 藏着的时候先叫出来；展开 / 收起交给网页
                        let was = app.state::<Shell>().shown.load(Ordering::SeqCst);
                        if !was {
                            set_shown(app, true);
                        }
                        let _ = app.emit("toggle-board", was);
                    }
                })
                .build(),
        )
        .manage(Shell::default())
        .setup(move |app| {
            let handle = app.handle().clone();
            let sh = app.state::<Shell>();
            let gs = handle.global_shortcut();
            let ok = gs.register(show_key).is_ok();
            let _ = gs.register(board_key);
            sh.hotkey_ok.store(ok, Ordering::SeqCst);
            let _ = build_tray(&handle);

            let st = load_state(&handle);
            if let (Some(r), Some(t)) = (st.get("right").and_then(Value::as_i64), st.get("top").and_then(Value::as_i64)) {
                *sh.anchor.lock().unwrap() = Some((r as i32, t as i32));
            }
            if let Some(win) = main_window(&handle) {
                shell::prepare(&win); // 还没显示的时候先把窗口样式设好
                shell::spawn_watcher(handle.clone());
                // 窗口等网页排好版、告诉了大小以后再显示（见 ui 里的 show_ready）
            }

            // 冒烟测试：设了这个环境变量就打印一行状态、几秒后自己退出
            if std::env::var_os("CHEERUP_SMOKE").is_some() {
                let h = handle.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_secs(5));
                    // 让网页把自己的状态写进 state.json 的 smoke 一项，方便自查
                    if let Some(w) = main_window(&h) {
                        let _ = w.eval("Host.invoke('store_set',{key:'smoke',value:{page:App.board.page,mini:App.mini,target:App.target,win:App.win,shown:App.shown,cheer:App.cheerRunning}})");
                    }
                    std::thread::sleep(Duration::from_secs(1));
                    let sh = h.state::<Shell>();
                    println!(
                        "smoke: shown={} hotkey_ok={} want={:?} anchor={:?}",
                        sh.shown.load(Ordering::SeqCst),
                        sh.hotkey_ok.load(Ordering::SeqCst),
                        *sh.want.lock().unwrap(),
                        *sh.anchor.lock().unwrap()
                    );
                    h.exit(0);
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            config_read,
            config_mtime,
            config_write,
            cache_read,
            cache_write,
            store_get,
            store_set,
            http_get,
            set_frame,
            set_hit_rects,
            start_drag,
            set_capture_hidden,
            autostart_get,
            autostart_set,
            shell_info,
            show_ready,
            bubble_keys,
            keyboard,
            hide_window,
            quit
        ])
        .run(tauri::generate_context!())
        .expect("error while running CheerUp");
}

/// 网页第一次排好版后调用：这时窗口大小已经对了，再显示，免得先闪一个默认大小的空窗口
#[tauri::command]
fn show_ready(app: AppHandle) {
    if !app.state::<Shell>().shown.load(Ordering::SeqCst) {
        set_shown(&app, true);
    }
}
