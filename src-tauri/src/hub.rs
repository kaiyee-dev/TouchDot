use serde::Serialize;

#[derive(Serialize)]
pub struct Track {
    title: String,
    artist: String,
    source: String,
    playing: bool,
    position: f64,
    duration: f64,
    cover: Option<String>,
}

#[derive(Serialize)]
pub struct Notice {
    id: u32,
    title: String,
    body: String,
}

#[tauri::command]
pub async fn media(action: String, source: Option<String>) -> Result<Option<Track>, String> {
    if !matches!(
        action.as_str(),
        "read" | "play" | "pause" | "toggle" | "next" | "previous"
    ) {
        return Err("未知媒体操作".into());
    }
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(move || win::player(&action, source.as_deref()))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("系统媒体服务不可用 · {e}"));
    #[cfg(target_os = "macos")]
    return tauri::async_runtime::spawn_blocking(move || mac_player(&action, source.as_deref()))
        .await
        .map_err(|e| e.to_string())?;
}

#[cfg(windows)]
mod win {
    use super::*;
    use windows::{
        Media::Control::{
            GlobalSystemMediaTransportControlsSessionManager as Manager,
            GlobalSystemMediaTransportControlsSessionMediaProperties as Props,
            GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
        },
        Storage::Streams::{DataReader, InputStreamOptions},
        UI::Notifications::{
            Management::{
                UserNotificationListener as Listener,
                UserNotificationListenerAccessStatus as Access,
            },
            NotificationKinds,
        },
    };

