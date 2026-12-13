//! Windows game mode. All Win32 resources live on one message-pumping worker thread.
//! The worker also owns the sleep request, which is scoped to the calling thread.

use std::{
    collections::HashMap,
    ptr::null_mut,
    sync::{mpsc, Mutex},
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager};
use windows_sys::{
    core::GUID,
    Win32::{
        Foundation::{LocalFree, HWND},
        System::{
            Power::{
                PowerDeleteScheme, PowerDuplicateScheme, PowerGetActiveScheme,
                PowerSetActiveScheme, SetThreadExecutionState, ES_CONTINUOUS, ES_DISPLAY_REQUIRED,
                ES_SYSTEM_REQUIRED,
            },
            Threading::{GetCurrentProcessId, GetCurrentThreadId},
        },
        UI::{
            Input::KeyboardAndMouse::{
                GetKeyboardLayout, LoadKeyboardLayoutW, RegisterHotKey, UnregisterHotKey, MOD_ALT,
                MOD_CONTROL, MOD_NOREPEAT, VK_LWIN, VK_RWIN,
            },
            WindowsAndMessaging::{
                CallNextHookEx, GetForegroundWindow, GetWindowThreadProcessId, IsWindow,
                PeekMessageW, PostMessageW, PostThreadMessageW, SetWindowsHookExW,
                UnhookWindowsHookEx, KBDLLHOOKSTRUCT, MSG, PM_NOREMOVE, PM_REMOVE, WH_KEYBOARD_LL,
                WM_APP, WM_HOTKEY, WM_INPUTLANGCHANGEREQUEST,
            },
        },
    },
};

const STOP_MESSAGE: u32 = WM_APP + 17;
const HOTKEY_ID: i32 = 0x5444;
const HIGH_PERFORMANCE: GUID = GUID {
    data1: 0x8c5e7fda,
    data2: 0xe8bf,
    data3: 0x4a96,
    data4: [0x9a, 0x85, 0xa6, 0xe2, 0x3a, 0x8c, 0x63, 0x5c],
};

fn same_guid(left: GUID, right: GUID) -> bool {
    left.data1 == right.data1
        && left.data2 == right.data2
        && left.data3 == right.data3
        && left.data4 == right.data4
}

struct Worker {
    thread_id: u32,
    join: JoinHandle<()>,
}

#[derive(Default)]
pub struct GameModeState(Mutex<Option<Worker>>);

pub fn active(state: &GameModeState) -> bool {
    state.0.lock().is_ok_and(|worker| worker.is_some())
}

pub fn set(app: &AppHandle, enabled: bool) -> Result<bool, String> {
    let state = app.state::<GameModeState>();
    let mut worker = state.0.lock().map_err(|_| "游戏模式状态不可用")?;
    if worker.is_some() == enabled {
        return Ok(enabled);
    }
    if enabled {
        let window = app.get_webview_window("ball").ok_or("找不到悬浮窗口")?;
        let (ready_tx, ready_rx) = mpsc::sync_channel(1);
        let worker_app = app.clone();
        let join = thread::spawn(move || run_worker(worker_app, ready_tx));
        let thread_id = match ready_rx.recv_timeout(Duration::from_secs(8)) {
            Ok(Ok(thread_id)) => thread_id,
            Ok(Err(error)) => {
                let _ = join.join();
                return Err(error);
            }
            Err(_) => {
                // A worker that fails to report readiness must not leave a hook behind.
                let _ = join.join();
                return Err("游戏模式启动超时".into());
            }
        };
        if let Err(error) = window.set_ignore_cursor_events(true) {
            unsafe { PostThreadMessageW(thread_id, STOP_MESSAGE, 0, 0) };
            let _ = join.join();
            return Err(format!("无法开启鼠标穿透：{error}"));
        }
        *worker = Some(Worker { thread_id, join });
    } else {
        // Restore click access first, so even a slow cleanup never strands the user.
        if let Some(window) = app.get_webview_window("ball") {
            window
                .set_ignore_cursor_events(false)
                .map_err(|error| format!("无法关闭鼠标穿透：{error}"))?;
        }
        let old = worker.take().expect("checked above");
        if unsafe { PostThreadMessageW(old.thread_id, STOP_MESSAGE, 0, 0) } == 0 {
            return Err("无法停止游戏模式后台线程".into());
        }
        old.join.join().map_err(|_| "游戏模式后台线程异常退出")?;
    }
    drop(worker);
    let _ = app.emit("game-mode-changed", enabled);
    Ok(enabled)
}

