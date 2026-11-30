// 和操作系统窗口直接打交道的部分。真正的实现只在 Windows 上；其他系统上是能编过、能跑起来的简化版，方便在开发机上自查。

use tauri::{AppHandle, WebviewWindow};

#[cfg(windows)]
mod imp {
    use std::sync::atomic::Ordering;
    use std::time::Duration;

    use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
    use windows::Win32::Foundation::{HWND, POINT, RECT};
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
    use windows::Win32::UI::WindowsAndMessaging::{
        GetCursorPos, GetSystemMetrics, GetWindowLongPtrW, GetWindowRect, SetWindowLongPtrW, SetWindowPos, ShowWindow,
        GWL_EXSTYLE, HWND_TOPMOST, SM_SWAPBUTTON, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SW_HIDE,
        SW_SHOWNOACTIVATE, WS_EX_APPWINDOW, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT,
        GetForegroundWindow, IsWindow, SetForegroundWindow,
    };
    use std::sync::atomic::AtomicBool;
    use std::sync::Mutex;

    /// 小窗现在是不是借着键盘（详情、搜索、设置页要用 ↑↓、回车、打字）
    static KEYBOARD: AtomicBool = AtomicBool::new(false);
    /// 借键盘之前，用户正在用的是哪个窗口；还键盘时还给它
    static PREV: Mutex<isize> = Mutex::new(0);

    use crate::Shell;

    fn hwnd(win: &WebviewWindow) -> Option<HWND> {
        win.hwnd().ok()
    }

    /// 把窗口的扩展样式改成我们要的：永远是「工具窗口」（不进任务栏和 Alt+Tab），
    /// 需要点穿时再加上「鼠标事件穿过去」。只动这几位，别的位（置顶、不抢焦点）原样保留。
    /// 每次都先读现在的值再比较，被别处改掉了也会改回来。
    fn apply_ex_style(h: HWND, through: bool) {
        unsafe {
            let cur = GetWindowLongPtrW(h, GWL_EXSTYLE);
            let pass = (WS_EX_TRANSPARENT.0 | WS_EX_LAYERED.0) as isize;
            let mut want = (cur | WS_EX_TOOLWINDOW.0 as isize) & !(WS_EX_APPWINDOW.0 as isize) & !pass;
            if through {
                want |= pass;
            }
            // 平时点它不抢焦点；借键盘的时候才允许它成为前台窗口
            if KEYBOARD.load(Ordering::SeqCst) {
                want &= !(WS_EX_NOACTIVATE.0 as isize);
            } else {
                want |= WS_EX_NOACTIVATE.0 as isize;
            }
            if want != cur {
                SetWindowLongPtrW(h, GWL_EXSTYLE, want);
            }
        }
    }

    pub fn prepare(win: &WebviewWindow) {
        if let Some(h) = hwnd(win) {
            apply_ex_style(h, false);
        }
    }