    fn cover(p: &Props) -> windows::core::Result<Option<String>> {
        use base64::Engine;
        let stream = p.Thumbnail()?.OpenReadAsync()?.join()?;
        let len = stream.Size()?;
        if !(1..=524288).contains(&len) {
            return Ok(None);
        }
        let reader = DataReader::CreateDataReader(&stream.GetInputStreamAt(0)?)?;
        reader.SetInputStreamOptions(InputStreamOptions::None)?;
        let mut bytes = vec![0; reader.LoadAsync(len as u32)?.join()? as usize];
        reader.ReadBytes(&mut bytes)?;
        let mime = if bytes.starts_with(&[255, 216, 255]) {
            "jpeg"
        } else if bytes.starts_with(b"\x89PNG") {
            "png"
        } else {
            return Ok(None);
        };
        Ok(Some(format!(
            "data:image/{mime};base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        )))
    }
    pub fn player(action: &str, source: Option<&str>) -> windows::core::Result<Option<Track>> {
        let manager = Manager::RequestAsync()?.join()?;
        let session = {
            let sessions = manager.GetSessions()?;
            if let Some(app) = source {
                let mut target = None;
                for s in sessions {
                    if s.SourceAppUserModelId()?.to_string() == app {
                        let playing = s.GetPlaybackInfo()?.PlaybackStatus()? == Status::Playing;
                        if target.is_none() || playing {
                            target = Some(s);
                        }
                        if playing {
                            break;
                        }
                    }
                }
                let Some(s) = target else { return Ok(None) };
                s
            } else {
                if sessions.Size()? == 0 {
                    let key = match action {
                        "toggle" => 0xb3,
                        "next" => 0xb0,
                        "previous" => 0xb1,
                        _ => return Ok(None),
                    };
                    unsafe {
                        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
                            keybd_event, KEYEVENTF_KEYUP,
                        };
                        keybd_event(key, 0, 0, 0);
                        keybd_event(key, 0, KEYEVENTF_KEYUP, 0);
                    }
                    return Ok(None);
                }
                let mut session = manager.GetCurrentSession().or_else(|_| sessions.GetAt(0))?;
                if session.GetPlaybackInfo()?.PlaybackStatus()? != Status::Playing {
                    for s in sessions {
                        if s.GetPlaybackInfo().and_then(|i| i.PlaybackStatus()).ok()
                            == Some(Status::Playing)
                        {
                            session = s;
                            break;
                        }
                    }
                }
                session
            }
        };
        let accepted = match action {
            "play" | "pause" => {
                let info = session.GetPlaybackInfo()?;
                let play = action == "play";
                if play == (info.PlaybackStatus()? == Status::Playing) {
                    true
                } else if play && info.Controls()?.IsPlayEnabled()? {
                    session.TryPlayAsync()?.join()?
                } else if !play && info.Controls()?.IsPauseEnabled()? {
                    session.TryPauseAsync()?.join()?
                } else {
                    session.TryTogglePlayPauseAsync()?.join()?
                }
            }
            "toggle" => session.TryTogglePlayPauseAsync()?.join()?,
            "next" => session.TrySkipNextAsync()?.join()?,
            "previous" => session.TrySkipPreviousAsync()?.join()?,
            _ => true,
        };
        if !accepted {
            return Err(windows::core::Error::new(
                windows::core::HRESULT(-2147467259),
                "播放器拒绝了操作",
            ));
        }
        let p = session.TryGetMediaPropertiesAsync()?.join()?;
        let t = session.GetTimelineProperties()?;
        let playing = session.GetPlaybackInfo()?.PlaybackStatus()? == Status::Playing;
        let mut position = t.Position()?.Duration as f64 / 1e7;
        if playing {
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs_f64();
            let delta = now + 11644473600. - t.LastUpdatedTime()?.UniversalTime as f64 / 1e7;
            if (0.0..86400.).contains(&delta) {
                position += delta;
            }
        }
        Ok(Some(Track {
            title: p.Title()?.to_string(),
            artist: p.Artist()?.to_string(),
            source: session.SourceAppUserModelId()?.to_string(),
            playing,
            position,
            duration: t.EndTime()?.Duration as f64 / 1e7,
            cover: cover(&p).unwrap_or(None),
        }))
    }
    pub fn request() -> windows::core::Result<()> {
        Listener::Current()?.RequestAccessAsync()?.when(|_| {})?;
        Ok(())
    }
    pub async fn inbox() -> windows::core::Result<Option<Vec<Notice>>> {
        let listener = Listener::Current()?;
        if listener.GetAccessStatus()? != Access::Allowed {
            return Ok(None);
        }
        let items = listener
            .GetNotificationsAsync(NotificationKinds::Toast)?
            .await?;
        let mut list = vec![];
        for item in items {
            let Ok(bindings) = item
                .Notification()
                .and_then(|n| n.Visual())
                .and_then(|v| v.Bindings())
            else {
                continue;
            };
            let Ok(texts) = bindings.GetAt(0).and_then(|b| b.GetTextElements()) else {
                continue;
            };
            let body = texts
                .into_iter()
                .filter_map(|e| e.Text().ok())
                .map(|s| s.to_string())
                .collect::<Vec<_>>()
                .join(" · ");
            let title = item
                .AppInfo()
                .and_then(|a| a.DisplayInfo())
                .and_then(|d| d.DisplayName())
                .map(|s| s.to_string())
                .unwrap_or_else(|_| "系统通知".into());
            list.push((
                item.CreationTime()?.UniversalTime,
                Notice {
                    id: item.Id()?,
                    title,
                    body,
                },
            ));
        }
        list.sort_by_key(|x| std::cmp::Reverse(x.0));
        Ok(Some(list.into_iter().map(|x| x.1).collect()))
    }
}

#[tauri::command]
pub fn request_notifications() -> Result<(), String> {
    #[cfg(windows)]
    return win::request()
        .map_err(|_| "需要支持通知访问的 MSIX 版本，并在 Windows 设置中允许访问通知".into());
    #[cfg(not(windows))]
    Err("当前系统仅支持应用内通知".into())
}

#[tauri::command]
pub async fn notifications() -> Result<Option<Vec<Notice>>, String> {
    #[cfg(windows)]
    return win::inbox()
        .await
        .map_err(|_| "系统通知不可用，请检查 MSIX 安装与通知权限".into());
    #[cfg(not(windows))]
    Err("当前系统仅支持应用内通知".into())
}

#[cfg(target_os = "macos")]
fn mac_player(action: &str, source: Option<&str>) -> Result<Option<Track>, String> {
    let command = match action {
        "play" => "play",
        "pause" => "pause",
        "toggle" => "playpause",
        "next" => "next track",
        "previous" => "previous track",
        _ => "",
    };
    let mut selected = None;
    for (name, scale) in [("Spotify", 1000.), ("Music", 1.)] {
        if source.is_some_and(|s| s != name) {
            continue;
        }
        let script = format!(
            r#"if application "{name}" is running then
          tell application "{name}"
            if player state is not stopped then
              return (player state as string) & tab & name of current track & tab & artist of current track & tab & (player position as string) & tab & (duration of current track as string)
            end if
          end tell
        end if"#
        );
        let output = std::process::Command::new("osascript")
            .args(["-e", &script])
            .output()
            .map_err(|e| e.to_string())?;
        if !output.status.success() {
            continue;
        }
        let raw = String::from_utf8_lossy(&output.stdout);
        let f: Vec<_> = raw.trim_end().split('\t').collect();
        if f.len() != 5 {
            continue;
        }
        let playing = f[0] == "playing";
        selected = Some(Track {
            title: f[1].into(),
            artist: f[2].into(),
            source: name.into(),
            playing,
            position: f[3].parse().unwrap_or_default(),
            duration: f[4].parse::<f64>().unwrap_or_default() / scale,
            cover: None,
        });
        if playing {
            break;
        }
    }
    if let Some(ref track) = selected {
        if !command.is_empty() {
            let result = std::process::Command::new("osascript")
                .args([
                    "-e",
                    &format!("tell application \"{}\" to {command}", track.source),
                ])
                .output()
                .map_err(|e| e.to_string())?;
            if !result.status.success() {
                return Err("请检查播放器自动化权限".into());
            }
        }
    }
    Ok(selected)
}
