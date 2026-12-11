use serde::Serialize;
use std::process::Command;
use volumecontrol::AudioDevice;

#[derive(Serialize)]
struct AudioState {
    volume: u8,
    muted: bool,
}

fn audio_state(device: &AudioDevice) -> Result<AudioState, String> {
    Ok(AudioState {
        volume: device.get_vol().map_err(|error| error.to_string())?,
        muted: device.is_mute().map_err(|error| error.to_string())?,
    })
}

#[tauri::command]
fn get_audio_state() -> Result<AudioState, String> {
    let device = AudioDevice::from_default().map_err(|error| error.to_string())?;
    audio_state(&device)
}

#[tauri::command]
fn toggle_mute() -> Result<AudioState, String> {
    let device = AudioDevice::from_default().map_err(|error| error.to_string())?;
    let muted = device.is_mute().map_err(|error| error.to_string())?;
    device.set_mute(!muted).map_err(|error| error.to_string())?;
    audio_state(&device)
}

#[tauri::command]
fn set_volume(volume: u8) -> Result<AudioState, String> {
    let device = AudioDevice::from_default().map_err(|error| error.to_string())?;
    device.set_vol(volume.min(100)).map_err(|error| error.to_string())?;
    audio_state(&device)
}

#[tauri::command]
fn system_action(action: &str) -> Result<(), String> {
    match action {
        "lock" => platform::lock(),
        "screenshot" => platform::screenshot(),
        "desktop" => platform::show_desktop(),
        _ => Err("未知系统操作".to_string()),
    }
}

#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    app.exit(0);
}

#[cfg(target_os = "windows")]
mod platform {
    use super::Command;

    #[link(name = "user32")]
    extern "system" {
        fn LockWorkStation() -> i32;
        fn keybd_event(virtual_key: u8, scan_code: u8, flags: u32, extra_info: usize);
    }

    pub fn lock() -> Result<(), String> {
        if unsafe { LockWorkStation() } == 0 {
            Err("Windows 锁屏失败".to_string())
        } else {
            Ok(())
        }
    }

    pub fn screenshot() -> Result<(), String> {
        Command::new("explorer.exe")
            .arg("ms-screenclip:")
            .spawn()
            .map(|_| ())
            .map_err(|error| format!("无法启动 Windows 截图工具：{error}"))
    }

    pub fn show_desktop() -> Result<(), String> {
        const KEY_UP: u32 = 0x0002;
        const WINDOWS: u8 = 0x5B;
        const D: u8 = 0x44;
        unsafe {
            keybd_event(WINDOWS, 0, 0, 0);
            keybd_event(D, 0, 0, 0);
            keybd_event(D, 0, KEY_UP, 0);
            keybd_event(WINDOWS, 0, KEY_UP, 0);
        }
        Ok(())
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use super::Command;

    fn apple_script(script: &str) -> Result<(), String> {
        let status = Command::new("osascript")
            .args(["-e", script])
            .status()
            .map_err(|error| format!("无法运行 macOS 快捷操作：{error}"))?;
        if status.success() {
            Ok(())
        } else {
            Err("快捷操作失败，请检查 TouchDot 的辅助功能权限".to_string())
        }
    }

    pub fn lock() -> Result<(), String> {
        apple_script("tell application \"System Events\" to key code 12 using {control down, command down}")
    }

    pub fn screenshot() -> Result<(), String> {
        Command::new("screencapture")
            .arg("-i")
            .spawn()
            .map(|_| ())
            .map_err(|error| format!("无法启动 macOS 截图工具：{error}"))
    }

    pub fn show_desktop() -> Result<(), String> {
        apple_script("tell application \"System Events\" to key code 103")
    }
}

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            #[cfg(target_os = "macos")]
            {
                app.set_activation_policy(tauri::ActivationPolicy::Accessory);
                app.set_dock_visibility(false);
            }
            let _ = app;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_audio_state,
            toggle_mute,
            set_volume,
            system_action,
            quit_app
        ])
        .run(tauri::generate_context!())
        .expect("TouchDot 启动失败");
}