fn run_worker(app: AppHandle, ready: mpsc::SyncSender<Result<u32, String>>) {
    let setup = (|| -> Result<(PowerGuard, SleepGuard, HookGuard, InputGuard), String> {
        let power = PowerGuard::start()?;
        let sleep = SleepGuard::start()?;
        let hook = HookGuard::start()?;
        let input = InputGuard::start()?;
        Ok((power, sleep, hook, input))
    })();
    let (power, sleep, hook, mut input) = match setup {
        Ok(resources) => resources,
        Err(error) => {
            let _ = ready.send(Err(error));
            return;
        }
    };
    // Creating the message queue before publishing the thread ID makes stop reliable.
    let mut message: MSG = unsafe { std::mem::zeroed() };
    unsafe { PeekMessageW(&mut message, null_mut(), 0, 0, PM_NOREMOVE) };
    if ready.send(Ok(unsafe { GetCurrentThreadId() })).is_err() {
        return;
    }

    'running: loop {
        while unsafe { PeekMessageW(&mut message, null_mut(), 0, 0, PM_REMOVE) } != 0 {
            if message.message == STOP_MESSAGE {
                break 'running;
            }
            if message.message == WM_HOTKEY && message.wParam == HOTKEY_ID as usize {
                let app = app.clone();
                thread::spawn(move || {
                    let _ = set(&app, false);
                });
            }
        }
        input.enforce_foreground();
        thread::sleep(Duration::from_millis(80));
    }
    input.restore();
    drop(hook);
    drop(sleep);
    drop(power);
}

struct PowerGuard {
    original: GUID,
    temporary: Option<GUID>,
}

impl PowerGuard {
    fn start() -> Result<Self, String> {
        unsafe {
            let mut original_ptr: *mut GUID = null_mut();
            let code = PowerGetActiveScheme(null_mut(), &mut original_ptr);
            if code != 0 || original_ptr.is_null() {
                return Err(format!("读取当前电源方案失败：{code}"));
            }
            let original = *original_ptr;
            LocalFree(original_ptr.cast());
            let mut temporary = None;
            let mut target = HIGH_PERFORMANCE;
            if PowerSetActiveScheme(null_mut(), &target) != 0 {
                let mut new_ptr: *mut GUID = null_mut();
                let code = PowerDuplicateScheme(null_mut(), &HIGH_PERFORMANCE, &mut new_ptr);
                if code != 0 || new_ptr.is_null() {
                    return Err(format!("高性能电源方案不可用，复制方案失败：{code}"));
                }
                target = *new_ptr;
                LocalFree(new_ptr.cast());
                temporary = Some(target);
                let code = PowerSetActiveScheme(null_mut(), &target);
                if code != 0 {
                    PowerDeleteScheme(null_mut(), &target);
                    return Err(format!("切换高性能电源方案失败：{code}"));
                }
            }
            Ok(Self {
                original,
                temporary,
            })
        }
    }
}

impl Drop for PowerGuard {
    fn drop(&mut self) {
        unsafe {
            // Do not overwrite a power plan the user changed while game mode ran.
            let mut current_ptr: *mut GUID = null_mut();
            if PowerGetActiveScheme(null_mut(), &mut current_ptr) == 0 && !current_ptr.is_null() {
                let current = *current_ptr;
                LocalFree(current_ptr.cast());
                if same_guid(current, HIGH_PERFORMANCE)
                    || self.temporary.is_some_and(|plan| same_guid(plan, current))
                {
                    PowerSetActiveScheme(null_mut(), &self.original);
                }
            }
            if let Some(temporary) = self.temporary {
                PowerDeleteScheme(null_mut(), &temporary);
            }
        }
    }
}

struct SleepGuard;