    /// 显示时不激活（不抢焦点），并且重新放到最上层
    pub fn show_window(win: &WebviewWindow, show: bool) {
        let Some(h) = hwnd(win) else { return };
        unsafe {
            if show {
                let _ = ShowWindow(h, SW_SHOWNOACTIVATE);
                let _ = SetWindowPos(h, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            } else {
                let _ = ShowWindow(h, SW_HIDE);
            }
        }
    }

    /// 借键盘：记下用户正在用的窗口，让小窗成为前台（只在用户刚点过小窗时调用，系统允许）
    pub fn take_keyboard(win: &WebviewWindow) {
        let Some(h) = hwnd(win) else { return };
        unsafe {
            let fg = GetForegroundWindow();
            if fg != h && !fg.is_invalid() {
                *PREV.lock().unwrap() = fg.0 as isize;
            }
            KEYBOARD.store(true, Ordering::SeqCst);
            apply_ex_style(h, false);
            let _ = SetForegroundWindow(h);
        }
        let _ = win.set_focus();
    }

    /// 还键盘：不再接受焦点，前台还给原来的窗口
    pub fn release_keyboard(win: &WebviewWindow) {
        let Some(h) = hwnd(win) else { return };
        if !KEYBOARD.swap(false, Ordering::SeqCst) {
            return;
        }
        unsafe {
            apply_ex_style(h, false);
            let prev = std::mem::take(&mut *PREV.lock().unwrap());
            let p = HWND(prev as *mut core::ffi::c_void);
            if prev != 0 && GetForegroundWindow() == h && IsWindow(Some(p)).as_bool() {
                let _ = SetForegroundWindow(p);
            }
        }
    }

    /// 位置和大小一次改好（分两次改会先跳一下）
    pub fn set_bounds(win: &WebviewWindow, x: i32, y: i32, w: i32, h: i32) {
        let Some(hw) = hwnd(win) else { return };
        unsafe {
            let _ = SetWindowPos(hw, None, x, y, w, h, SWP_NOZORDER | SWP_NOACTIVATE);
        }
    }

    fn cursor() -> Option<POINT> {
        let mut p = POINT::default();
        unsafe { GetCursorPos(&mut p).ok()? };
        Some(p)
    }

    fn window_rect(h: HWND) -> Option<RECT> {
        let mut r = RECT::default();
        unsafe { GetWindowRect(h, &mut r).ok()? };
        Some(r)
    }

    /// 鼠标主键现在按着吗（有人把左右键对调了，那主键就是右键）
    fn primary_down() -> bool {
        unsafe {
            let key = if GetSystemMetrics(SM_SWAPBUTTON) != 0 { VK_RBUTTON } else { VK_LBUTTON };
            (GetAsyncKeyState(key.0 as i32) as u16 & 0x8000) != 0
        }
    }

    /// 告诉网页鼠标在哪（相对窗口左上角，网页像素）、左键按着没有、窗口右上角在哪。
    /// 拉拉队要知道鼠标是不是在它身边（不一定压在窗口上）、被拖着走时窗口有多快。
    /// 鼠标离窗口很远、什么都没变时不发
    fn report_cursor(app: &AppHandle, win: &WebviewWindow, c: POINT, r: RECT, dragging: bool) {
        use std::sync::Mutex;
        static LAST: Mutex<Option<(i32, i32, bool, i32, i32)>> = Mutex::new(None);
        let down = primary_down();
        let near = c.x > r.left - 160 && c.x < r.right + 160 && c.y > r.top - 160 && c.y < r.bottom + 160;
        let key = (c.x, c.y, down, r.right, r.top);
        let mut last = LAST.lock().unwrap();
        if *last == Some(key) {
            return;
        }
        let was_near = last.map(|(x, y, _, _, _)| x > r.left - 160 && x < r.right + 160 && y > r.top - 160 && y < r.bottom + 160).unwrap_or(false);
        *last = Some(key);
        if !near && !was_near && !dragging {
            return;
        }
        let s = win.scale_factor().unwrap_or(1.0);
        let _ = app.emit(
            "cursor",
            serde_json::json!({
                "x": (c.x - r.left) as f64 / s, "y": (c.y - r.top) as f64 / s, "down": down,
                "right": r.right as f64 / s, "top": r.top as f64 / s, "drag": dragging, "near": near,
            }),
        );
    }

    pub fn cursor_offset(win: &WebviewWindow) -> Option<(i32, i32)> {
        let (c, r) = (cursor()?, window_rect(hwnd(win)?)?);
        Some((c.x - r.left, c.y - r.top))
    }

    /// 一直在后台跑的小循环：
    ///   · 鼠标在「有内容」的矩形里 → 窗口正常接收点击；在外面 → 整窗点穿；进出时告诉网页（网页自己收不到「离开」）
    ///   · 正在拖动 → 让窗口跟着鼠标走，松手时记下右上角
    ///   · 顺手保证「工具窗口」样式一直在
    pub fn spawn_watcher(app: AppHandle) {
        std::thread::spawn(move || loop {
            let sh = app.state::<Shell>();
            let shown = sh.shown.load(Ordering::SeqCst);
            let (Some(win), true) = (crate::main_window(&app), shown) else {
                if sh.inside.swap(false, Ordering::SeqCst) {
                    let _ = app.emit("pointer", false);
                }
                std::thread::sleep(Duration::from_millis(200));
                continue;
            };
            let Some(h) = hwnd(&win) else {
                std::thread::sleep(Duration::from_millis(200));
                continue;
            };

            let drag = *sh.drag.lock().unwrap();
            if let Some((dx, dy)) = drag {
                apply_ex_style(h, false);
                if primary_down() {
                    if let Some(c) = cursor() {
                        unsafe {
                            let _ = SetWindowPos(h, None, c.x - dx, c.y - dy, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
                        }
                        if let Some(r) = window_rect(h) {
                            report_cursor(&app, &win, c, r, true);
                        }
                    }
                } else {
                    *sh.drag.lock().unwrap() = None;
                    if let Some(r) = window_rect(h) {
                        crate::drag_finished(&app, r.right, r.top);
                    }
                }
                std::thread::sleep(Duration::from_millis(8));
                continue;
            }

            let mut inside = false;
            if let (Some(c), Some(r)) = (cursor(), window_rect(h)) {
                report_cursor(&app, &win, c, r, false);
                let scale = win.scale_factor().unwrap_or(1.0);
                let (x, y) = ((c.x - r.left) as f64 / scale, (c.y - r.top) as f64 / scale);
                inside = sh.rects.lock().unwrap().iter().any(|q| x >= q[0] && x < q[0] + q[2] && y >= q[1] && y < q[1] + q[3]);
                // 按着键的时候不切换：按住一行拖出了有内容的地方，松手前还要能收到松开
                if !primary_down() {
                    apply_ex_style(h, !inside);
                }
            }
            if sh.inside.swap(inside, Ordering::SeqCst) != inside {
                let _ = app.emit("pointer", inside);
            }
            std::thread::sleep(Duration::from_millis(30));
        });
    }
}

#[cfg(not(windows))]
mod imp {
    use tauri::{AppHandle, PhysicalPosition, PhysicalSize, WebviewWindow};

    pub fn prepare(_win: &WebviewWindow) {}
    pub fn show_window(win: &WebviewWindow, show: bool) {
        let _ = if show { win.show() } else { win.hide() };
    }
    pub fn take_keyboard(win: &WebviewWindow) {
        let _ = win.set_focus();
    }
    pub fn release_keyboard(_win: &WebviewWindow) {}
    pub fn set_bounds(win: &WebviewWindow, x: i32, y: i32, w: i32, h: i32) {
        let _ = win.set_size(PhysicalSize::new(w as u32, h as u32));
        let _ = win.set_position(PhysicalPosition::new(x, y));
    }
    pub fn cursor_offset(_win: &WebviewWindow) -> Option<(i32, i32)> {
        None
    }
    pub fn spawn_watcher(_app: AppHandle) {}
}

pub fn prepare(win: &WebviewWindow) {
    imp::prepare(win)
}
pub fn show_window(win: &WebviewWindow, show: bool) {
    imp::show_window(win, show)
}
pub fn set_bounds(win: &WebviewWindow, x: i32, y: i32, w: i32, h: i32) {
    imp::set_bounds(win, x, y, w, h)
}
pub fn cursor_offset(win: &WebviewWindow) -> Option<(i32, i32)> {
    imp::cursor_offset(win)
}
pub fn take_keyboard(win: &WebviewWindow) {
    imp::take_keyboard(win)
}
pub fn release_keyboard(win: &WebviewWindow) {
    imp::release_keyboard(win)
}
pub fn spawn_watcher(app: AppHandle) {
    imp::spawn_watcher(app)
}