impl SleepGuard {
    fn start() -> Result<Self, String> {
        let result = unsafe {
            SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED)
        };
        if result == 0 {
            Err("无法启用屏幕与系统防休眠".into())
        } else {
            Ok(Self)
        }
    }
}

impl Drop for SleepGuard {
    fn drop(&mut self) {
        unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
    }
}

struct HookGuard(windows_sys::Win32::UI::WindowsAndMessaging::HHOOK);

impl HookGuard {
    fn start() -> Result<Self, String> {
        let hook = unsafe { SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard_hook), null_mut(), 0) };
        if hook.is_null() {
            return Err("无法安装 Win 键拦截钩子".into());
        }
        if unsafe {
            RegisterHotKey(
                null_mut(),
                HOTKEY_ID,
                MOD_CONTROL | MOD_ALT | MOD_NOREPEAT,
                0x47,
            )
        } == 0
        {
            unsafe { UnhookWindowsHookEx(hook) };
            return Err("Ctrl+Alt+G 已被其他程序占用，无法安全开启鼠标穿透".into());
        }
        Ok(Self(hook))
    }
}

impl Drop for HookGuard {
    fn drop(&mut self) {
        unsafe {
            UnregisterHotKey(null_mut(), HOTKEY_ID);
            UnhookWindowsHookEx(self.0);
        }
    }
}

unsafe extern "system" fn keyboard_hook(code: i32, wparam: usize, lparam: isize) -> isize {
    if code >= 0 {
        let key = (*(lparam as *const KBDLLHOOKSTRUCT)).vkCode;
        if key == VK_LWIN as u32 || key == VK_RWIN as u32 {
            return 1; // Suppress both key-down and key-up, including Win shortcuts.
        }
    }
    CallNextHookEx(null_mut(), code, wparam, lparam)
}

struct InputGuard {
    us: isize,
    originals: HashMap<isize, (u32, isize)>,
    last_request: Option<(isize, Instant)>,
}

impl InputGuard {
    fn start() -> Result<Self, String> {
        let hwnd = unsafe { GetForegroundWindow() };
        let mut originals = HashMap::new();
        if !hwnd.is_null() {
            let thread_id = unsafe { GetWindowThreadProcessId(hwnd, null_mut()) };
            if thread_id != 0 {
                let original = unsafe { GetKeyboardLayout(thread_id) } as isize;
                originals.insert(hwnd as isize, (thread_id, original));
            }
        }
        let us = unsafe {
            LoadKeyboardLayoutW("00000409\0".encode_utf16().collect::<Vec<_>>().as_ptr(), 0)
        };
        if us.is_null() || (us as usize & 0xffff) != 0x0409 {
            return Err("无法加载 US 英文键盘布局".into());
        }
        Ok(Self {
            us: us as isize,
            originals,
            last_request: None,
        })
    }

    fn enforce_foreground(&mut self) {
        unsafe {
            let hwnd = GetForegroundWindow();
            if hwnd.is_null() {
                return;
            }
            let mut pid = 0;
            let thread_id = GetWindowThreadProcessId(hwnd, &mut pid);
            if thread_id == 0 || pid == GetCurrentProcessId() {
                return;
            }
            let layout = GetKeyboardLayout(thread_id) as isize;
            if layout == self.us {
                return;
            }
            let hwnd_key = hwnd as isize;
            self.originals
                .entry(hwnd_key)
                .or_insert((thread_id, layout));
            if self
                .last_request
                .is_some_and(|(last, at)| last == hwnd_key && at.elapsed() < Duration::from_secs(1))
            {
                return;
            }
            PostMessageW(hwnd, WM_INPUTLANGCHANGEREQUEST, 0, self.us);
            self.last_request = Some((hwnd_key, Instant::now()));
        }
    }

    fn restore(&self) {
        for (&hwnd_key, &(thread_id, original)) in &self.originals {
            let hwnd = hwnd_key as HWND;
            let mut pid = 0;
            if unsafe { IsWindow(hwnd) } != 0
                && unsafe { GetWindowThreadProcessId(hwnd, &mut pid) } == thread_id
            {
                unsafe { PostMessageW(hwnd, WM_INPUTLANGCHANGEREQUEST, 0, original) };
            }
        }
    }
}
