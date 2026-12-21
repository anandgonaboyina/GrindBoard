use std::borrow::Cow;
use std::io::Cursor;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::image::Image;
use tauri::menu::{CheckMenuItem, CheckMenuItemBuilder, MenuBuilder, MenuItem, MenuItemBuilder};
use tauri::tray::TrayIconBuilder;
use tauri::window::Color;
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, RunEvent, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};

const WEBVIEW_BROWSER_ARGS: &str = "--autoplay-policy=no-user-gesture-required --disable-background-timer-throttling --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling";
const NO_CONTEXTMENU_SCRIPT: &str =
    "window.addEventListener('contextmenu', function(e) { e.preventDefault(); }, true);";
const OVERLAY_INIT_SCRIPT: &str =
    "window.addEventListener('contextmenu', function(e) { e.preventDefault(); }, true);try{var s=document.createElement('style');s.textContent='html,body{background:transparent!important;background-color:transparent!important;margin:0!important;overflow:hidden!important;}';(document.head||document.documentElement).appendChild(s);}catch(e){}";

const OVERLAY_WINDOW_LABEL: &str = "overlay";
const IDLE_OVERLAY_WINDOW_LABEL: &str = "idle-overlay";
const ADMIN_WINDOW_LABEL: &str = "admin";

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OverlayInteractiveRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OverlayWidgetsConfig {
    #[serde(default)]
    pub top_pill: bool,
    #[serde(default)]
    pub companion: bool,
    #[serde(default)]
    pub quick_toggles: bool,
}

impl OverlayWidgetsConfig {
    fn any_enabled(&self) -> bool {
        self.top_pill || self.companion
    }
}

struct OverlayManagerState {
    config: Mutex<OverlayWidgetsConfig>,
    last_active: Mutex<OverlayWidgetsConfig>,
    tray_item: Mutex<Option<CheckMenuItem<tauri::Wry>>>,
    companion_tray_item: Mutex<Option<MenuItem<tauri::Wry>>>,
}

static TRAY_CREATED: AtomicBool = AtomicBool::new(false);

fn local_app_data_base_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::System::Com::CoTaskMemFree;
        use windows::Win32::UI::Shell::{FOLDERID_LocalAppData, SHGetKnownFolderPath, KF_FLAG_CREATE};
        unsafe {
            if let Ok(pwstr) = SHGetKnownFolderPath(&FOLDERID_LocalAppData, KF_FLAG_CREATE, None) {
                if !pwstr.is_null() {
                    let mut len = 0usize;
                    while *pwstr.0.add(len) != 0 {
                        len += 1;
                    }
                    let slice = std::slice::from_raw_parts(pwstr.0, len);
                    let path_str = String::from_utf16_lossy(slice);
                    CoTaskMemFree(Some(pwstr.0 as *const std::ffi::c_void));
                    let pb = PathBuf::from(path_str);
                    if pb.is_absolute() {
                        return Some(pb);
                    }
                }
            }
        }
    }
    if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA") {
        let pb = PathBuf::from(local_app_data);
        if pb.is_absolute() {
            return Some(pb);
        }
    }
    if let Some(profile) = std::env::var_os("USERPROFILE") {
        let pb = PathBuf::from(profile).join("AppData").join("Local");
        if pb.is_absolute() {
            return Some(pb);
        }
    }
    None
}

fn atomic_write_bytes(path: &std::path::Path, data: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    if path.is_file() {
        if let Ok(meta) = std::fs::metadata(path) {
            if meta.len() > 0 {
                let bak_name = format!(
                    "{}.bak",
                    path.file_name().and_then(|n| n.to_str()).unwrap_or("config")
                );
                let bak_path = path.with_file_name(bak_name);
                let _ = std::fs::copy(path, &bak_path);
            }
        }
    }
    let tmp_name = format!(
        "{}.tmp",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("config")
    );
    let tmp_path = path.with_file_name(tmp_name);
    {
        let mut f = std::fs::File::create(&tmp_path)?;
        f.write_all(data)?;
        f.sync_all()?;
    }
    std::fs::rename(&tmp_path, path)
}

fn read_string_with_backup(path: &std::path::Path) -> Option<String> {
    if let Ok(s) = std::fs::read_to_string(path) {
        if !s.trim().is_empty() {
            return Some(s);
        }
    }
    let bak_name = format!(
        "{}.bak",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("config")
    );
    let bak_path = path.with_file_name(bak_name);
    if let Ok(s) = std::fs::read_to_string(&bak_path) {
        if !s.trim().is_empty() {
            eprintln!("[Persistence] Recovered {:?} from backup {:?}", path, bak_path);
            let _ = atomic_write_bytes(path, s.as_bytes());
            return Some(s);
        }
    }
    None
}

#[cfg(target_os = "windows")]
fn deduplicate_windows_autostart(exe_path: Option<&std::path::Path>, keep_enabled: bool) {
    use windows::core::{w, HSTRING, PCWSTR, PWSTR};
    use windows::Win32::System::Registry::{
        RegCloseKey, RegDeleteValueW, RegEnumValueW, RegOpenKeyExW, RegSetValueExW,
        HKEY, HKEY_CURRENT_USER, KEY_READ, KEY_WRITE, REG_SZ,
    };

    const CANONICAL_NAME: &str = "GrindBoard Wallpaper";
    let mut removed_count = 0usize;

    unsafe {
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(
            HKEY_CURRENT_USER,
            w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run"),
            Some(0),
            KEY_READ | KEY_WRITE,
            &mut hkey,
        )
        .is_ok()
        {
            let mut matching: Vec<(String, String)> = Vec::new();
            let mut idx = 0u32;
            loop {
                let mut name_buf = [0u16; 260];
                let mut name_len = name_buf.len() as u32;
                let mut data_buf = [0u8; 2048];
                let mut data_len = data_buf.len() as u32;
                let mut val_type = 0u32;
                let err = RegEnumValueW(
                    hkey,
                    idx,
                    Some(PWSTR(name_buf.as_mut_ptr())),
                    &mut name_len,
                    None,
                    Some(&mut val_type),
                    Some(data_buf.as_mut_ptr()),
                    Some(&mut data_len),
                );
                if err.0 != 0 {
                    break;
                }
                let name = String::from_utf16_lossy(&name_buf[..name_len as usize]);
                let data = if (val_type == 1 || val_type == 2) && data_len >= 2 {
                    let u16_slice = std::slice::from_raw_parts(
                        data_buf.as_ptr() as *const u16,
                        (data_len as usize) / 2,
                    );
                    String::from_utf16_lossy(u16_slice)
                        .trim_end_matches('\0')
                        .to_string()
                } else {
                    String::new()
                };
                if name.to_ascii_lowercase().contains("grindboard")
                    || data.to_ascii_lowercase().contains("grindboard")
                {
                    matching.push((name, data));
                }
                idx += 1;
            }

            let canonical_cmd = exe_path.map(|p| format!("\"{}\"", p.to_string_lossy()));
            let mut canonical_already_valid = false;

            for (name, data) in matching {
                let is_canonical_match = keep_enabled
                    && name == CANONICAL_NAME
                    && canonical_cmd
                        .as_ref()
                        .map(|cmd| data.eq_ignore_ascii_case(cmd))
                        .unwrap_or(true);
                if is_canonical_match && !canonical_already_valid {
                    canonical_already_valid = true;
                    continue;
                }
                let name_h = HSTRING::from(name.as_str());
                if RegDeleteValueW(hkey, PCWSTR(name_h.as_ptr())).is_ok() {
                    removed_count += 1;
                    eprintln!("[Autostart] Removed duplicate/stale Run entry: {}", name);
                }
            }

            if keep_enabled && !canonical_already_valid {
                if let Some(cmd) = canonical_cmd {
                    let name_h = HSTRING::from(CANONICAL_NAME);
                    let mut wide: Vec<u16> = cmd.encode_utf16().collect();
                    wide.push(0);
                    let byte_slice = std::slice::from_raw_parts(
                        wide.as_ptr() as *const u8,
                        wide.len() * std::mem::size_of::<u16>(),
                    );
                    let _ = RegSetValueExW(
                        hkey,
                        PCWSTR(name_h.as_ptr()),
                        Some(0),
                        REG_SZ,
                        Some(byte_slice),
                    );
                }
            }

            let _ = RegCloseKey(hkey);
        }
    }

    if let Some(appdata) = std::env::var_os("APPDATA") {
        let startup_dir = PathBuf::from(appdata)
            .join("Microsoft")
            .join("Windows")
            .join("Start Menu")
            .join("Programs")
            .join("Startup");
        if let Ok(entries) = std::fs::read_dir(&startup_dir) {
            for entry in entries.flatten() {
                let fname = entry.file_name().to_string_lossy().to_ascii_lowercase();
                if fname.contains("grindboard") {
                    if std::fs::remove_file(entry.path()).is_ok() {
                        removed_count += 1;
                        eprintln!("[Autostart] Removed duplicate Startup folder shortcut: {:?}", entry.path());
                    }
                }
            }
        }
    }

    if removed_count > 0 {
        eprintln!("[Autostart] Deduplication cleaned {} stale startup item(s).", removed_count);
    }
}

#[cfg(not(target_os = "windows"))]
fn deduplicate_windows_autostart(_exe_path: Option<&std::path::Path>, _keep_enabled: bool) {}

mod native_alarm_audio {
    use super::*;
    use rodio::{Decoder, OutputStream, Sink, Source};

    pub struct NativeAlarmState {
        generation: Arc<AtomicU64>,
        active_sink: Arc<Mutex<Option<Arc<Sink>>>>,
    }

    impl Default for NativeAlarmState {
        fn default() -> Self {
            Self {
                generation: Arc::new(AtomicU64::new(0)),
                active_sink: Arc::new(Mutex::new(None)),
            }
        }
    }

    #[cfg(test)]
    pub fn resolve_audio_bytes_for_test(sound_url: &str) -> Result<Vec<u8>, String> {
        let clean = sound_url
            .trim()
            .replace("%20", " ")
            .split('?')
            .next()
            .unwrap_or("")
            .to_string();
        let file_name = clean.rsplit('/').next().unwrap_or(&clean);
        let mapped = if file_name.eq_ignore_ascii_case("alarm.mp3") || file_name.is_empty() {
            "narutoBGM.mp3"
        } else {
            file_name
        };
        let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("public")
            .join("ringtones")
            .join(mapped);
        std::fs::read(&path).map_err(|e| format!("Failed reading {}: {e}", path.display()))
    }

    fn resolve_audio_bytes(app: &AppHandle, sound_url: &str) -> Result<Cow<'static, [u8]>, String> {
        let clean = sound_url
            .trim()
            .replace("%20", " ")
            .split('?')
            .next()
            .unwrap_or("")
            .to_string();

        if clean.starts_with("blob:") || clean.starts_with("custom-audio-") {
            return Err("Custom blob audio is handled by WebView2".to_string());
        }

        let direct = PathBuf::from(&clean);
        if direct.is_file() {
            let bytes = std::fs::read(&direct)
                .map_err(|e| format!("Failed reading local audio file: {e}"))?;
            return Ok(Cow::Owned(bytes));
        }

        if let Some(raw_name) = clean.rsplit('/').next().filter(|s| !s.is_empty()) {
            let file_name = if raw_name.eq_ignore_ascii_case("alarm.mp3") {
                "narutoBGM.mp3"
            } else {
                raw_name
            };
            let mut candidates = Vec::new();
            if let Ok(res_dir) = app.path().resource_dir() {
                candidates.push(res_dir.join("ringtones").join(file_name));
                candidates.push(res_dir.join("public").join("ringtones").join(file_name));
                candidates.push(res_dir.join("_up_").join("public").join("ringtones").join(file_name));
            }
            if let Ok(exe_path) = std::env::current_exe() {
                if let Some(exe_dir) = exe_path.parent() {
                    candidates.push(exe_dir.join("resources").join("ringtones").join(file_name));
                    candidates.push(exe_dir.join("ringtones").join(file_name));
                }
            }
            candidates.push(
                PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                    .join("..")
                    .join("public")
                    .join("ringtones")
                    .join(file_name),
            );
            for candidate in candidates {
                if candidate.is_file() {
                    let bytes = std::fs::read(&candidate)
                        .map_err(|e| format!("Failed reading ringtone asset: {e}"))?;
                    return Ok(Cow::Owned(bytes));
                }
            }
        }

        Err(format!("Unsupported or uncached sound asset: {sound_url}"))
    }

    pub fn stop_alarm(app: &AppHandle) {
        if let Some(state) = app.try_state::<NativeAlarmState>() {
            state.generation.fetch_add(1, Ordering::SeqCst);
            if let Ok(mut guard) = state.active_sink.lock() {
                if let Some(sink) = guard.take() {
                    sink.stop();
                }
            }
        }
    }

    #[cfg(target_os = "windows")]
    fn play_via_winrt_media_player(
        cache_dir: PathBuf,
        sound_url: &str,
        bytes: &[u8],
        clamped_vol: f32,
        loop_audio: bool,
        duration_ms: Option<u64>,
        gen_ref: &Arc<AtomicU64>,
        my_gen: u64,
        tx: &std::sync::mpsc::SyncSender<Result<(), String>>,
    ) -> bool {
        use windows::core::HSTRING;
        use windows::Foundation::Uri;
        use windows::Media::Core::MediaSource;
        use windows::Media::Playback::{MediaPlaybackState, MediaPlayer};
        use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};

        let _ = std::fs::create_dir_all(&cache_dir);
        let is_mp4 = bytes.len() >= 8 && &bytes[4..8] == b"ftyp";
        let decoded_url = sound_url.trim().replace("%20", " ");
        let base_name = decoded_url
            .rsplit('/')
            .next()
            .unwrap_or("alarm")
            .split('?')
            .next()
            .unwrap_or("alarm");
        let sanitized: String = base_name
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-' { c } else { '_' })
            .collect();
        let file_name = if is_mp4 {
            format!("{sanitized}.mp4")
        } else {
            sanitized
        };
        let cached_path = cache_dir.join(file_name);
        if !cached_path.is_file() || cached_path.metadata().map(|m| m.len() != bytes.len() as u64).unwrap_or(true) {
            if std::fs::write(&cached_path, bytes).is_err() {
                return false;
            }
        }

        let abs_str = cached_path.to_string_lossy().replace('\\', "/");
        let file_uri = if abs_str.starts_with('/') {
            format!("file://{abs_str}")
        } else {
            format!("file:///{abs_str}")
        };

        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }

        let res: Result<(), String> = (|| {
            let uri = Uri::CreateUri(&HSTRING::from(file_uri))
                .map_err(|e| format!("Uri::CreateUri failed: {e}"))?;
            let source = MediaSource::CreateFromUri(&uri)
                .map_err(|e| format!("MediaSource::CreateFromUri failed: {e}"))?;
            let player = MediaPlayer::new()
                .map_err(|e| format!("MediaPlayer::new failed: {e}"))?;
            player
                .SetVolume(clamped_vol as f64)
                .map_err(|e| format!("SetVolume failed: {e}"))?;
            player
                .SetIsLoopingEnabled(loop_audio)
                .map_err(|e| format!("SetIsLoopingEnabled failed: {e}"))?;
            player
                .SetSource(&source)
                .map_err(|e| format!("SetSource failed: {e}"))?;
            player
                .Play()
                .map_err(|e| format!("Play failed: {e}"))?;

            if gen_ref.load(Ordering::SeqCst) != my_gen {
                let _ = player.Pause();
                return Ok(());
            }

            let _ = tx.send(Ok(()));
            let started_at = Instant::now();
            // Wait briefly for initial buffering before checking playback Ended state
            let mut saw_playing = false;
            loop {
                if gen_ref.load(Ordering::SeqCst) != my_gen {
                    break;
                }
                if let Some(max_ms) = duration_ms {
                    if started_at.elapsed() >= Duration::from_millis(max_ms) {
                        break;
                    }
                }
                if let Ok(sess) = player.PlaybackSession() {
                    if let Ok(state) = sess.PlaybackState() {
                        if state == MediaPlaybackState::Playing {
                            saw_playing = true;
                        } else if !loop_audio
                            && saw_playing
                            && (state == MediaPlaybackState::Paused || state == MediaPlaybackState::None)
                            && started_at.elapsed() > Duration::from_millis(400)
                        {
                            break;
                        }
                    }
                }
                std::thread::sleep(Duration::from_millis(60));
            }
            let _ = player.Pause();
            let _ = player.Close();
            Ok(())
        })();

        unsafe {
            CoUninitialize();
        }

        if let Err(err) = res {
            eprintln!("WinRT MediaPlayer fallback failed: {err}");
            return false;
        }
        true
    }

    pub fn play_alarm(
        app: &AppHandle,
        sound_url: String,
        volume: f32,
        loop_audio: bool,
        duration_ms: Option<u64>,
    ) -> Result<bool, String> {
        let bytes = resolve_audio_bytes(app, &sound_url)?;
        let scaled = if volume.is_nan() {
            1.0
        } else if volume > 1.0 {
            volume / 100.0
        } else {
            volume
        };
        let clamped_vol = scaled.clamp(0.05, 1.0);

        let state = app.state::<NativeAlarmState>();
        let my_gen = state.generation.fetch_add(1, Ordering::SeqCst) + 1;
        if let Ok(mut guard) = state.active_sink.lock() {
            if let Some(prev) = guard.take() {
                prev.stop();
            }
        }

        let gen_ref = Arc::clone(&state.generation);
        let sink_store = Arc::clone(&state.active_sink);
        let cache_dir = resolve_webview_data_dir_handle(app).join("ringtones_cache");
        let sound_url_clone = sound_url.clone();
        let (tx, rx) = std::sync::mpsc::sync_channel::<Result<(), String>>(1);

        std::thread::spawn(move || {
            let bytes_slice: Vec<u8> = bytes.into_owned();
            let decoded = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                Decoder::new(Cursor::new(bytes_slice.clone()))
            }));

            let decoder = match decoded {
                Ok(Ok(d)) => d,
                Ok(Err(err)) => {
                    #[cfg(target_os = "windows")]
                    {
                        if play_via_winrt_media_player(
                            cache_dir,
                            &sound_url_clone,
                            &bytes_slice,
                            clamped_vol,
                            loop_audio,
                            duration_ms,
                            &gen_ref,
                            my_gen,
                            &tx,
                        ) {
                            return;
                        }
                    }
                    let _ = tx.send(Err(format!("Failed to decode audio: {err}")));
                    return;
                }
                Err(_) => {
                    #[cfg(target_os = "windows")]
                    {
                        if play_via_winrt_media_player(
                            cache_dir,
                            &sound_url_clone,
                            &bytes_slice,
                            clamped_vol,
                            loop_audio,
                            duration_ms,
                            &gen_ref,
                            my_gen,
                            &tx,
                        ) {
                            return;
                        }
                    }
                    let _ = tx.send(Err("Audio decoder panicked on unsupported container".to_string()));
                    return;
                }
            };

            let Ok((_stream, stream_handle)) = OutputStream::try_default() else {
                let _ = tx.send(Err("Failed to open default Windows audio output stream".to_string()));
                return;
            };

            let Ok(sink) = Sink::try_new(&stream_handle) else {
                let _ = tx.send(Err("Failed to create rodio audio sink".to_string()));
                return;
            };

            sink.set_volume(clamped_vol);
            if loop_audio {
                sink.append(decoder.repeat_infinite());
            } else {
                sink.append(decoder);
            }

            let sink_arc = Arc::new(sink);
            if gen_ref.load(Ordering::SeqCst) != my_gen {
                sink_arc.stop();
                let _ = tx.send(Ok(()));
                return;
            }

            if let Ok(mut guard) = sink_store.lock() {
                *guard = Some(Arc::clone(&sink_arc));
            }
            let _ = tx.send(Ok(()));

            let started_at = Instant::now();
            loop {
                if gen_ref.load(Ordering::SeqCst) != my_gen {
                    break;
                }
                if sink_arc.empty() {
                    break;
                }
                if let Some(max_ms) = duration_ms {
                    if started_at.elapsed() >= Duration::from_millis(max_ms) {
                        break;
                    }
                }
                std::thread::sleep(Duration::from_millis(50));
            }

            sink_arc.stop();
            if gen_ref.load(Ordering::SeqCst) == my_gen {
                if let Ok(mut guard) = sink_store.lock() {
                    *guard = None;
                }
            }
        });

        rx.recv_timeout(Duration::from_secs(2))
            .map_err(|_| "Timed out initializing native audio playback".to_string())?
            .map(|_| true)
    }
}

struct WallpaperModeState {
    attached: AtomicBool,
    running: AtomicBool,
    transitioning: AtomicBool,
    interactive: AtomicBool,
    wallpaper_tray_item: Mutex<Option<MenuItem<tauri::Wry>>>,
}

fn resolve_webview_data_dir_handle(app: &AppHandle) -> PathBuf {
    if let Some(base) = local_app_data_base_dir() {
        let path = base.join("GrindBoardWallpaper");
        let _ = std::fs::create_dir_all(&path);
        return path;
    }

    if let Ok(app_dir) = app.path().app_local_data_dir() {
        if app_dir.is_absolute() {
            let _ = std::fs::create_dir_all(&app_dir);
            return app_dir;
        }
    }

    let temp_fallback = std::env::temp_dir().join("GrindBoardWallpaper");
    let _ = std::fs::create_dir_all(&temp_fallback);
    temp_fallback
}

fn resolve_webview_data_dir(app: &tauri::App) -> PathBuf {
    resolve_webview_data_dir_handle(app.handle())
}

fn resolve_target_url_handle(app: &AppHandle) -> tauri::Url {
    if cfg!(debug_assertions) {
        if let Some(dev_url) = app.config().build.dev_url.as_ref() {
            return dev_url.clone();
        }
        return "http://localhost:3000"
            .parse()
            .expect("valid default devUrl");
    }

    match app.config().build.frontend_dist.as_ref() {
        Some(tauri::utils::config::FrontendDist::Url(url)) => url.clone(),
        _ => "https://wallpaper-dashboard-cloud.vercel.app"
            .parse()
            .expect("valid default hosted frontendDist URL"),
    }
}

fn resolve_target_url(app: &tauri::App) -> tauri::Url {
    resolve_target_url_handle(app.handle())
}

fn resolve_overlay_url(app: &AppHandle) -> tauri::Url {
    let base = resolve_target_url_handle(app);
    base.join("overlay").unwrap_or_else(|_| {
        format!("{}/overlay", base.as_str().trim_end_matches('/'))
            .parse()
            .expect("valid overlay URL")
    })
}

fn resolve_idle_overlay_url(app: &AppHandle) -> tauri::Url {
    let base = resolve_target_url_handle(app);
    base.join("idle-overlay").unwrap_or_else(|_| {
        format!("{}/idle-overlay", base.as_str().trim_end_matches('/'))
            .parse()
            .expect("valid idle overlay URL")
    })
}

fn resolve_admin_url(app: &AppHandle) -> tauri::Url {
    let base = resolve_target_url_handle(app);
    base.join("admin").unwrap_or_else(|_| {
        format!("{}/admin", base.as_str().trim_end_matches('/'))
            .parse()
            .expect("valid admin URL")
    })
}

/// Full monitor bounds (includes the area behind the taskbar so wallpaper spans edge-to-edge).
fn get_primary_monitor_rect(app: &AppHandle) -> (i32, i32, i32, i32) {
    if let Ok(Some(monitor)) = app.primary_monitor() {
        let pos = monitor.position();
        let size = monitor.size();
        return (pos.x, pos.y, size.width as i32, size.height as i32);
    }
    (0, 0, 1920, 1080)
}

/// Work area bounds used only when detached into floating normal window mode.
fn get_primary_work_area(app: &AppHandle) -> (i32, i32, i32, i32) {
    if let Ok(Some(monitor)) = app.primary_monitor() {
        let area = monitor.work_area();
        return (
            area.position.x,
            area.position.y,
            area.size.width as i32,
            area.size.height as i32,
        );
    }
    (0, 0, 1920, 1040)
}

#[cfg(target_os = "windows")]
mod win_wallpaper {
    use super::*;
    use serde_json::{json, Value};
    use std::sync::atomic::{AtomicI32, AtomicI64, AtomicU8};
    use std::sync::OnceLock;
    use std::time::{SystemTime, UNIX_EPOCH};
    use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Controller2, ICoreWebView2Settings3, COREWEBVIEW2_COLOR,
    };
    use windows::core::{w, Interface, BOOL, HSTRING, PCWSTR};
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
    use windows::Win32::Graphics::Dwm::{
        DwmGetWindowAttribute, DwmSetWindowAttribute, DWMNCRP_DISABLED, DWMWA_BORDER_COLOR,
        DWMWA_CLOAKED, DWMWA_NCRENDERING_POLICY, DWMWA_WINDOW_CORNER_PREFERENCE,
        DWMWCP_DONOTROUND, DWMWINDOWATTRIBUTE,
    };
    use windows::Win32::Graphics::Gdi::{
        CombineRgn, CreateRectRgn, CreateRoundRectRgn, DeleteObject, InvalidateRect, ScreenToClient,
        SetWindowRgn, RGN_OR,
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, GetDoubleClickTime, GetFocus, GetKeyState, GetKeyboardLayout, SetFocus,
        ToUnicodeEx, VK_BACK, VK_CAPITAL, VK_CONTROL, VK_DELETE, VK_DOWN, VK_END, VK_ESCAPE,
        VK_F1, VK_F12, VK_HOME, VK_INSERT, VK_LCONTROL, VK_LEFT, VK_LMENU, VK_LSHIFT, VK_LWIN,
        VK_MENU, VK_NEXT, VK_PRIOR, VK_RCONTROL, VK_RETURN, VK_RIGHT, VK_RMENU, VK_RSHIFT,
        VK_RWIN, VK_SHIFT, VK_SNAPSHOT, VK_SPACE, VK_TAB, VK_UP,
    };
    use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
    use windows::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, DispatchMessageW, EnumChildWindows, EnumWindows, FindWindowExW,
        FindWindowW, GetClassNameW, GetCursorPos, GetForegroundWindow, GetMessageW, GetParent,
        GetWindow, GetWindowLongPtrW, GetWindowRect, GetWindowThreadProcessId, IsChild, IsIconic,
        IsWindow, IsWindowVisible, IsZoomed, PostMessageW, SendMessageTimeoutW,
        SetForegroundWindow, SetParent, SetWindowLongPtrW, SetWindowPos, SetWindowsHookExW,
        ShowWindow, TranslateMessage, UnhookWindowsHookEx, WindowFromPoint, GWL_EXSTYLE, GWL_STYLE,
        GW_HWNDPREV, GW_OWNER, HWND_NOTOPMOST, HWND_TOP, HWND_TOPMOST, KBDLLHOOKSTRUCT, LLKHF_ALTDOWN,
        LLKHF_EXTENDED, LLKHF_UP, MSG, MSLLHOOKSTRUCT, SMTO_NORMAL, STYLESTRUCT, SWP_FRAMECHANGED,
        SWP_HIDEWINDOW, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW,
        SW_HIDE, SW_SHOW, SW_SHOWNA, WH_KEYBOARD_LL, WH_MOUSE_LL, WM_LBUTTONDOWN, WM_LBUTTONUP,
        WM_MBUTTONDOWN, WM_MBUTTONUP, WM_MOUSEHWHEEL, WM_MOUSEMOVE, WM_MOUSEWHEEL, WM_NCACTIVATE,
        WM_NCCALCSIZE, WM_NCDESTROY, WM_NCPAINT, WM_RBUTTONDOWN, WM_RBUTTONUP, WM_SETFOCUS,
        WM_STYLECHANGING, WS_BORDER, WS_CAPTION, WS_CHILD, WS_CLIPCHILDREN, WS_CLIPSIBLINGS,
        WS_DLGFRAME, WS_EX_APPWINDOW, WS_EX_CLIENTEDGE, WS_EX_DLGMODALFRAME, WS_EX_NOACTIVATE,
        WS_EX_STATICEDGE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_EX_WINDOWEDGE,
        WS_MAXIMIZEBOX, WS_MINIMIZEBOX, WS_OVERLAPPEDWINDOW, WS_POPUP, WS_SYSMENU, WS_THICKFRAME,
        WS_VISIBLE,
    };

    static HOOK_APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();
    static WATCHER_STARTED: AtomicBool = AtomicBool::new(false);
    static MAIN_HWND_RAW: AtomicIsize = AtomicIsize::new(0);
    static RENDER_HWND_RAW: AtomicIsize = AtomicIsize::new(0);
    static PROGMAN_HWND_RAW: AtomicIsize = AtomicIsize::new(0);
    static OVERLAY_HWND_RAW: AtomicIsize = AtomicIsize::new(0);
    static IDLE_OVERLAY_HWND_RAW: AtomicIsize = AtomicIsize::new(0);
    pub static OVERLAY_VISIBLE: AtomicBool = AtomicBool::new(false);
    static OVERLAY_CLICK_THROUGH: AtomicBool = AtomicBool::new(true);
    static OVERLAY_LBUTTON_DRAG: AtomicBool = AtomicBool::new(false);
    pub static OVERLAY_DRAG_LOCKED: AtomicBool = AtomicBool::new(false);
    static LAST_OUTSIDE_CLICK_MS: AtomicI64 = AtomicI64::new(0);
    static LAST_OVERLAY_BOUNDS: OnceLock<Mutex<Option<(i32, i32, i32, i32, bool)>>> =
        OnceLock::new();
    static LAST_OVERLAY_REGION_SIG: OnceLock<Mutex<Option<String>>> = OnceLock::new();
    static LAST_OVERLAY_REGION_DATA: OnceLock<Mutex<Option<(i32, i32, i32, i32, Vec<OverlayInteractiveRect>)>>> =
        OnceLock::new();
    pub static DASHBOARD_READY: AtomicBool = AtomicBool::new(false);
    pub static DASHBOARD_READY_EXPLICIT: AtomicBool = AtomicBool::new(false);
    pub static OVERLAY_HAS_OPEN_MODALS: AtomicBool = AtomicBool::new(false);
    pub static OVERLAY_PINNED_TOPMOST: AtomicBool = AtomicBool::new(false);
    pub static SLEEP_POWER_SAVE_ACTIVE: AtomicBool = AtomicBool::new(false);
    pub static OVERLAY_HAS_VALID_RECTS: AtomicBool = AtomicBool::new(false);
    pub static PLAIN_DESKTOP_ACTIVE: AtomicBool = AtomicBool::new(false);
    pub static FILE_DIALOG_ACTIVE: AtomicBool = AtomicBool::new(false);
    pub static WALLPAPER_ATTACHED_FLAG: AtomicBool = AtomicBool::new(false);
    pub static WALLPAPER_INTERACTIVE_FLAG: AtomicBool = AtomicBool::new(true);
    pub static WALLPAPER_OCCLUDED_FLAG: AtomicBool = AtomicBool::new(false);
    static OVERLAY_INTERACTIVE_RECTS: OnceLock<Mutex<Vec<OverlayInteractiveRect>>> =
        OnceLock::new();
    static DESKTOP_COMPANION_RECT: OnceLock<Mutex<Option<OverlayInteractiveRect>>> =
        OnceLock::new();

    // Track real pointer/drag/focus state explicitly because LL hooks consume clicks
    static LBUTTON_DOWN: AtomicBool = AtomicBool::new(false);
    static MBUTTON_DOWN: AtomicBool = AtomicBool::new(false);
    static RBUTTON_ON_COMPANION: AtomicBool = AtomicBool::new(false);
    static PRESSED_ON_DESKTOP: AtomicBool = AtomicBool::new(false);
    static DESKTOP_FOCUSED: AtomicBool = AtomicBool::new(false);
    static WAS_OVER_DESKTOP: AtomicBool = AtomicBool::new(false);

    // Coalesce high-frequency mouse moves onto Tauri's main thread
    static PENDING_MOVE_PACKED: AtomicI64 = AtomicI64::new(0);
    static MOVE_SCHEDULED: AtomicBool = AtomicBool::new(false);

    // Multi-click detection
    static LAST_CLICK_MS: AtomicI64 = AtomicI64::new(0);
    static LAST_CLICK_X: AtomicI32 = AtomicI32::new(0);
    static LAST_CLICK_Y: AtomicI32 = AtomicI32::new(0);
    static LAST_CLICK_BTN: AtomicU8 = AtomicU8::new(0);
    static LAST_CLICK_COUNT: AtomicI32 = AtomicI32::new(1);

    fn now_ms() -> i64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0)
    }

    fn get_window_class(hwnd: HWND) -> String {
        let mut buf = [0u16; 128];
        let len = unsafe { GetClassNameW(hwnd, &mut buf) };
        if len > 0 {
            String::from_utf16_lossy(&buf[..len as usize])
        } else {
            String::new()
        }
    }

    unsafe extern "system" fn find_render_child_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let cls = get_window_class(hwnd);
        if cls == "Chrome_RenderWidgetHostHWND" {
            let out = lparam.0 as *mut HWND;
            if !out.is_null() {
                *out = hwnd;
            }
            return BOOL(0);
        }
        BOOL(1)
    }

    fn resolve_render_hwnd(main_hwnd: HWND) -> HWND {
        let cached = HWND(RENDER_HWND_RAW.load(Ordering::Relaxed) as *mut std::ffi::c_void);
        unsafe {
            if !cached.is_invalid() && IsWindow(Some(cached)).as_bool() {
                return cached;
            }

            let mut found = HWND::default();
            let _ = EnumChildWindows(
                Some(main_hwnd),
                Some(find_render_child_proc),
                LPARAM(&mut found as *mut HWND as isize),
            );
            if !found.is_invalid() {
                RENDER_HWND_RAW.store(found.0 as isize, Ordering::SeqCst);
                return found;
            }
        }
        main_hwnd
    }

    fn overlay_rects_store() -> &'static Mutex<Vec<OverlayInteractiveRect>> {
        OVERLAY_INTERACTIVE_RECTS.get_or_init(|| Mutex::new(Vec::new()))
    }

    fn last_overlay_bounds_store() -> &'static Mutex<Option<(i32, i32, i32, i32, bool)>> {
        LAST_OVERLAY_BOUNDS.get_or_init(|| Mutex::new(None))
    }

    fn last_overlay_region_sig_store() -> &'static Mutex<Option<String>> {
        LAST_OVERLAY_REGION_SIG.get_or_init(|| Mutex::new(None))
    }

    fn last_overlay_region_data_store() -> &'static Mutex<Option<(i32, i32, i32, i32, Vec<OverlayInteractiveRect>)>> {
        LAST_OVERLAY_REGION_DATA.get_or_init(|| Mutex::new(None))
    }

    fn point_in_overlay_rects(pt: POINT) -> bool {
        let Ok(guard) = overlay_rects_store().lock() else {
            return false;
        };
        guard.iter().any(|r| {
            r.width > 0
                && r.height > 0
                && pt.x >= r.x
                && pt.x < r.x + r.width
                && pt.y >= r.y
                && pt.y < r.y + r.height
        })
    }

    pub fn try_check_overlay_cursor_inside(is_left_down: bool) -> Option<bool> {
        let ov_raw = OVERLAY_HWND_RAW.load(Ordering::Relaxed);
        if ov_raw == 0 {
            return None;
        }
        let mut pt = POINT::default();
        if unsafe { GetCursorPos(&mut pt) }.is_err() {
            return None;
        }
        let Ok(guard) = overlay_rects_store().try_lock() else {
            return None;
        };
        let inside = guard.iter().any(|r| {
            r.width > 0
                && r.height > 0
                && pt.x >= r.x
                && pt.x < r.x + r.width
                && pt.y >= r.y
                && pt.y < r.y + r.height
        });
        drop(guard);
        if is_left_down {
            OVERLAY_LBUTTON_DRAG.store(inside, Ordering::SeqCst);
        } else if !inside {
            OVERLAY_LBUTTON_DRAG.store(false, Ordering::SeqCst);
        }
        Some(inside)
    }

    pub fn dispatch_overlay_outside_click(app: &AppHandle) {
        let now = now_ms();
        let prev = LAST_OUTSIDE_CLICK_MS.load(Ordering::Relaxed);
        if now - prev < 60 {
            return;
        }
        LAST_OUTSIDE_CLICK_MS.store(now, Ordering::Relaxed);
        let app_clone = app.clone();
        let _ = app.run_on_main_thread(move || {
            if let Some(ov_win) = app_clone.get_webview_window(OVERLAY_WINDOW_LABEL) {
                let _ = ov_win.eval(
                    "try{window.dispatchEvent(new CustomEvent('grindboard-overlay-outside-click'));}catch(e){}",
                );
            }
        });
    }

    fn update_overlay_exstyle_direct(ov_hwnd: HWND, want_transparent: bool) {
        unsafe {
            if !IsWindow(Some(ov_hwnd)).as_bool() {
                return;
            }
            let ex = GetWindowLongPtrW(ov_hwnd, GWL_EXSTYLE);
            let next_ex = if want_transparent {
                ex | (WS_EX_TRANSPARENT.0 as isize)
            } else {
                ex & !(WS_EX_TRANSPARENT.0 as isize)
            };
            if next_ex != ex {
                let _ = SetWindowLongPtrW(ov_hwnd, GWL_EXSTYLE, next_ex);
            }
        }
    }

    pub fn sync_overlay_hit_test_immediate(window: &WebviewWindow) {
        let Ok(raw_hwnd) = window.hwnd() else {
            return;
        };
        let ov_hwnd = HWND(raw_hwnd.0 as *mut std::ffi::c_void);
        if !unsafe { IsWindow(Some(ov_hwnd)).as_bool() } {
            return;
        }
        let mut pt = POINT::default();
        if unsafe { GetCursorPos(&mut pt) }.is_err() {
            return;
        }
        let inside = point_in_overlay_rects(pt);
        let want_transparent = !inside;
        OVERLAY_CLICK_THROUGH.store(want_transparent, Ordering::SeqCst);
        update_overlay_exstyle_direct(ov_hwnd, want_transparent);
    }

    pub fn sync_overlay_hit_test_at_cursor() {
        let ov_raw = OVERLAY_HWND_RAW.load(Ordering::Relaxed);
        if ov_raw == 0 {
            return;
        }
        // Only hold click-through disabled while an active left-button drag that began inside overlay is still down
        let left_button_held = unsafe { (GetAsyncKeyState(0x01) as u16 & 0x8000) != 0 };
        if !left_button_held {
            OVERLAY_LBUTTON_DRAG.store(false, Ordering::SeqCst);
            OVERLAY_DRAG_LOCKED.store(false, Ordering::SeqCst);
        } else if OVERLAY_LBUTTON_DRAG.load(Ordering::Relaxed) || OVERLAY_DRAG_LOCKED.load(Ordering::Relaxed) {
            if OVERLAY_CLICK_THROUGH.swap(false, Ordering::AcqRel) {
                let ov_hwnd = HWND(ov_raw as *mut std::ffi::c_void);
                let raw = ov_hwnd.0 as isize;
                if let Some(app) = HOOK_APP_HANDLE.get() {
                    let _ = app.run_on_main_thread(move || {
                        if OVERLAY_HWND_RAW.load(Ordering::Relaxed) != raw {
                            return;
                        }
                        update_overlay_exstyle_direct(HWND(raw as *mut std::ffi::c_void), false);
                    });
                }
            }
            return;
        }
        let ov_hwnd = HWND(ov_raw as *mut std::ffi::c_void);
        if !unsafe { IsWindow(Some(ov_hwnd)).as_bool() } {
            OVERLAY_HWND_RAW.store(0, Ordering::SeqCst);
            OVERLAY_LBUTTON_DRAG.store(false, Ordering::SeqCst);
            return;
        }
        let mut pt = POINT::default();
        if unsafe { GetCursorPos(&mut pt) }.is_err() {
            return;
        }
        let inside = point_in_overlay_rects(pt);
        let want_transparent = !inside;
        let actual_ex = unsafe { GetWindowLongPtrW(ov_hwnd, GWL_EXSTYLE) };
        let actual_transparent = (actual_ex & (WS_EX_TRANSPARENT.0 as isize)) != 0;
        let cached_changed = OVERLAY_CLICK_THROUGH.swap(want_transparent, Ordering::AcqRel) != want_transparent;
        if cached_changed || actual_transparent != want_transparent {
            let raw = ov_hwnd.0 as isize;
            if let Some(app) = HOOK_APP_HANDLE.get() {
                let _ = app.run_on_main_thread(move || {
                    if OVERLAY_HWND_RAW.load(Ordering::Relaxed) != raw {
                        return;
                    }
                    let current_transparent = OVERLAY_CLICK_THROUGH.load(Ordering::Acquire);
                    let hwnd = HWND(raw as *mut std::ffi::c_void);
                    update_overlay_exstyle_direct(hwnd, current_transparent);
                });
            }
        }
    }

    pub fn set_overlay_interactive_rects(rects: Vec<OverlayInteractiveRect>) {
        if let Ok(mut guard) = overlay_rects_store().lock() {
            *guard = rects;
        }
        sync_overlay_hit_test_at_cursor();
    }

    pub fn set_overlay_drag_lock_win32(app: &AppHandle, locked: bool) {
        OVERLAY_DRAG_LOCKED.store(locked, Ordering::SeqCst);
        OVERLAY_LBUTTON_DRAG.store(locked, Ordering::SeqCst);
        if locked {
            OVERLAY_CLICK_THROUGH.store(false, Ordering::SeqCst);
            if let Some(ov_win) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
                if let Ok(raw_hwnd) = ov_win.hwnd() {
                    let hwnd = HWND(raw_hwnd.0 as *mut std::ffi::c_void);
                    update_overlay_exstyle_direct(hwnd, false);
                }
            }
        } else if let Some(ov_win) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
            sync_overlay_hit_test_immediate(&ov_win);
        }
    }

    pub fn clear_overlay_tracking() {
        OVERLAY_HWND_RAW.store(0, Ordering::SeqCst);
        OVERLAY_CLICK_THROUGH.store(true, Ordering::SeqCst);
        OVERLAY_LBUTTON_DRAG.store(false, Ordering::SeqCst);
        OVERLAY_DRAG_LOCKED.store(false, Ordering::SeqCst);
        if let Ok(mut guard) = overlay_rects_store().lock() {
            guard.clear();
        }
        if let Ok(mut bounds_guard) = last_overlay_bounds_store().lock() {
            *bounds_guard = None;
        }
        if let Ok(mut reg_guard) = last_overlay_region_sig_store().lock() {
            *reg_guard = None;
        }
        if let Ok(mut data_guard) = last_overlay_region_data_store().lock() {
            *data_guard = None;
        }
    }

    fn desktop_companion_rect_store() -> &'static Mutex<Option<OverlayInteractiveRect>> {
        DESKTOP_COMPANION_RECT.get_or_init(|| Mutex::new(None))
    }

    pub fn set_desktop_companion_rect_win32(x: i32, y: i32, width: i32, height: i32) {
        if let Ok(mut guard) = desktop_companion_rect_store().lock() {
            if width <= 0 || height <= 0 {
                *guard = None;
            } else {
                let main_raw = MAIN_HWND_RAW.load(Ordering::Relaxed);
                let mut offset_x = 0;
                let mut offset_y = 0;
                if main_raw != 0 {
                    let main_hwnd = HWND(main_raw as *mut std::ffi::c_void);
                    let mut rect = RECT::default();
                    if unsafe { GetWindowRect(main_hwnd, &mut rect) }.is_ok() {
                        offset_x = rect.left;
                        offset_y = rect.top;
                    }
                }
                *guard = Some(OverlayInteractiveRect {
                    x: offset_x + x,
                    y: offset_y + y,
                    width,
                    height,
                });
            }
        }
    }

    fn point_in_desktop_companion_rect(pt: POINT) -> bool {
        let Ok(guard) = desktop_companion_rect_store().try_lock() else {
            return false;
        };
        if let Some(r) = *guard {
            r.width > 0
                && r.height > 0
                && pt.x >= r.x
                && pt.x < r.x + r.width
                && pt.y >= r.y
                && pt.y < r.y + r.height
        } else {
            false
        }
    }

    fn is_desktop_shell_window(hwnd: HWND) -> bool {
        if hwnd.is_invalid() {
            return false;
        }
        let cls = get_window_class(hwnd);
        matches!(
            cls.as_str(),
            "Progman" | "WorkerW" | "SHELLDLL_DefView" | "SysListView32"
        )
    }

    fn is_taskbar_window(hwnd: HWND) -> bool {
        if hwnd.is_invalid() {
            return false;
        }
        let cls = get_window_class(hwnd);
        matches!(
            cls.as_str(),
            "Shell_TrayWnd"
                | "Shell_SecondaryTrayWnd"
                | "NotifyIconOverflowWindow"
                | "TopLevelWindowForOverflowXamlIsland"
        )
    }

    fn is_overlay_or_child(fg: HWND) -> bool {
        if fg.is_invalid() {
            return false;
        }
        let ov_raw = OVERLAY_HWND_RAW.load(Ordering::Relaxed);
        if ov_raw != 0 {
            let ov_hwnd = HWND(ov_raw as *mut std::ffi::c_void);
            if fg == ov_hwnd || unsafe { IsChild(ov_hwnd, fg).as_bool() } {
                return true;
            }
        }
        let idle_raw = IDLE_OVERLAY_HWND_RAW.load(Ordering::Relaxed);
        if idle_raw != 0 {
            let idle_hwnd = HWND(idle_raw as *mut std::ffi::c_void);
            if fg == idle_hwnd || unsafe { IsChild(idle_hwnd, fg).as_bool() } {
                return true;
            }
        }
        false
    }

    fn is_file_dialog_or_owned(fg: HWND) -> bool {
        if FILE_DIALOG_ACTIVE.load(Ordering::Relaxed) {
            return true;
        }
        if fg.is_invalid() {
            return false;
        }
        unsafe {
            let mut fg_pid: u32 = 0;
            GetWindowThreadProcessId(fg, Some(&mut fg_pid));
            if fg_pid == std::process::id() {
                let mut cls_buf = [0u16; 64];
                let len = GetClassNameW(fg, &mut cls_buf);
                if len > 0 && String::from_utf16_lossy(&cls_buf[..len as usize]) == "#32770" {
                    return true;
                }
            }
            if let Ok(owner) = GetWindow(fg, GW_OWNER) {
                if !owner.is_invalid() {
                    let owner_raw = owner.0 as isize;
                    let main_raw = MAIN_HWND_RAW.load(Ordering::Relaxed);
                    let ov_raw = OVERLAY_HWND_RAW.load(Ordering::Relaxed);
                    let idle_raw = IDLE_OVERLAY_HWND_RAW.load(Ordering::Relaxed);
                    if (main_raw != 0 && owner_raw == main_raw)
                        || (ov_raw != 0 && owner_raw == ov_raw)
                        || (idle_raw != 0 && owner_raw == idle_raw)
                    {
                        return true;
                    }
                    let mut owner_pid: u32 = 0;
                    GetWindowThreadProcessId(owner, Some(&mut owner_pid));
                    if owner_pid == std::process::id() {
                        return true;
                    }
                }
            }
        }
        false
    }

    unsafe extern "system" fn has_visible_app_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
            return BOOL(1);
        }
        let mut cloaked: u32 = 0;
        if DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            &mut cloaked as *mut u32 as *mut std::ffi::c_void,
            std::mem::size_of::<u32>() as u32,
        )
        .is_ok()
            && cloaked != 0
        {
            return BOOL(1);
        }
        let main_raw = MAIN_HWND_RAW.load(Ordering::Relaxed);
        let ov_raw = OVERLAY_HWND_RAW.load(Ordering::Relaxed);
        let idle_raw = IDLE_OVERLAY_HWND_RAW.load(Ordering::Relaxed);
        let raw = hwnd.0 as isize;
        if raw == main_raw || raw == ov_raw || raw == idle_raw {
            return BOOL(1);
        }
        if is_desktop_shell_window(hwnd) || is_taskbar_window(hwnd) {
            return BOOL(1);
        }
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        if (ex & (WS_EX_TOOLWINDOW.0 as isize)) != 0 {
            return BOOL(1);
        }
        let mut rect = RECT::default();
        if GetWindowRect(hwnd, &mut rect).is_ok() {
            let w = rect.right - rect.left;
            let h = rect.bottom - rect.top;
            if w > 80 && h > 80 {
                let found = lparam.0 as *mut bool;
                if !found.is_null() {
                    *found = true;
                }
                return BOOL(0);
            }
        }
        BOOL(1)
    }

    fn has_any_visible_app_window() -> bool {
        let mut found = false;
        unsafe {
            let _ = EnumWindows(
                Some(has_visible_app_proc),
                LPARAM(&mut found as *mut bool as isize),
            );
        }
        found
    }

    fn is_window_occluding_primary_monitor(app: &AppHandle, fg: HWND) -> bool {
        if fg.is_invalid() {
            return false;
        }
        unsafe {
            if !IsWindowVisible(fg).as_bool() || IsIconic(fg).as_bool() {
                return false;
            }
            let mut cloaked: u32 = 0;
            if DwmGetWindowAttribute(
                fg,
                DWMWA_CLOAKED,
                &mut cloaked as *mut u32 as *mut std::ffi::c_void,
                std::mem::size_of::<u32>() as u32,
            )
            .is_ok()
                && cloaked != 0
            {
                return false;
            }
            let ex = GetWindowLongPtrW(fg, GWL_EXSTYLE);
            if (ex & (WS_EX_TOOLWINDOW.0 as isize)) != 0 {
                return false;
            }
            if IsZoomed(fg).as_bool() {
                return true;
            }
            let mut fg_rect = RECT::default();
            if GetWindowRect(fg, &mut fg_rect).is_err() {
                return false;
            }
            let (wx, wy, ww, wh) = get_primary_work_area(app);
            let mon_area = (ww.max(1) as i64) * (wh.max(1) as i64);
            let ix1 = fg_rect.left.max(wx);
            let iy1 = fg_rect.top.max(wy);
            let ix2 = fg_rect.right.min(wx + ww);
            let iy2 = fg_rect.bottom.min(wy + wh);
            if ix2 <= ix1 || iy2 <= iy1 {
                return false;
            }
            let inter_area = ((ix2 - ix1) as i64) * ((iy2 - iy1) as i64);
            (inter_area * 100) >= (mon_area * 85)
        }
    }

    fn is_desktop_or_wallpaper_fg(fg: HWND, main_hwnd: HWND) -> bool {
        if fg.is_invalid() {
            return false;
        }
        if fg == main_hwnd {
            return true;
        }
        unsafe {
            if IsChild(main_hwnd, fg).as_bool() {
                return true;
            }
        }
        is_desktop_shell_window(fg)
    }

    fn is_key_down(vk: u16) -> bool {
        unsafe { (GetAsyncKeyState(vk as i32) as u16 & 0x8000) != 0 }
    }

    fn is_alt_pressed() -> bool {
        is_key_down(VK_MENU.0)
    }

    fn cdp_modifiers() -> i32 {
        let mut mods = 0;
        if is_key_down(VK_MENU.0) {
            mods |= 1; // Alt
        }
        if is_key_down(VK_CONTROL.0) {
            mods |= 2; // Ctrl
        }
        if is_key_down(VK_LWIN.0) || is_key_down(VK_RWIN.0) {
            mods |= 4; // Meta
        }
        if is_key_down(VK_SHIFT.0) {
            mods |= 8; // Shift
        }
        mods
    }

    fn cdp_buttons_mask() -> i32 {
        let mut mask = 0;
        if LBUTTON_DOWN.load(Ordering::Relaxed) {
            mask |= 1;
        }
        if MBUTTON_DOWN.load(Ordering::Relaxed) {
            mask |= 4;
        }
        mask
    }

    fn screen_to_css_coords(
        app: &AppHandle,
        main_hwnd: HWND,
        screen_x: i32,
        screen_y: i32,
    ) -> (f64, f64) {
        let mut pt = POINT {
            x: screen_x,
            y: screen_y,
        };
        unsafe {
            if !ScreenToClient(main_hwnd, &mut pt).as_bool() {
                let mut r = RECT::default();
                if GetWindowRect(main_hwnd, &mut r).is_ok() {
                    pt.x = screen_x - r.left;
                    pt.y = screen_y - r.top;
                }
            }
        }
        let scale = app
            .get_webview_window("main")
            .and_then(|w| w.scale_factor().ok())
            .unwrap_or(1.0)
            .max(0.1);
        ((pt.x as f64) / scale, (pt.y as f64) / scale)
    }

    fn call_cdp(app: &AppHandle, method: &str, params: Value) {
        let Some(win) = app.get_webview_window("main") else {
            return;
        };
        let method_owned = method.to_string();
        let params_owned = params.to_string();
        let _ = win.with_webview(move |webview| unsafe {
            let Ok(core) = webview.controller().CoreWebView2() else {
                return;
            };
            let method_w = HSTRING::from(method_owned.as_str());
            let params_w = HSTRING::from(params_owned.as_str());
            let handler =
                CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_hr, _res| Ok(())));
            let _ = core.CallDevToolsProtocolMethod(
                PCWSTR(method_w.as_ptr()),
                PCWSTR(params_w.as_ptr()),
                Some(&handler),
            );
        });
    }

    fn focus_wallpaper_for_input(_app: &AppHandle, main_hwnd: HWND) {
        DESKTOP_FOCUSED.store(true, Ordering::SeqCst);
        let render_hwnd = resolve_render_hwnd(main_hwnd);
        let progman = HWND(PROGMAN_HWND_RAW.load(Ordering::Relaxed) as *mut std::ffi::c_void);
        unsafe {
            let fg = GetForegroundWindow();
            if !progman.is_invalid() && fg != progman {
                let _ = SetForegroundWindow(progman);
            }
            if GetFocus() != render_hwnd {
                let _ = PostMessageW(Some(render_hwnd), WM_SETFOCUS, WPARAM(0), LPARAM(0));
                let _ = SetFocus(Some(render_hwnd));
            }
        }
    }

    fn dispatch_mouse_move_coalesced(app: &AppHandle, screen_x: i32, screen_y: i32) {
        let packed = ((screen_x as i64) << 32) | ((screen_y as u32) as i64);
        PENDING_MOVE_PACKED.store(packed, Ordering::Release);
        if MOVE_SCHEDULED.swap(true, Ordering::AcqRel) {
            return;
        }
        let app_clone = app.clone();
        let _ = app.run_on_main_thread(move || {
            MOVE_SCHEDULED.store(false, Ordering::Release);
            let main_raw = MAIN_HWND_RAW.load(Ordering::Relaxed);
            if main_raw == 0 {
                return;
            }
            let main_hwnd = HWND(main_raw as *mut std::ffi::c_void);
            let latest = PENDING_MOVE_PACKED.load(Ordering::Acquire);
            let sx = (latest >> 32) as i32;
            let sy = (latest & 0xFFFF_FFFF) as u32 as i32;
            let (css_x, css_y) = screen_to_css_coords(&app_clone, main_hwnd, sx, sy);
            let btn_str = if LBUTTON_DOWN.load(Ordering::Relaxed) {
                "left"
            } else if MBUTTON_DOWN.load(Ordering::Relaxed) {
                "middle"
            } else {
                "none"
            };
            call_cdp(
                &app_clone,
                "Input.dispatchMouseEvent",
                json!({
                    "type": "mouseMoved",
                    "x": css_x,
                    "y": css_y,
                    "button": btn_str,
                    "buttons": cdp_buttons_mask(),
                    "modifiers": cdp_modifiers(),
                }),
            );
        });
    }

    fn dispatch_mouse_leave_clear(app: &AppHandle) {
        let app_clone = app.clone();
        let _ = app.run_on_main_thread(move || {
            call_cdp(
                &app_clone,
                "Input.dispatchMouseEvent",
                json!({
                    "type": "mouseMoved",
                    "x": -10.0,
                    "y": -10.0,
                    "button": "none",
                    "buttons": cdp_buttons_mask(),
                    "modifiers": cdp_modifiers(),
                }),
            );
        });
    }

    fn dispatch_mouse_button(
        app: &AppHandle,
        main_raw: isize,
        is_press: bool,
        btn_name: &'static str,
        click_count: i32,
        screen_x: i32,
        screen_y: i32,
    ) {
        let app_clone = app.clone();
        let _ = app.run_on_main_thread(move || {
            let main_hwnd = HWND(main_raw as *mut std::ffi::c_void);
            if main_hwnd.is_invalid() {
                return;
            }
            if is_press {
                focus_wallpaper_for_input(&app_clone, main_hwnd);
            }
            let (css_x, css_y) = screen_to_css_coords(&app_clone, main_hwnd, screen_x, screen_y);
            let ev_type = if is_press {
                "mousePressed"
            } else {
                "mouseReleased"
            };
            call_cdp(
                &app_clone,
                "Input.dispatchMouseEvent",
                json!({
                    "type": ev_type,
                    "x": css_x,
                    "y": css_y,
                    "button": btn_name,
                    "buttons": cdp_buttons_mask(),
                    "clickCount": click_count,
                    "modifiers": cdp_modifiers(),
                }),
            );
        });
    }

    fn dispatch_mouse_wheel(
        app: &AppHandle,
        main_raw: isize,
        screen_x: i32,
        screen_y: i32,
        delta_x: f64,
        delta_y: f64,
    ) {
        let app_clone = app.clone();
        let _ = app.run_on_main_thread(move || {
            let main_hwnd = HWND(main_raw as *mut std::ffi::c_void);
            if main_hwnd.is_invalid() {
                return;
            }
            let (css_x, css_y) = screen_to_css_coords(&app_clone, main_hwnd, screen_x, screen_y);
            call_cdp(
                &app_clone,
                "Input.dispatchMouseEvent",
                json!({
                    "type": "mouseWheel",
                    "x": css_x,
                    "y": css_y,
                    "deltaX": delta_x,
                    "deltaY": delta_y,
                    "modifiers": cdp_modifiers(),
                }),
            );
        });
    }

    unsafe extern "system" fn mouse_ll_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if code < 0 {
            return CallNextHookEx(None, code, wparam, lparam);
        }

        let ms = &*(lparam.0 as *const MSLLHOOKSTRUCT);
        let msg = wparam.0 as u32;

        // Never intercept synthetic/injected mouse events from AutoHotkey, X-Mouse, or gesture scripts,
        // but allow injected button-up to release any stale drag state we were tracking.
        if (ms.flags & 0x03) != 0 {
            if matches!(msg, WM_LBUTTONUP | WM_MBUTTONUP | WM_RBUTTONUP) {
                OVERLAY_LBUTTON_DRAG.store(false, Ordering::SeqCst);
                RBUTTON_ON_COMPANION.store(false, Ordering::SeqCst);
                if PRESSED_ON_DESKTOP.swap(false, Ordering::SeqCst) {
                    LBUTTON_DOWN.store(false, Ordering::SeqCst);
                    MBUTTON_DOWN.store(false, Ordering::SeqCst);
                    if let Some(app) = HOOK_APP_HANDLE.get() {
                        let main_raw = MAIN_HWND_RAW.load(Ordering::Relaxed);
                        if main_raw != 0 {
                            dispatch_mouse_button(app, main_raw, false, "left", 1, ms.pt.x, ms.pt.y);
                        }
                    }
                }
            }
            return CallNextHookEx(None, code, wparam, lparam);
        }

        // Auto-recover if a physical button release was missed (e.g. UAC, focus loss, gesture cancel).
        // NOTE: When PRESSED_ON_DESKTOP is true, WH_MOUSE_LL swallowed WM_LBUTTONDOWN/WM_MBUTTONDOWN
        // with LRESULT(1), so GetAsyncKeyState(VK_LBUTTON/VK_MBUTTON) stays 0 for the entire drag!
        // Never use !is_key_down(0x01/0x04) on WM_MOUSEMOVE while PRESSED_ON_DESKTOP is active; only
        // recover desktop presses if a fresh button-down arrives while the prior press is still marked down.
        let pressed_on_desktop_now = PRESSED_ON_DESKTOP.load(Ordering::Relaxed);
        if (msg == WM_LBUTTONDOWN && LBUTTON_DOWN.load(Ordering::Relaxed))
            || (msg == WM_MOUSEMOVE && !pressed_on_desktop_now && LBUTTON_DOWN.load(Ordering::Relaxed) && !is_key_down(0x01))
        {
            LBUTTON_DOWN.store(false, Ordering::SeqCst);
            OVERLAY_LBUTTON_DRAG.store(false, Ordering::SeqCst);
            OVERLAY_DRAG_LOCKED.store(false, Ordering::SeqCst);
            if PRESSED_ON_DESKTOP.swap(false, Ordering::SeqCst) && !MBUTTON_DOWN.load(Ordering::Relaxed) {
                if let Some(app) = HOOK_APP_HANDLE.get() {
                    let main_raw = MAIN_HWND_RAW.load(Ordering::Relaxed);
                    if main_raw != 0 {
                        dispatch_mouse_button(app, main_raw, false, "left", 1, ms.pt.x, ms.pt.y);
                    }
                }
            }
        }
        if (msg == WM_MBUTTONDOWN && MBUTTON_DOWN.load(Ordering::Relaxed))
            || (msg == WM_MOUSEMOVE && !pressed_on_desktop_now && MBUTTON_DOWN.load(Ordering::Relaxed) && !is_key_down(0x04))
        {
            MBUTTON_DOWN.store(false, Ordering::SeqCst);
            if !LBUTTON_DOWN.load(Ordering::Relaxed) {
                PRESSED_ON_DESKTOP.store(false, Ordering::SeqCst);
            }
        }

        // Guarantee button-up always releases desktop drag/press state regardless of active window
        if matches!(msg, WM_LBUTTONUP | WM_MBUTTONUP | WM_RBUTTONUP) {
            if msg == WM_LBUTTONUP {
                OVERLAY_LBUTTON_DRAG.store(false, Ordering::SeqCst);
                OVERLAY_DRAG_LOCKED.store(false, Ordering::SeqCst);
                let was_pressed = PRESSED_ON_DESKTOP.load(Ordering::Relaxed);
                LBUTTON_DOWN.store(false, Ordering::SeqCst);
                if !MBUTTON_DOWN.load(Ordering::Relaxed) {
                    PRESSED_ON_DESKTOP.store(false, Ordering::SeqCst);
                }
                if was_pressed {
                    if let Some(app) = HOOK_APP_HANDLE.get() {
                        let main_raw = MAIN_HWND_RAW.load(Ordering::Relaxed);
                        if main_raw != 0 {
                            let count = LAST_CLICK_COUNT.load(Ordering::Relaxed).max(1);
                            dispatch_mouse_button(app, main_raw, false, "left", count, ms.pt.x, ms.pt.y);
                        }
                    }
                    return CallNextHookEx(None, code, wparam, lparam);
                }
            } else if msg == WM_MBUTTONUP {
                let was_pressed = PRESSED_ON_DESKTOP.load(Ordering::Relaxed);
                MBUTTON_DOWN.store(false, Ordering::SeqCst);
                if !LBUTTON_DOWN.load(Ordering::Relaxed) {
                    PRESSED_ON_DESKTOP.store(false, Ordering::SeqCst);
                }
                if was_pressed {
                    if let Some(app) = HOOK_APP_HANDLE.get() {
                        let main_raw = MAIN_HWND_RAW.load(Ordering::Relaxed);
                        if main_raw != 0 {
                            let count = LAST_CLICK_COUNT.load(Ordering::Relaxed).max(1);
                            dispatch_mouse_button(app, main_raw, false, "middle", count, ms.pt.x, ms.pt.y);
                        }
                    }
                    return CallNextHookEx(None, code, wparam, lparam);
                }
            } else if RBUTTON_ON_COMPANION.swap(false, Ordering::AcqRel) {
                if let Some(app) = HOOK_APP_HANDLE.get() {
                    let main_raw = MAIN_HWND_RAW.load(Ordering::Relaxed);
                    if main_raw != 0 {
                        dispatch_mouse_button(app, main_raw, false, "right", 1, ms.pt.x, ms.pt.y);
                    }
                }
                return LRESULT(1);
            }
        }

        // Let clicks inside standalone idle-overlay window pass straight through untouched
        let idle_raw = IDLE_OVERLAY_HWND_RAW.load(Ordering::Relaxed);
        if idle_raw != 0 {
            let win_hwnd = HWND(idle_raw as *mut std::ffi::c_void);
            if IsWindow(Some(win_hwnd)).as_bool() && IsWindowVisible(win_hwnd).as_bool() {
                let mut r = RECT::default();
                if GetWindowRect(win_hwnd, &mut r).is_ok()
                    && ms.pt.x >= r.left
                    && ms.pt.x < r.right
                    && ms.pt.y >= r.top
                    && ms.pt.y < r.bottom
                {
                    return CallNextHookEx(None, code, wparam, lparam);
                }
            } else {
                IDLE_OVERLAY_HWND_RAW.store(0, Ordering::SeqCst);
            }
        }

        // Self-heal stale file-dialog guard if foreground is clearly another normal window
        if msg == WM_LBUTTONDOWN && FILE_DIALOG_ACTIVE.load(Ordering::Relaxed) {
            let fg_now = unsafe { GetForegroundWindow() };
            let cls = get_window_class(fg_now);
            if cls != "#32770" && !is_desktop_context_or_shell_popup(fg_now) {
                let mut fg_pid: u32 = 0;
                unsafe {
                    let _ = GetWindowThreadProcessId(fg_now, Some(&mut fg_pid));
                }
                if fg_pid != std::process::id() {
                    FILE_DIALOG_ACTIVE.store(false, Ordering::SeqCst);
                }
            }
        }

        // Instant lock-free overlay hit-test sync on cursor move + discrete outside-click detection
        if OVERLAY_VISIBLE.load(Ordering::Relaxed)
            && OVERLAY_HWND_RAW.load(Ordering::Relaxed) != 0
            && !FILE_DIALOG_ACTIVE.load(Ordering::Relaxed)
        {
            if msg == WM_MOUSEMOVE {
                if OVERLAY_DRAG_LOCKED.load(Ordering::Relaxed) || OVERLAY_LBUTTON_DRAG.load(Ordering::Relaxed) {
                    if OVERLAY_CLICK_THROUGH.load(Ordering::Relaxed) {
                        sync_overlay_hit_test_at_cursor();
                    }
                } else if let Some(inside) = try_check_overlay_cursor_inside(false) {
                    let want_transparent = !inside;
                    if OVERLAY_CLICK_THROUGH.load(Ordering::Relaxed) != want_transparent {
                        sync_overlay_hit_test_at_cursor();
                    }
                }
            } else if matches!(msg, WM_LBUTTONDOWN | WM_RBUTTONDOWN | WM_MBUTTONDOWN) {
                if let Some(inside) = try_check_overlay_cursor_inside(msg == WM_LBUTTONDOWN) {
                    if inside && OVERLAY_CLICK_THROUGH.load(Ordering::Relaxed) {
                        sync_overlay_hit_test_at_cursor();
                    } else if !inside && !is_file_dialog_or_owned(unsafe { GetForegroundWindow() }) {
                        if let Some(app) = HOOK_APP_HANDLE.get() {
                            dispatch_overlay_outside_click(app);
                        }
                    }
                }
            }
        }

        // Lock-free fast-path: zero Mutex locks, IPC, or SetWindowLongPtrW inside WH_MOUSE_LL
        if !WALLPAPER_ATTACHED_FLAG.load(Ordering::Relaxed)
            || !WALLPAPER_INTERACTIVE_FLAG.load(Ordering::Relaxed)
            || WALLPAPER_OCCLUDED_FLAG.load(Ordering::Relaxed)
        {
            return CallNextHookEx(None, code, wparam, lparam);
        }

        let main_raw = MAIN_HWND_RAW.load(Ordering::Relaxed);
        if main_raw == 0 {
            return CallNextHookEx(None, code, wparam, lparam);
        }
        let main_hwnd = HWND(main_raw as *mut std::ffi::c_void);
        if !IsWindow(Some(main_hwnd)).as_bool() {
            return CallNextHookEx(None, code, wparam, lparam);
        }

        let fg = GetForegroundWindow();
        let dragging_from_desktop = PRESSED_ON_DESKTOP.load(Ordering::Relaxed)
            && (LBUTTON_DOWN.load(Ordering::Relaxed) || MBUTTON_DOWN.load(Ordering::Relaxed));
        let fg_is_desktop = fg == main_hwnd || is_desktop_shell_window(fg);
        let is_click_or_wheel = matches!(
            msg,
            WM_LBUTTONDOWN | WM_RBUTTONDOWN | WM_MBUTTONDOWN | WM_MOUSEWHEEL | WM_MOUSEHWHEEL
        );

        // Skip high-frequency WM_MOUSEMOVE inspection completely when another app has foreground
        if !fg_is_desktop && !dragging_from_desktop && !is_click_or_wheel && !RBUTTON_ON_COMPANION.load(Ordering::Relaxed) {
            if WAS_OVER_DESKTOP.swap(false, Ordering::Relaxed) {
                if let Some(app) = HOOK_APP_HANDLE.get() {
                    dispatch_mouse_leave_clear(app);
                }
            }
            return CallNextHookEx(None, code, wparam, lparam);
        }

        let Some(app) = HOOK_APP_HANDLE.get() else {
            return CallNextHookEx(None, code, wparam, lparam);
        };

        let hovered = WindowFromPoint(ms.pt);

        let mut main_rect = RECT::default();
        let inside_rect = GetWindowRect(main_hwnd, &mut main_rect).is_ok()
            && ms.pt.x >= main_rect.left
            && ms.pt.x < main_rect.right
            && ms.pt.y >= main_rect.top
            && ms.pt.y < main_rect.bottom;

        let over_desktop = !is_alt_pressed()
            && inside_rect
            && is_desktop_shell_window(hovered)
            && hovered != main_hwnd
            && !IsChild(main_hwnd, hovered).as_bool();

        let dragging_from_desktop = PRESSED_ON_DESKTOP.load(Ordering::Relaxed)
            && (LBUTTON_DOWN.load(Ordering::Relaxed) || MBUTTON_DOWN.load(Ordering::Relaxed));

        // Forward right-clicks ONLY when hovering desktop Companion without an active left-button chord;
        // otherwise pass through untouched so Explorer context menus and LButton+RButton hotkey scripts work.
        if matches!(msg, WM_RBUTTONDOWN | WM_RBUTTONUP) {
            let left_held = LBUTTON_DOWN.load(Ordering::Relaxed) || is_key_down(0x01);
            if left_held {
                RBUTTON_ON_COMPANION.store(false, Ordering::SeqCst);
                DESKTOP_FOCUSED.store(false, Ordering::SeqCst);
                return CallNextHookEx(None, code, wparam, lparam);
            }
            if msg == WM_RBUTTONDOWN {
                if over_desktop && point_in_desktop_companion_rect(ms.pt) {
                    RBUTTON_ON_COMPANION.store(true, Ordering::SeqCst);
                    dispatch_mouse_button(app, main_raw, true, "right", 1, ms.pt.x, ms.pt.y);
                    return LRESULT(1);
                }
                RBUTTON_ON_COMPANION.store(false, Ordering::SeqCst);
                DESKTOP_FOCUSED.store(false, Ordering::SeqCst);
                return CallNextHookEx(None, code, wparam, lparam);
            } else if RBUTTON_ON_COMPANION.swap(false, Ordering::AcqRel) {
                dispatch_mouse_button(app, main_raw, false, "right", 1, ms.pt.x, ms.pt.y);
                return LRESULT(1);
            } else {
                return CallNextHookEx(None, code, wparam, lparam);
            }
        }

        if !over_desktop {
            if matches!(msg, WM_LBUTTONDOWN | WM_MBUTTONDOWN) {
                DESKTOP_FOCUSED.store(false, Ordering::SeqCst);
            }
            if !dragging_from_desktop {
                if WAS_OVER_DESKTOP.swap(false, Ordering::Relaxed) && msg == WM_MOUSEMOVE {
                    dispatch_mouse_leave_clear(app);
                }
                return CallNextHookEx(None, code, wparam, lparam);
            }
        } else {
            WAS_OVER_DESKTOP.store(true, Ordering::Relaxed);
        }

        match msg {
            WM_MOUSEMOVE => {
                dispatch_mouse_move_coalesced(app, ms.pt.x, ms.pt.y);
                CallNextHookEx(None, code, wparam, lparam)
            }
            WM_LBUTTONDOWN | WM_MBUTTONDOWN => {
                if is_alt_pressed()
                    || is_key_down(VK_CONTROL.0)
                    || is_key_down(VK_LWIN.0)
                    || is_key_down(VK_RWIN.0)
                    || is_key_down(0x02)
                {
                    return CallNextHookEx(None, code, wparam, lparam);
                }
                let (btn_id, btn_name) = if msg == WM_LBUTTONDOWN {
                    LBUTTON_DOWN.store(true, Ordering::SeqCst);
                    (1u8, "left")
                } else {
                    MBUTTON_DOWN.store(true, Ordering::SeqCst);
                    (3u8, "middle")
                };
                PRESSED_ON_DESKTOP.store(true, Ordering::SeqCst);

                let t = now_ms();
                let prev_t = LAST_CLICK_MS.swap(t, Ordering::Relaxed);
                let prev_x = LAST_CLICK_X.swap(ms.pt.x, Ordering::Relaxed);
                let prev_y = LAST_CLICK_Y.swap(ms.pt.y, Ordering::Relaxed);
                let prev_b = LAST_CLICK_BTN.swap(btn_id, Ordering::Relaxed);
                let dbl_ms = GetDoubleClickTime() as i64;
                let within_dist =
                    (ms.pt.x - prev_x).abs() <= 6 && (ms.pt.y - prev_y).abs() <= 6;
                let count = if prev_b == btn_id && (t - prev_t) <= dbl_ms && within_dist {
                    (LAST_CLICK_COUNT.load(Ordering::Relaxed) % 3) + 1
                } else {
                    1
                };
                LAST_CLICK_COUNT.store(count, Ordering::Relaxed);

                dispatch_mouse_button(
                    app,
                    main_raw,
                    true,
                    btn_name,
                    count,
                    ms.pt.x,
                    ms.pt.y,
                );
                LRESULT(1)
            }
            WM_LBUTTONUP | WM_MBUTTONUP => {
                let btn_name = if msg == WM_LBUTTONUP {
                    LBUTTON_DOWN.store(false, Ordering::SeqCst);
                    "left"
                } else {
                    MBUTTON_DOWN.store(false, Ordering::SeqCst);
                    "middle"
                };
                if !LBUTTON_DOWN.load(Ordering::Relaxed) && !MBUTTON_DOWN.load(Ordering::Relaxed) {
                    PRESSED_ON_DESKTOP.store(false, Ordering::SeqCst);
                }

                let count = LAST_CLICK_COUNT.load(Ordering::Relaxed).max(1);
                dispatch_mouse_button(
                    app,
                    main_raw,
                    false,
                    btn_name,
                    count,
                    ms.pt.x,
                    ms.pt.y,
                );
                if over_desktop {
                    LRESULT(1)
                } else {
                    CallNextHookEx(None, code, wparam, lparam)
                }
            }
            WM_MOUSEWHEEL => {
                let raw_delta = ((ms.mouseData >> 16) as u16) as i16;
                let delta_y = -(raw_delta as f64) / 120.0 * 100.0;
                dispatch_mouse_wheel(app, main_raw, ms.pt.x, ms.pt.y, 0.0, delta_y);
                LRESULT(1)
            }
            WM_MOUSEHWHEEL => {
                let raw_delta = ((ms.mouseData >> 16) as u16) as i16;
                let delta_x = (raw_delta as f64) / 120.0 * 100.0;
                dispatch_mouse_wheel(app, main_raw, ms.pt.x, ms.pt.y, delta_x, 0.0);
                LRESULT(1)
            }
            _ => CallNextHookEx(None, code, wparam, lparam),
        }
    }

    fn is_modifier_vk(vk: u32) -> bool {
        matches!(
            vk as u16,
            x if x == VK_SHIFT.0
                || x == VK_LSHIFT.0
                || x == VK_RSHIFT.0
                || x == VK_CONTROL.0
                || x == VK_LCONTROL.0
                || x == VK_RCONTROL.0
                || x == VK_MENU.0
                || x == VK_LMENU.0
                || x == VK_RMENU.0
                || x == VK_CAPITAL.0
        )
    }

    fn vk_to_dom_code(vk: u32, extended: bool) -> &'static str {
        match vk {
            0x08 => "Backspace",
            0x09 => "Tab",
            0x0D => if extended { "NumpadEnter" } else { "Enter" },
            0x1B => "Escape",
            0x20 => "Space",
            0x21 => "PageUp",
            0x22 => "PageDown",
            0x23 => "End",
            0x24 => "Home",
            0x25 => "ArrowLeft",
            0x26 => "ArrowUp",
            0x27 => "ArrowRight",
            0x28 => "ArrowDown",
            0x2D => "Insert",
            0x2E => "Delete",
            0x30 => "Digit0",
            0x31 => "Digit1",
            0x32 => "Digit2",
            0x33 => "Digit3",
            0x34 => "Digit4",
            0x35 => "Digit5",
            0x36 => "Digit6",
            0x37 => "Digit7",
            0x38 => "Digit8",
            0x39 => "Digit9",
            0x41 => "KeyA",
            0x42 => "KeyB",
            0x43 => "KeyC",
            0x44 => "KeyD",
            0x45 => "KeyE",
            0x46 => "KeyF",
            0x47 => "KeyG",
            0x48 => "KeyH",
            0x49 => "KeyI",
            0x4A => "KeyJ",
            0x4B => "KeyK",
            0x4C => "KeyL",
            0x4D => "KeyM",
            0x4E => "KeyN",
            0x4F => "KeyO",
            0x50 => "KeyP",
            0x51 => "KeyQ",
            0x52 => "KeyR",
            0x53 => "KeyS",
            0x54 => "KeyT",
            0x55 => "KeyU",
            0x56 => "KeyV",
            0x57 => "KeyW",
            0x58 => "KeyX",
            0x59 => "KeyY",
            0x5A => "KeyZ",
            0x60 => "Numpad0",
            0x61 => "Numpad1",
            0x62 => "Numpad2",
            0x63 => "Numpad3",
            0x64 => "Numpad4",
            0x65 => "Numpad5",
            0x66 => "Numpad6",
            0x67 => "Numpad7",
            0x68 => "Numpad8",
            0x69 => "Numpad9",
            0x6A => "NumpadMultiply",
            0x6B => "NumpadAdd",
            0x6D => "NumpadSubtract",
            0x6E => "NumpadDecimal",
            0x6F => "NumpadDivide",
            0x70 => "F1",
            0x71 => "F2",
            0x72 => "F3",
            0x73 => "F4",
            0x74 => "F5",
            0x75 => "F6",
            0x76 => "F7",
            0x77 => "F8",
            0x78 => "F9",
            0x79 => "F10",
            0x7A => "F11",
            0x7B => "F12",
            0xBA => "Semicolon",
            0xBB => "Equal",
            0xBC => "Comma",
            0xBD => "Minus",
            0xBE => "Period",
            0xBF => "Slash",
            0xC0 => "Backquote",
            0xDB => "BracketLeft",
            0xDC => "Backslash",
            0xDD => "BracketRight",
            0xDE => "Quote",
            _ => "Unidentified",
        }
    }

    fn vk_to_nonprintable_dom_key(vk: u32) -> Option<&'static str> {
        match vk as u16 {
            x if x == VK_BACK.0 => Some("Backspace"),
            x if x == VK_TAB.0 => Some("Tab"),
            x if x == VK_RETURN.0 => Some("Enter"),
            x if x == VK_ESCAPE.0 => Some("Escape"),
            x if x == VK_PRIOR.0 => Some("PageUp"),
            x if x == VK_NEXT.0 => Some("PageDown"),
            x if x == VK_END.0 => Some("End"),
            x if x == VK_HOME.0 => Some("Home"),
            x if x == VK_LEFT.0 => Some("ArrowLeft"),
            x if x == VK_UP.0 => Some("ArrowUp"),
            x if x == VK_RIGHT.0 => Some("ArrowRight"),
            x if x == VK_DOWN.0 => Some("ArrowDown"),
            x if x == VK_INSERT.0 => Some("Insert"),
            x if x == VK_DELETE.0 => Some("Delete"),
            x if x >= VK_F1.0 && x <= VK_F12.0 => match x - VK_F1.0 {
                0 => Some("F1"),
                1 => Some("F2"),
                2 => Some("F3"),
                3 => Some("F4"),
                4 => Some("F5"),
                5 => Some("F6"),
                6 => Some("F7"),
                7 => Some("F8"),
                8 => Some("F9"),
                9 => Some("F10"),
                10 => Some("F11"),
                _ => Some("F12"),
            },
            _ => None,
        }
    }

    fn translate_vk_to_unicode(
        vk: u32,
        scan_code: u32,
        shift: bool,
        caps: bool,
    ) -> Option<String> {
        unsafe {
            let mut ks = [0u8; 256];
            if shift {
                ks[VK_SHIFT.0 as usize] = 0x80;
            }
            if caps {
                ks[VK_CAPITAL.0 as usize] = 0x01;
            }
            let mut buf = [0u16; 8];
            let layout = GetKeyboardLayout(0);
            let res = ToUnicodeEx(vk, scan_code, &ks, &mut buf, 0x04, Some(layout));
            if res > 0 {
                let s = String::from_utf16_lossy(&buf[..res as usize]);
                if !s.is_empty() && !s.chars().all(|c| c.is_control()) {
                    return Some(s);
                }
            }
        }
        None
    }

    fn dispatch_key_cdp(
        app: &AppHandle,
        vk: u32,
        scan_code: u32,
        extended: bool,
        is_up: bool,
        mods: i32,
    ) {
        let app_clone = app.clone();
        let _ = app.run_on_main_thread(move || {
            let ctrl = (mods & 2) != 0;
            let alt = (mods & 1) != 0;
            let shift = (mods & 8) != 0;
            let caps = unsafe { (GetKeyState(VK_CAPITAL.0 as i32) & 0x0001) != 0 };
            let dom_code = vk_to_dom_code(vk, extended);

            let special_key = vk_to_nonprintable_dom_key(vk);
            let char_text = if vk as u16 == VK_SPACE.0 {
                Some(" ".to_string())
            } else if vk as u16 == VK_RETURN.0 {
                Some("\r".to_string())
            } else if !ctrl && !alt && special_key.is_none() {
                translate_vk_to_unicode(vk, scan_code, shift, caps)
            } else {
                None
            };

            let dom_key = if let Some(sk) = special_key {
                sk.to_string()
            } else if let Some(ref ch) = char_text {
                ch.clone()
            } else if let Some(raw_ch) = translate_vk_to_unicode(vk, scan_code, shift, caps) {
                raw_ch
            } else if (0x41..=0x5A).contains(&vk) {
                let base = (vk as u8) as char;
                if shift ^ caps {
                    base.to_string()
                } else {
                    base.to_ascii_lowercase().to_string()
                }
            } else if (0x30..=0x39).contains(&vk) {
                ((vk as u8) as char).to_string()
            } else {
                dom_code.to_string()
            };

            if is_up {
                call_cdp(
                    &app_clone,
                    "Input.dispatchKeyEvent",
                    json!({
                        "type": "keyUp",
                        "windowsVirtualKeyCode": vk,
                        "nativeVirtualKeyCode": vk,
                        "code": dom_code,
                        "key": dom_key,
                        "modifiers": mods,
                    }),
                );
                return;
            }

            if vk as u16 == VK_RETURN.0 && !ctrl && !alt {
                call_cdp(
                    &app_clone,
                    "Input.dispatchKeyEvent",
                    json!({
                        "type": "keyDown",
                        "windowsVirtualKeyCode": vk,
                        "nativeVirtualKeyCode": vk,
                        "code": dom_code,
                        "key": "Enter",
                        "text": "\r",
                        "unmodifiedText": "\r",
                        "modifiers": mods,
                    }),
                );
                return;
            }

            if let Some(txt) = char_text {
                let unmod = translate_vk_to_unicode(vk, scan_code, false, false)
                    .unwrap_or_else(|| txt.clone());
                call_cdp(
                    &app_clone,
                    "Input.dispatchKeyEvent",
                    json!({
                        "type": "keyDown",
                        "windowsVirtualKeyCode": vk,
                        "nativeVirtualKeyCode": vk,
                        "code": dom_code,
                        "key": dom_key,
                        "text": txt,
                        "unmodifiedText": unmod,
                        "modifiers": mods,
                    }),
                );
            } else {
                let mut payload = json!({
                    "type": "rawKeyDown",
                    "windowsVirtualKeyCode": vk,
                    "nativeVirtualKeyCode": vk,
                    "code": dom_code,
                    "key": dom_key,
                    "modifiers": mods,
                });

                if ctrl && !alt {
                    let cmd = match vk {
                        0x41 => Some("selectAll"),
                        0x43 => Some("copy"),
                        0x56 => Some("paste"),
                        0x58 => Some("cut"),
                        0x59 => Some("redo"),
                        0x5A => Some(if shift { "redo" } else { "undo" }),
                        _ => None,
                    };
                    if let Some(c) = cmd {
                        if let Some(obj) = payload.as_object_mut() {
                            obj.insert("commands".to_string(), json!([c]));
                        }
                    }
                }

                call_cdp(&app_clone, "Input.dispatchKeyEvent", payload);
            }
        });
    }

    unsafe extern "system" fn keyboard_ll_proc(
        code: i32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        if code < 0 {
            return CallNextHookEx(None, code, wparam, lparam);
        }

        let Some(app) = HOOK_APP_HANDLE.get() else {
            return CallNextHookEx(None, code, wparam, lparam);
        };
        let state = app.state::<WallpaperModeState>();
        if !state.attached.load(Ordering::Relaxed)
            || !state.interactive.load(Ordering::Relaxed)
            || !DESKTOP_FOCUSED.load(Ordering::Relaxed)
        {
            return CallNextHookEx(None, code, wparam, lparam);
        }

        let main_raw = MAIN_HWND_RAW.load(Ordering::Relaxed);
        if main_raw == 0 {
            return CallNextHookEx(None, code, wparam, lparam);
        }
        let main_hwnd = HWND(main_raw as *mut std::ffi::c_void);
        let fg = GetForegroundWindow();
        if !is_desktop_or_wallpaper_fg(fg, main_hwnd) {
            DESKTOP_FOCUSED.store(false, Ordering::SeqCst);
            return CallNextHookEx(None, code, wparam, lparam);
        }

        let kb = &*(lparam.0 as *const KBDLLHOOKSTRUCT);
        let vk = kb.vkCode;

        // Always pass injected keystrokes (AutoHotkey/macro outputs), Win/Alt/function shortcuts,
        // mouse-chord keys, and non-editor Ctrl shortcuts straight through to Windows.
        if (kb.flags.0 & 0x12) != 0 {
            return CallNextHookEx(None, code, wparam, lparam);
        }
        if LBUTTON_DOWN.load(Ordering::Relaxed)
            || MBUTTON_DOWN.load(Ordering::Relaxed)
            || RBUTTON_ON_COMPANION.load(Ordering::Relaxed)
            || is_key_down(0x01)
            || is_key_down(0x02)
            || is_key_down(0x04)
        {
            return CallNextHookEx(None, code, wparam, lparam);
        }
        if vk == VK_LWIN.0 as u32 || vk == VK_RWIN.0 as u32 {
            DESKTOP_FOCUSED.store(false, Ordering::SeqCst);
            return CallNextHookEx(None, code, wparam, lparam);
        }
        if is_key_down(VK_LWIN.0) || is_key_down(VK_RWIN.0) || vk == VK_SNAPSHOT.0 as u32 {
            return CallNextHookEx(None, code, wparam, lparam);
        }
        let alt_down = (kb.flags.0 & LLKHF_ALTDOWN.0) != 0 || is_alt_pressed();
        if alt_down {
            if matches!(vk as u16, x if x == VK_TAB.0 || x == VK_ESCAPE.0 || x == 0x73) {
                DESKTOP_FOCUSED.store(false, Ordering::SeqCst);
            }
            return CallNextHookEx(None, code, wparam, lparam);
        }
        if is_key_down(VK_CONTROL.0) {
            let is_editor_or_focus_ctrl = matches!(
                vk,
                0x41 | 0x42 | 0x43 | 0x48 | 0x49 | 0x4B | 0x53 | 0x56 | 0x58 | 0x59 | 0x5A
            ) || is_key_down(VK_SHIFT.0);
            if !is_editor_or_focus_ctrl {
                return CallNextHookEx(None, code, wparam, lparam);
            }
        }
        if (0x70..=0x87).contains(&vk) {
            return CallNextHookEx(None, code, wparam, lparam);
        }
        if is_modifier_vk(vk) {
            return CallNextHookEx(None, code, wparam, lparam);
        }

        let is_up = (kb.flags.0 & LLKHF_UP.0) != 0;
        let extended = (kb.flags.0 & LLKHF_EXTENDED.0) != 0;
        let mods = cdp_modifiers();
        dispatch_key_cdp(app, vk, kb.scanCode, extended, is_up, mods);

        LRESULT(1)
    }

    pub fn configure_webview_defaults(window: &WebviewWindow, transparent_bg: bool) {
        let _ = window.with_webview(move |webview| unsafe {
            if let Ok(core) = webview.controller().CoreWebView2() {
                if let Ok(settings) = core.Settings() {
                    let _ = settings.SetAreDefaultContextMenusEnabled(false);
                    if let Ok(settings3) = settings.cast::<ICoreWebView2Settings3>() {
                        let _ = settings3.SetAreBrowserAcceleratorKeysEnabled(false);
                    }
                }
            }
            if transparent_bg {
                if let Ok(ctrl2) = webview.controller().cast::<ICoreWebView2Controller2>() {
                    let _ = ctrl2.SetDefaultBackgroundColor(COREWEBVIEW2_COLOR {
                        A: 0,
                        R: 0,
                        G: 0,
                        B: 0,
                    });
                }
            }
        });
    }

    fn is_desktop_context_or_shell_popup(fg: HWND) -> bool {
        if fg.is_invalid() {
            return false;
        }
        let cls = get_window_class(fg);
        if matches!(
            cls.as_str(),
            "#32768" | "Xaml_WindowedPopupClass" | "PopupHost" | "tooltips_class32"
        ) {
            return true;
        }
        if !matches!(cls.as_str(), "CabinetWClass" | "ExploreWClass") {
            let mut prog_raw = PROGMAN_HWND_RAW.load(Ordering::Relaxed);
            if prog_raw == 0 {
                if let Ok(p) = unsafe { FindWindowW(w!("Progman"), PCWSTR::null()) } {
                    if !p.is_invalid() {
                        prog_raw = p.0 as isize;
                        PROGMAN_HWND_RAW.store(prog_raw, Ordering::SeqCst);
                    }
                }
            }
            if prog_raw != 0 {
                let prog_hwnd = HWND(prog_raw as *mut std::ffi::c_void);
                let mut prog_pid: u32 = 0;
                let mut fg_pid: u32 = 0;
                unsafe {
                    let _ = GetWindowThreadProcessId(prog_hwnd, Some(&mut prog_pid));
                    let _ = GetWindowThreadProcessId(fg, Some(&mut fg_pid));
                }
                if prog_pid != 0 && fg_pid == prog_pid {
                    return true;
                }
            }
        }
        false
    }

    fn compute_plain_desktop(fg: HWND, main_hwnd: HWND, last_plain: Option<bool>) -> bool {
        if is_file_dialog_or_owned(fg) {
            last_plain.unwrap_or(false)
        } else if is_overlay_or_child(fg) {
            last_plain.unwrap_or(false)
        } else if !main_hwnd.is_invalid()
            && (fg == main_hwnd || unsafe { IsChild(main_hwnd, fg).as_bool() })
        {
            true
        } else if is_desktop_shell_window(fg) {
            true
        } else if is_desktop_context_or_shell_popup(fg) {
            last_plain.unwrap_or(true)
        } else if is_taskbar_window(fg) || fg.is_invalid() {
            if last_plain == Some(true) || !has_any_visible_app_window() {
                true
            } else {
                last_plain.unwrap_or(false)
            }
        } else {
            false
        }
    }

    pub fn init_initial_plain_desktop(app: &AppHandle) {
        let fg = unsafe { GetForegroundWindow() };
        let main_raw = MAIN_HWND_RAW.load(Ordering::Relaxed);
        let main_hwnd = HWND(main_raw as *mut std::ffi::c_void);
        let plain = compute_plain_desktop(fg, main_hwnd, Some(true));
        PLAIN_DESKTOP_ACTIVE.store(plain, Ordering::SeqCst);
        notify_main_plain_desktop(app, plain);
    }

    unsafe fn overlay_needs_topmost_reassert(hwnd: HWND) -> bool {
        if hwnd.is_invalid() || !IsWindow(Some(hwnd)).as_bool() {
            return false;
        }
        if !IsWindowVisible(hwnd).as_bool() {
            return true;
        }
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        if (ex & (WS_EX_TOPMOST.0 as isize)) == 0 {
            return true;
        }
        // If any visible non-topmost window sits directly in front in Z-order, we were demoted
        let mut prev = GetWindow(hwnd, GW_HWNDPREV);
        let mut steps = 0u8;
        while let Ok(p) = prev {
            if p.is_invalid() || steps >= 12 {
                break;
            }
            steps += 1;
            if IsWindowVisible(p).as_bool() && !is_desktop_shell_window(p) {
                let p_ex = GetWindowLongPtrW(p, GWL_EXSTYLE);
                if (p_ex & (WS_EX_TOPMOST.0 as isize)) == 0 {
                    return true;
                }
            }
            prev = GetWindow(p, GW_HWNDPREV);
        }
        false
    }

    unsafe fn ensure_hwnd_topmost(hwnd: HWND, reason: &str) {
        if hwnd.is_invalid() || !IsWindow(Some(hwnd)).as_bool() {
            return;
        }
        if let Ok(parent) = GetParent(hwnd) {
            if !parent.is_invalid() && is_desktop_shell_window(parent) {
                let _ = SetParent(hwnd, None);
                eprintln!("[OverlayZ] Detached overlay from desktop shell parent ({reason})");
            }
        }
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        if (ex & (WS_EX_TOPMOST.0 as isize)) == 0 {
            let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex | (WS_EX_TOPMOST.0 as isize));
        }
        let _ = ShowWindow(hwnd, SW_SHOWNA);
        let _ = SetWindowPos(
            hwnd,
            Some(HWND_TOPMOST),
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
        );
        eprintln!("[OverlayZ] Re-asserted HWND_TOPMOST ({reason})");
    }

    pub fn reassert_overlay_topmost(app: &AppHandle, reason: &str) {
        if SLEEP_POWER_SAVE_ACTIVE.load(Ordering::Relaxed) {
            return;
        }
        if OVERLAY_HAS_OPEN_MODALS.load(Ordering::Relaxed)
            && !OVERLAY_PINNED_TOPMOST.load(Ordering::Relaxed)
        {
            return;
        }
        if !OVERLAY_VISIBLE.load(Ordering::Relaxed) || !OVERLAY_HAS_VALID_RECTS.load(Ordering::Relaxed) {
            return;
        }
        if let Some(ov_win) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
            if let Ok(raw_hwnd) = ov_win.hwnd() {
                let hwnd = HWND(raw_hwnd.0 as *mut std::ffi::c_void);
                unsafe {
                    ensure_hwnd_topmost(hwnd, reason);
                }
            }
        }
        let idle_raw = IDLE_OVERLAY_HWND_RAW.load(Ordering::Relaxed);
        if idle_raw != 0 {
            let idle_hwnd = HWND(idle_raw as *mut std::ffi::c_void);
            unsafe {
                if IsWindow(Some(idle_hwnd)).as_bool() && IsWindowVisible(idle_hwnd).as_bool() {
                    ensure_hwnd_topmost(idle_hwnd, reason);
                }
            }
        }
    }

    pub fn install_foreground_watcher(app: &AppHandle) {
        if WATCHER_STARTED.swap(true, Ordering::SeqCst) {
            return;
        }
        let app_handle = app.clone();
        std::thread::spawn(move || {
            let mut last_plain: Option<bool> = Some(PLAIN_DESKTOP_ACTIVE.load(Ordering::Relaxed));
            let mut last_occluded: Option<bool> = None;
            let mut last_fg_raw: isize = unsafe { GetForegroundWindow().0 as isize };
            let mut last_progman_raw: isize = PROGMAN_HWND_RAW.load(Ordering::Relaxed);
            let mut last_display_sig = get_primary_monitor_rect(&app_handle);
            let mut last_loop_at = Instant::now();
            let mut tick_count: u32 = 0;
            let mut zorder_checks: u32 = 0;
            let mut unready_ticks: u32 = 0;

            loop {
                if SLEEP_POWER_SAVE_ACTIVE.load(Ordering::Relaxed) {
                    std::thread::sleep(Duration::from_millis(500));
                    continue;
                }
                let ov_active = OVERLAY_VISIBLE.load(Ordering::Relaxed)
                    && OVERLAY_HWND_RAW.load(Ordering::Relaxed) != 0;
                if ov_active {
                    sync_overlay_hit_test_at_cursor();
                    std::thread::sleep(Duration::from_millis(16));
                } else {
                    std::thread::sleep(Duration::from_millis(350));
                }

                let wake_elapsed = last_loop_at.elapsed();
                last_loop_at = Instant::now();
                let woke_from_sleep = wake_elapsed > Duration::from_secs(3);

                tick_count = tick_count.wrapping_add(1);
                if ov_active && !woke_from_sleep && (tick_count % 20 != 0) {
                    continue;
                }

                // Fallback for release .exe pointing at a legacy hosted frontend build that does not call set_overlay_dashboard_ready
                if !DASHBOARD_READY_EXPLICIT.load(Ordering::Relaxed)
                    && !DASHBOARD_READY.load(Ordering::Relaxed)
                {
                    unready_ticks = unready_ticks.saturating_add(1);
                    if unready_ticks >= 20 && unready_ticks % 15 == 5 {
                        let app_probe = app_handle.clone();
                        let _ = app_handle.run_on_main_thread(move || {
                            if !DASHBOARD_READY_EXPLICIT.load(Ordering::Relaxed)
                                && !DASHBOARD_READY.load(Ordering::Relaxed)
                            {
                                if let Some(main_win) = app_probe.get_webview_window("main") {
                                    let _ = main_win.eval(
                                        "try{if(location.pathname.startsWith('/dashboard')&&(localStorage.getItem('dashboard_sync_token')||localStorage.getItem('token'))&&window.__TAURI_INTERNALS__&&window.__TAURI_INTERNALS__.invoke){window.__TAURI_INTERNALS__.invoke('set_overlay_dashboard_ready',{ready:true});}}catch(e){}",
                                    );
                                }
                            }
                        });
                    }
                } else {
                    unready_ticks = 0;
                }

                let fg = unsafe { GetForegroundWindow() };
                let fg_raw = fg.0 as isize;
                let fg_changed = fg_raw != last_fg_raw;
                if fg_changed {
                    last_fg_raw = fg_raw;
                }

                let current_progman_raw = unsafe {
                    FindWindowW(w!("Progman"), PCWSTR::null())
                        .ok()
                        .filter(|h| !h.is_invalid())
                        .map(|h| h.0 as isize)
                        .unwrap_or(0)
                };
                let explorer_restarted = last_progman_raw != 0
                    && current_progman_raw != 0
                    && current_progman_raw != last_progman_raw;
                if current_progman_raw != 0 {
                    last_progman_raw = current_progman_raw;
                }

                let current_display_sig = get_primary_monitor_rect(&app_handle);
                let display_changed = current_display_sig != last_display_sig;
                if display_changed {
                    last_display_sig = current_display_sig;
                }

                let main_raw = MAIN_HWND_RAW.load(Ordering::Relaxed);
                let main_hwnd = HWND(main_raw as *mut std::ffi::c_void);
                let attached = WALLPAPER_ATTACHED_FLAG.load(Ordering::Relaxed);

                let plain_desktop = compute_plain_desktop(fg, main_hwnd, last_plain);

                let occluded = if is_file_dialog_or_owned(fg) {
                    last_occluded.unwrap_or(false)
                } else if attached
                    && !plain_desktop
                    && !fg.is_invalid()
                    && fg != main_hwnd
                    && !is_overlay_or_child(fg)
                    && !is_desktop_shell_window(fg)
                    && !is_taskbar_window(fg)
                {
                    is_window_occluding_primary_monitor(&app_handle, fg)
                } else {
                    false
                };

                let plain_changed = last_plain != Some(plain_desktop);
                let occluded_changed = last_occluded != Some(occluded);

                if plain_changed || occluded_changed {
                    last_plain = Some(plain_desktop);
                    last_occluded = Some(occluded);
                    PLAIN_DESKTOP_ACTIVE.store(plain_desktop, Ordering::SeqCst);
                    WALLPAPER_OCCLUDED_FLAG.store(occluded, Ordering::SeqCst);
                    eprintln!(
                        "[Watcher] State change: plain_desktop={}, occluded={}, fg_class={}",
                        plain_desktop,
                        occluded,
                        get_window_class(fg)
                    );

                    let app_clone = app_handle.clone();
                    let _ = app_handle.run_on_main_thread(move || {
                        if plain_changed {
                            apply_plain_desktop_state(&app_clone, plain_desktop);
                        }
                        if occluded_changed {
                            notify_main_wallpaper_occluded(&app_clone, occluded);
                        }
                    });
                }

                if explorer_restarted || display_changed || woke_from_sleep {
                    let reason = if explorer_restarted {
                        "explorer-restart"
                    } else if display_changed {
                        "display-change"
                    } else {
                        "wake-resume"
                    };
                    eprintln!("[Watcher] System event ({reason}) — recovering wallpaper & overlays");
                    let app_clone = app_handle.clone();
                    let _ = app_handle.run_on_main_thread(move || {
                        if WALLPAPER_ATTACHED_FLAG.load(Ordering::Relaxed) {
                            if let Some(main_win) = app_clone.get_webview_window("main") {
                                let _ = attach_window_to_workerw(&app_clone, &main_win);
                            }
                        }
                        let _ = reconcile_overlay_window(&app_clone, true);
                        reassert_overlay_topmost(&app_clone, reason);
                    });
                } else if ov_active && !plain_changed {
                    zorder_checks = zorder_checks.wrapping_add(1);
                    let periodic_due = zorder_checks % 5 == 0; // ~1.6s when ov_active (320ms * 5)
                    let ov_raw = OVERLAY_HWND_RAW.load(Ordering::Relaxed);
                    let ov_hwnd = HWND(ov_raw as *mut std::ffi::c_void);
                    let has_rects = OVERLAY_HAS_VALID_RECTS.load(Ordering::Relaxed);
                    let need_topmost = has_rects
                        && (fg_changed
                            || (periodic_due && unsafe { overlay_needs_topmost_reassert(ov_hwnd) }));
                    if need_topmost {
                        let reason = if fg_changed { "foreground-change" } else { "periodic-z-watchdog" };
                        let app_clone = app_handle.clone();
                        let _ = app_handle.run_on_main_thread(move || {
                            reassert_overlay_topmost(&app_clone, reason);
                        });
                    }
                }
            }
        });
    }

    pub fn install_desktop_input_hook(app: &AppHandle) {
        if HOOK_APP_HANDLE.set(app.clone()).is_err() {
            return;
        }
        std::thread::spawn(|| unsafe {
            let mouse_hook = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_ll_proc), None, 0);
            let kbd_hook = SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard_ll_proc), None, 0);
            if mouse_hook.is_err() {
                eprintln!("Failed to install WH_MOUSE_LL desktop input forwarder");
            }
            if kbd_hook.is_err() {
                eprintln!("Failed to install WH_KEYBOARD_LL desktop input forwarder");
            }
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
            if let Ok(mh) = mouse_hook {
                let _ = UnhookWindowsHookEx(mh);
            }
            if let Ok(kh) = kbd_hook {
                let _ = UnhookWindowsHookEx(kh);
            }
        });
    }

    unsafe extern "system" fn find_workerw_proc(top_hwnd: HWND, lparam: LPARAM) -> BOOL {
        if let Ok(shell_view) = FindWindowExW(
            Some(top_hwnd),
            None,
            w!("SHELLDLL_DefView"),
            PCWSTR::null(),
        ) {
            if !shell_view.is_invalid() {
                if let Ok(sibling_workerw) = FindWindowExW(
                    None,
                    Some(top_hwnd),
                    w!("WorkerW"),
                    PCWSTR::null(),
                ) {
                    if !sibling_workerw.is_invalid() {
                        let has_defview = FindWindowExW(
                            Some(sibling_workerw),
                            None,
                            w!("SHELLDLL_DefView"),
                            PCWSTR::null(),
                        )
                        .map(|h| !h.is_invalid())
                        .unwrap_or(false);

                        if !has_defview {
                            let target = lparam.0 as *mut HWND;
                            if !target.is_null() {
                                *target = sibling_workerw;
                                return BOOL(0);
                            }
                        }
                    }
                }
            }
        }
        BOOL(1)
    }

    fn spawn_and_find_workerw() -> Option<(HWND, HWND)> {
        unsafe {
            let progman = FindWindowW(w!("Progman"), PCWSTR::null()).ok()?;
            if progman.is_invalid() {
                return None;
            }
            PROGMAN_HWND_RAW.store(progman.0 as isize, Ordering::SeqCst);

            let mut result: usize = 0;
            let _ = SendMessageTimeoutW(
                progman,
                0x052C,
                WPARAM(0x000D),
                LPARAM(0x0001),
                SMTO_NORMAL,
                1000,
                Some(&mut result),
            );

            let mut workerw = HWND::default();
            let _ = EnumWindows(
                Some(find_workerw_proc),
                LPARAM(&mut workerw as *mut HWND as isize),
            );
            if !workerw.is_invalid() {
                return Some((progman, workerw));
            }

            let _ = SendMessageTimeoutW(
                progman,
                0x052C,
                WPARAM(0),
                LPARAM(0),
                SMTO_NORMAL,
                1000,
                Some(&mut result),
            );
            let _ = EnumWindows(
                Some(find_workerw_proc),
                LPARAM(&mut workerw as *mut HWND as isize),
            );
            if !workerw.is_invalid() {
                return Some((progman, workerw));
            }

            // Windows 11 24H2/25H2: WorkerW is created as a child directly inside Progman
            let mut child_after: Option<HWND> = None;
            while let Ok(candidate) = FindWindowExW(
                Some(progman),
                child_after,
                w!("WorkerW"),
                PCWSTR::null(),
            ) {
                if candidate.is_invalid() {
                    break;
                }
                let has_defview = FindWindowExW(
                    Some(candidate),
                    None,
                    w!("SHELLDLL_DefView"),
                    PCWSTR::null(),
                )
                .map(|h| !h.is_invalid())
                .unwrap_or(false);

                if !has_defview {
                    return Some((progman, candidate));
                }
                child_after = Some(candidate);
            }

            None
        }
    }

    pub fn attach_window_to_workerw(app: &AppHandle, window: &WebviewWindow) -> Result<(), String> {
        let raw_hwnd = window
            .hwnd()
            .map_err(|e| format!("Failed to read WebView2 HWND: {e}"))?;
        let hwnd = HWND(raw_hwnd.0 as *mut std::ffi::c_void);
        MAIN_HWND_RAW.store(hwnd.0 as isize, Ordering::SeqCst);
        RENDER_HWND_RAW.store(0, Ordering::SeqCst);

        let _ = window.set_resizable(false);
        let _ = window.set_shadow(false);
        let _ = window.set_decorations(false);
        let _ = window.set_skip_taskbar(true);

        let (_progman, workerw) = spawn_and_find_workerw()
            .ok_or_else(|| "Could not locate behind-icons WorkerW layer".to_string())?;

        // Full monitor resolution (edge-to-edge including behind taskbar)
        let (mon_x, mon_y, mon_w, mon_h) = get_primary_monitor_rect(app);

        unsafe {
            let style = GetWindowLongPtrW(hwnd, GWL_STYLE);
            let strip_style = (WS_POPUP.0
                | WS_CAPTION.0
                | WS_THICKFRAME.0
                | WS_BORDER.0
                | WS_DLGFRAME.0
                | WS_SYSMENU.0
                | WS_MINIMIZEBOX.0
                | WS_MAXIMIZEBOX.0) as isize;
            let child_style = (style & !strip_style)
                | (WS_CHILD.0 | WS_VISIBLE.0 | WS_CLIPSIBLINGS.0 | WS_CLIPCHILDREN.0) as isize;
            let _ = SetWindowLongPtrW(hwnd, GWL_STYLE, child_style);

            let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let strip_ex = (WS_EX_TRANSPARENT.0
                | WS_EX_WINDOWEDGE.0
                | WS_EX_CLIENTEDGE.0
                | WS_EX_DLGMODALFRAME.0) as isize;
            let cleaned_ex = (ex_style & !strip_ex) | (WS_EX_TOOLWINDOW.0 as isize);
            let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, cleaned_ex);

            SetParent(hwnd, Some(workerw))
                .map_err(|e| format!("SetParent to WorkerW failed: {e}"))?;

            let mut worker_rect = RECT::default();
            let (local_x, local_y, target_w, target_h) =
                if GetWindowRect(workerw, &mut worker_rect).is_ok() {
                    let w = (worker_rect.right - worker_rect.left).max(mon_w);
                    let h = (worker_rect.bottom - worker_rect.top).max(mon_h);
                    (mon_x - worker_rect.left, mon_y - worker_rect.top, w, h)
                } else {
                    (mon_x, mon_y, mon_w, mon_h)
                };

            let _ = ShowWindow(hwnd, SW_SHOW);
            SetWindowPos(
                hwnd,
                Some(HWND_TOP),
                local_x,
                local_y,
                target_w,
                target_h,
                SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_FRAMECHANGED,
            )
            .map_err(|e| format!("SetWindowPos on WorkerW failed: {e}"))?;
        }

        let _ = window.set_size(PhysicalSize::new(mon_w as u32, mon_h as u32));

        Ok(())
    }

    pub fn detach_window_from_workerw(app: &AppHandle, window: &WebviewWindow) -> Result<(), String> {
        let raw_hwnd = window
            .hwnd()
            .map_err(|e| format!("Failed to read WebView2 HWND: {e}"))?;
        let hwnd = HWND(raw_hwnd.0 as *mut std::ffi::c_void);
        RENDER_HWND_RAW.store(0, Ordering::SeqCst);
        DESKTOP_FOCUSED.store(false, Ordering::SeqCst);

        let (work_x, work_y, work_w, work_h) = get_primary_work_area(app);
        let float_w = ((work_w as f64) * 0.88).round() as i32;
        let float_h = ((work_h as f64) * 0.88).round() as i32;
        let float_x = work_x + (work_w - float_w) / 2;
        let float_y = work_y + (work_h - float_h) / 2;

        unsafe {
            SetParent(hwnd, None).map_err(|e| format!("Detaching from WorkerW failed: {e}"))?;

            let style = GetWindowLongPtrW(hwnd, GWL_STYLE);
            let float_style =
                (style & !(WS_CHILD.0 as isize)) | (WS_OVERLAPPEDWINDOW.0 | WS_VISIBLE.0) as isize;
            let _ = SetWindowLongPtrW(hwnd, GWL_STYLE, float_style);

            let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let restored_ex =
                ex_style & !(WS_EX_TOOLWINDOW.0 as isize) & !(WS_EX_TRANSPARENT.0 as isize);
            let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, restored_ex);

            let _ = ShowWindow(hwnd, SW_SHOW);
            SetWindowPos(
                hwnd,
                Some(HWND_TOP),
                float_x,
                float_y,
                float_w,
                float_h,
                SWP_NOZORDER | SWP_SHOWWINDOW | SWP_FRAMECHANGED,
            )
            .map_err(|e| format!("SetWindowPos on detach failed: {e}"))?;
        }

        let _ = window.set_skip_taskbar(false);
        let _ = window.set_resizable(true);
        let _ = window.set_decorations(true);
        let _ = window.set_focus();

        Ok(())
    }

    pub fn hide_wallpaper_window_and_refresh_desktop(window: &WebviewWindow) {
        let _ = window.hide();
        if let Ok(raw_hwnd) = window.hwnd() {
            let hwnd = HWND(raw_hwnd.0 as *mut std::ffi::c_void);
            unsafe {
                let _ = ShowWindow(hwnd, SW_HIDE);
                if let Some((_progman, workerw)) = spawn_and_find_workerw() {
                    let _ = InvalidateRect(Some(workerw), None, true);
                }
                let _ = InvalidateRect(None, None, true);
            }
        }
    }

    pub fn show_wallpaper_window_on_workerw(app: &AppHandle, window: &WebviewWindow) -> Result<(), String> {
        attach_window_to_workerw(app, window)?;
        if let Ok(raw_hwnd) = window.hwnd() {
            let hwnd = HWND(raw_hwnd.0 as *mut std::ffi::c_void);
            unsafe {
                let _ = ShowWindow(hwnd, SW_SHOWNA);
                let _ = InvalidateRect(Some(hwnd), None, false);
            }
        }
        Ok(())
    }

    unsafe extern "system" fn overlay_nc_subclass_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        uid_subclass: usize,
        _dw_ref_data: usize,
    ) -> LRESULT {
        match msg {
            // Eliminate Win32 non-client caption / border area without disrupting WebView2 alpha composition
            WM_NCCALCSIZE if wparam.0 != 0 => LRESULT(0),
            WM_NCPAINT => LRESULT(0),
            WM_NCACTIVATE => LRESULT(1),
            WM_STYLECHANGING if (wparam.0 as i32) == GWL_STYLE.0 => {
                if lparam.0 != 0 {
                    let ss = &mut *(lparam.0 as *mut STYLESTRUCT);
                    let strip: u32 = WS_CAPTION.0
                        | WS_THICKFRAME.0
                        | WS_BORDER.0
                        | WS_DLGFRAME.0
                        | WS_SYSMENU.0
                        | WS_MINIMIZEBOX.0
                        | WS_MAXIMIZEBOX.0
                        | WS_OVERLAPPEDWINDOW.0;
                    ss.styleNew = (ss.styleNew & !strip) | WS_POPUP.0;
                }
                LRESULT(0)
            }
            WM_NCDESTROY => {
                let _ = RemoveWindowSubclass(hwnd, Some(overlay_nc_subclass_proc), uid_subclass);
                DefSubclassProc(hwnd, msg, wparam, lparam)
            }
            _ => DefSubclassProc(hwnd, msg, wparam, lparam),
        }
    }

    unsafe fn enforce_borderless_overlay_hwnd(hwnd: HWND) -> bool {
        if let Ok(parent) = GetParent(hwnd) {
            if !parent.is_invalid() && is_desktop_shell_window(parent) {
                let _ = SetParent(hwnd, None);
            }
        }
        let _ = SetWindowSubclass(hwnd, Some(overlay_nc_subclass_proc), 0x4742_4F56, 0);

        let style = GetWindowLongPtrW(hwnd, GWL_STYLE);
        let strip = (WS_CAPTION.0
            | WS_THICKFRAME.0
            | WS_BORDER.0
            | WS_DLGFRAME.0
            | WS_SYSMENU.0
            | WS_MINIMIZEBOX.0
            | WS_MAXIMIZEBOX.0
            | WS_OVERLAPPEDWINDOW.0) as isize;
        let cleaned_style = (style & !strip) | (WS_POPUP.0 as isize);
        let style_changed = cleaned_style != style;
        if style_changed {
            let _ = SetWindowLongPtrW(hwnd, GWL_STYLE, cleaned_style);
        }

        // Disable DWM non-client frame rendering so Windows never composites a glass/white backdrop inside SetWindowRgn
        let nc_policy = DWMNCRP_DISABLED.0;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_NCRENDERING_POLICY,
            &nc_policy as *const _ as *const std::ffi::c_void,
            std::mem::size_of_val(&nc_policy) as u32,
        );
        let corner_pref = DWMWCP_DONOTROUND.0;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            &corner_pref as *const _ as *const std::ffi::c_void,
            std::mem::size_of_val(&corner_pref) as u32,
        );
        let border_none: u32 = 0xFFFFFFFE;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_BORDER_COLOR,
            &border_none as *const _ as *const std::ffi::c_void,
            std::mem::size_of_val(&border_none) as u32,
        );
        // Strip Windows 11 1px visible non-client frame border on frameless popups (DWMWA_VISIBLE_FRAME_BORDER_THICKNESS = 37)
        let border_thickness: u32 = 0;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWINDOWATTRIBUTE(37),
            &border_thickness as *const _ as *const std::ffi::c_void,
            std::mem::size_of_val(&border_thickness) as u32,
        );

        style_changed
    }

    pub fn apply_overlay_win32_styles(
        window: &WebviewWindow,
        pos: (i32, i32),
        size: (i32, i32),
        visible: bool,
    ) {
        OVERLAY_VISIBLE.store(visible, Ordering::SeqCst);
        if let Ok(raw_hwnd) = window.hwnd() {
            let hwnd = HWND(raw_hwnd.0 as *mut std::ffi::c_void);
            OVERLAY_HWND_RAW.store(hwnd.0 as isize, Ordering::SeqCst);
            let click_through = OVERLAY_CLICK_THROUGH.load(Ordering::Relaxed);
            unsafe {
                let _ = enforce_borderless_overlay_hwnd(hwnd);

                let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
                let strip_ex = (WS_EX_APPWINDOW.0
                    | WS_EX_WINDOWEDGE.0
                    | WS_EX_CLIENTEDGE.0
                    | WS_EX_DLGMODALFRAME.0
                    | WS_EX_STATICEDGE.0) as isize;
                let mut new_ex = (ex_style & !strip_ex)
                    | (WS_EX_TOPMOST.0 | WS_EX_NOACTIVATE.0 | WS_EX_TOOLWINDOW.0) as isize;
                if click_through {
                    new_ex |= WS_EX_TRANSPARENT.0 as isize;
                } else {
                    new_ex &= !(WS_EX_TRANSPARENT.0 as isize);
                }
                let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_ex);

                let flags = if visible {
                    SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_FRAMECHANGED
                } else {
                    SWP_NOACTIVATE | SWP_HIDEWINDOW | SWP_FRAMECHANGED
                };
                let _ = SetWindowPos(
                    hwnd,
                    Some(HWND_TOPMOST),
                    pos.0,
                    pos.1,
                    size.0.max(1),
                    size.1.max(1),
                    flags,
                );
                if !visible {
                    let _ = ShowWindow(hwnd, SW_HIDE);
                }
            }
        }
        if !visible {
            let _ = window.hide();
        }
    }

    pub fn set_overlay_visible(window: &WebviewWindow, visible: bool) {
        let has_valid = OVERLAY_HAS_VALID_RECTS.load(Ordering::Relaxed);
        let show_now = visible && has_valid;
        OVERLAY_VISIBLE.store(visible, Ordering::SeqCst);
        if let Ok(mut bounds_guard) = last_overlay_bounds_store().lock() {
            *bounds_guard = None;
        }
        if let Ok(mut reg_guard) = last_overlay_region_sig_store().lock() {
            *reg_guard = None;
        }
        if let Ok(raw_hwnd) = window.hwnd() {
            let hwnd = HWND(raw_hwnd.0 as *mut std::ffi::c_void);
            OVERLAY_HWND_RAW.store(hwnd.0 as isize, Ordering::SeqCst);
            unsafe {
                let frame_changed = enforce_borderless_overlay_hwnd(hwnd);
                if show_now {
                    let saved_region = last_overlay_region_data_store()
                        .lock()
                        .ok()
                        .and_then(|g| g.clone());
                    if let Some((rx, ry, rw, rh, rects)) = saved_region {
                        resize_overlay_bounds(window, rx, ry, rw, rh);
                        apply_overlay_region(window, rx, ry, rw, rh, &rects);
                    }
                    let _ = ShowWindow(hwnd, SW_SHOWNA);
                    let mut flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW;
                    if frame_changed {
                        flags |= SWP_FRAMECHANGED;
                    }
                    let want_topmost = !OVERLAY_HAS_OPEN_MODALS.load(Ordering::Relaxed)
                        || OVERLAY_PINNED_TOPMOST.load(Ordering::Relaxed);
                    let z_order = if want_topmost { HWND_TOPMOST } else { HWND_NOTOPMOST };
                    let _ = SetWindowPos(hwnd, Some(z_order), 0, 0, 0, 0, flags);
                    sync_overlay_hit_test_immediate(window);
                } else {
                    // Keep invisible until /overlay commits valid widget bounds so no black 1x1 or stale box flashes
                    OVERLAY_CLICK_THROUGH.store(true, Ordering::SeqCst);
                    OVERLAY_LBUTTON_DRAG.store(false, Ordering::SeqCst);
                    let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
                    let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex | (WS_EX_TRANSPARENT.0 as isize));
                    let _ = ShowWindow(hwnd, SW_HIDE);
                    let _ = SetWindowPos(
                        hwnd,
                        Some(HWND_TOPMOST),
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_HIDEWINDOW,
                    );
                }
            }
        }
        if !visible {
            let _ = window.hide();
        } else {
            if !has_valid {
                // Keep empty region clipped 0x0 until /overlay mounts and pushes real widget bounds
                apply_overlay_region(window, 0, 0, 1, 1, &[]);
            }
            let _ = window.eval(
                "try{window.dispatchEvent(new CustomEvent('grindboard-overlay-rects-dirty'));}catch(e){}",
            );
            sync_overlay_hit_test_immediate(window);
        }
    }

    pub fn set_overlay_reveal_win32(window: &WebviewWindow, reveal: bool) {
        if let Ok(raw_hwnd) = window.hwnd() {
            let hwnd = HWND(raw_hwnd.0 as *mut std::ffi::c_void);
            OVERLAY_HWND_RAW.store(hwnd.0 as isize, Ordering::SeqCst);
            unsafe {
                let frame_changed = enforce_borderless_overlay_hwnd(hwnd);
                if reveal {
                    let _ = ShowWindow(hwnd, SW_SHOWNA);
                    let mut flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW;
                    if frame_changed {
                        flags |= SWP_FRAMECHANGED;
                    }
                    let want_topmost = !OVERLAY_HAS_OPEN_MODALS.load(Ordering::Relaxed)
                        || OVERLAY_PINNED_TOPMOST.load(Ordering::Relaxed);
                    let z_order = if want_topmost { HWND_TOPMOST } else { HWND_NOTOPMOST };
                    let _ = SetWindowPos(hwnd, Some(z_order), 0, 0, 0, 0, flags);
                    sync_overlay_hit_test_immediate(window);
                } else {
                    OVERLAY_CLICK_THROUGH.store(true, Ordering::SeqCst);
                    OVERLAY_LBUTTON_DRAG.store(false, Ordering::SeqCst);
                    update_overlay_exstyle_direct(hwnd, true);
                    let _ = ShowWindow(hwnd, SW_HIDE);
                    let _ = SetWindowPos(
                        hwnd,
                        Some(HWND_TOPMOST),
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_HIDEWINDOW,
                    );
                }
            }
        }
    }

    pub fn set_overlay_focusable_win32(window: &WebviewWindow, focusable: bool) {
        if let Ok(raw_hwnd) = window.hwnd() {
            let hwnd = HWND(raw_hwnd.0 as *mut std::ffi::c_void);
            unsafe {
                let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
                let next_ex = if focusable {
                    ex & !(WS_EX_NOACTIVATE.0 as isize)
                } else {
                    ex | (WS_EX_NOACTIVATE.0 as isize)
                };
                if next_ex != ex {
                    let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next_ex);
                }
                if focusable && GetForegroundWindow() != hwnd {
                    let _ = SetForegroundWindow(hwnd);
                }
            }
        }
        // Re-evaluate cursor hit-test immediately so empty transparent regions stay click-through
        sync_overlay_hit_test_at_cursor();
    }

    pub fn resize_overlay_bounds(window: &WebviewWindow, x: i32, y: i32, width: i32, height: i32) {
        let clamped_w = width.max(1);
        let clamped_h = height.max(1);
        let visible = OVERLAY_VISIBLE.load(Ordering::Relaxed);
        let next_bounds = (x, y, clamped_w, clamped_h, visible);
        if let Ok(mut bounds_guard) = last_overlay_bounds_store().lock() {
            if *bounds_guard == Some(next_bounds) {
                return;
            }
            *bounds_guard = Some(next_bounds);
        }
        if let Ok(raw_hwnd) = window.hwnd() {
            let hwnd = HWND(raw_hwnd.0 as *mut std::ffi::c_void);
            unsafe {
                let frame_changed = enforce_borderless_overlay_hwnd(hwnd);
                let mut flags = if visible {
                    SWP_NOACTIVATE | SWP_SHOWWINDOW
                } else {
                    SWP_NOACTIVATE | SWP_HIDEWINDOW
                };
                if frame_changed {
                    flags |= SWP_FRAMECHANGED;
                }
                let _ = SetWindowPos(
                    hwnd,
                    Some(HWND_TOPMOST),
                    x,
                    y,
                    clamped_w,
                    clamped_h,
                    flags,
                );
                if !visible {
                    let _ = ShowWindow(hwnd, SW_HIDE);
                }
            }
        }
    }

    pub fn apply_overlay_region(
        window: &WebviewWindow,
        win_x: i32,
        win_y: i32,
        win_w: i32,
        win_h: i32,
        visual_rects: &[OverlayInteractiveRect],
    ) {
        let clamped_w = win_w.max(1);
        let clamped_h = win_h.max(1);
        let full_cover = visual_rects.iter().any(|r| {
            r.x <= win_x
                && r.y <= win_y
                && r.x + r.width >= win_x + clamped_w
                && r.y + r.height >= win_y + clamped_h
        });
        let sig = if full_cover {
            format!("FULL:{win_x},{win_y},{clamped_w},{clamped_h}")
        } else {
            let mut s = format!("R:{win_x},{win_y},{clamped_w},{clamped_h}|");
            for r in visual_rects {
                s.push_str(&format!("{},{},{},{};", r.x, r.y, r.width, r.height));
            }
            s
        };
        if let Ok(mut reg_guard) = last_overlay_region_sig_store().lock() {
            if reg_guard.as_deref() == Some(sig.as_str()) {
                return;
            }
            *reg_guard = Some(sig);
        }
        if let Ok(mut data_guard) = last_overlay_region_data_store().lock() {
            *data_guard = Some((win_x, win_y, clamped_w, clamped_h, visual_rects.to_vec()));
        }

        if let Ok(raw_hwnd) = window.hwnd() {
            let hwnd = HWND(raw_hwnd.0 as *mut std::ffi::c_void);
            unsafe {
                if full_cover {
                    let _ = SetWindowRgn(hwnd, None, false);
                    return;
                }
                let acc = CreateRectRgn(0, 0, 0, 0);
                for r in visual_rects {
                    let l = r.x - win_x;
                    let t = r.y - win_y;
                    let ri = l + r.width;
                    let b = t + r.height;
                    if ri > l && b > t {
                        let part = CreateRectRgn(l, t, ri, b);
                        let _ = CombineRgn(Some(acc), Some(acc), Some(part), RGN_OR);
                        let _ = DeleteObject(part.into());
                    }
                }
                // Windows owns `acc` if SetWindowRgn succeeds (nonzero return); otherwise free it
                if SetWindowRgn(hwnd, Some(acc), false) == 0 {
                    let _ = DeleteObject(acc.into());
                }
            }
        }
    }

    pub fn apply_idle_overlay_win32_styles(
        window: &WebviewWindow,
        pos: (i32, i32),
        size: (i32, i32),
        reveal_now: bool,
        scale_factor: f64,
    ) {
        if let Ok(raw_hwnd) = window.hwnd() {
            let hwnd = HWND(raw_hwnd.0 as *mut std::ffi::c_void);
            IDLE_OVERLAY_HWND_RAW.store(hwnd.0 as isize, Ordering::SeqCst);
            unsafe {
                let _ = enforce_borderless_overlay_hwnd(hwnd);

                let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
                let strip_ex = (WS_EX_APPWINDOW.0
                    | WS_EX_WINDOWEDGE.0
                    | WS_EX_CLIENTEDGE.0
                    | WS_EX_DLGMODALFRAME.0
                    | WS_EX_STATICEDGE.0
                    | WS_EX_NOACTIVATE.0
                    | WS_EX_TRANSPARENT.0) as isize;
                let new_ex =
                    (ex_style & !strip_ex) | (WS_EX_TOPMOST.0 | WS_EX_TOOLWINDOW.0) as isize;
                let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_ex);

                let w = size.0.max(1);
                let h = size.1.max(1);
                let r = ((48.0 * scale_factor).round() as i32).max(24);
                let rgn = CreateRoundRectRgn(0, 0, w + 1, h + 1, r, r);
                if SetWindowRgn(hwnd, Some(rgn), reveal_now) == 0 {
                    let _ = DeleteObject(rgn.into());
                }

                let flags = if reveal_now {
                    SWP_SHOWWINDOW | SWP_NOACTIVATE | SWP_FRAMECHANGED
                } else {
                    SWP_HIDEWINDOW | SWP_NOACTIVATE | SWP_FRAMECHANGED
                };
                let _ = SetWindowPos(
                    hwnd,
                    Some(HWND_TOPMOST),
                    pos.0,
                    pos.1,
                    w,
                    h,
                    flags,
                );
                if reveal_now {
                    let _ = ShowWindow(hwnd, SW_SHOWNA);
                } else {
                    let _ = ShowWindow(hwnd, SW_HIDE);
                }
            }
        }
    }

    pub fn clear_idle_overlay_tracking() {
        IDLE_OVERLAY_HWND_RAW.store(0, Ordering::SeqCst);
    }
}

#[cfg(not(target_os = "windows"))]
mod win_wallpaper {
    use super::*;

    pub static DASHBOARD_READY: AtomicBool = AtomicBool::new(false);
    pub static DASHBOARD_READY_EXPLICIT: AtomicBool = AtomicBool::new(false);
    pub static OVERLAY_HAS_OPEN_MODALS: AtomicBool = AtomicBool::new(false);
    pub static OVERLAY_PINNED_TOPMOST: AtomicBool = AtomicBool::new(false);
    pub static SLEEP_POWER_SAVE_ACTIVE: AtomicBool = AtomicBool::new(false);
    pub static OVERLAY_HAS_VALID_RECTS: AtomicBool = AtomicBool::new(false);
    pub static PLAIN_DESKTOP_ACTIVE: AtomicBool = AtomicBool::new(false);
    pub static FILE_DIALOG_ACTIVE: AtomicBool = AtomicBool::new(false);
    pub static WALLPAPER_ATTACHED_FLAG: AtomicBool = AtomicBool::new(false);
    pub static WALLPAPER_INTERACTIVE_FLAG: AtomicBool = AtomicBool::new(true);
    pub static WALLPAPER_OCCLUDED_FLAG: AtomicBool = AtomicBool::new(false);

    pub fn init_initial_plain_desktop(_app: &AppHandle) {}

    pub fn install_desktop_input_hook(_app: &AppHandle) {}

    pub fn install_foreground_watcher(_app: &AppHandle) {}

    pub fn reassert_overlay_topmost(_app: &AppHandle, _reason: &str) {}

    pub fn configure_webview_defaults(_window: &WebviewWindow, _transparent_bg: bool) {}

    pub fn set_overlay_interactive_rects(_rects: Vec<OverlayInteractiveRect>) {}

    pub fn clear_overlay_tracking() {}

    pub fn set_overlay_drag_lock_win32(_app: &AppHandle, _locked: bool) {}

    pub fn set_overlay_visible(_window: &WebviewWindow, _visible: bool) {}

    pub fn set_overlay_reveal_win32(_window: &WebviewWindow, _reveal: bool) {}

    pub fn set_overlay_focusable_win32(_window: &WebviewWindow, _focusable: bool) {}

    pub fn set_desktop_companion_rect_win32(_x: i32, _y: i32, _width: i32, _height: i32) {}

    pub fn apply_overlay_win32_styles(
        _window: &WebviewWindow,
        _pos: (i32, i32),
        _size: (i32, i32),
        _visible: bool,
    ) {
    }

    pub fn resize_overlay_bounds(
        _window: &WebviewWindow,
        _x: i32,
        _y: i32,
        _width: i32,
        _height: i32,
    ) {
    }

    pub fn apply_overlay_region(
        _window: &WebviewWindow,
        _win_x: i32,
        _win_y: i32,
        _win_w: i32,
        _win_h: i32,
        _visual_rects: &[OverlayInteractiveRect],
    ) {
    }

    pub fn apply_idle_overlay_win32_styles(
        _window: &WebviewWindow,
        _pos: (i32, i32),
        _size: (i32, i32),
        _reveal_now: bool,
        _scale_factor: f64,
    ) {
    }

    pub fn clear_idle_overlay_tracking() {}

    pub fn attach_window_to_workerw(
        _app: &AppHandle,
        _window: &WebviewWindow,
    ) -> Result<(), String> {
        Ok(())
    }

    pub fn detach_window_from_workerw(
        _app: &AppHandle,
        _window: &WebviewWindow,
    ) -> Result<(), String> {
        Ok(())
    }

    pub fn hide_wallpaper_window_and_refresh_desktop(_window: &WebviewWindow) {}

    pub fn show_wallpaper_window_on_workerw(
        _app: &AppHandle,
        _window: &WebviewWindow,
    ) -> Result<(), String> {
        Ok(())
    }
}

fn set_wallpaper_running(app: &AppHandle, run: bool) -> Result<bool, String> {
    let wm_state = app.state::<WallpaperModeState>();
    if wm_state.transitioning.swap(true, Ordering::AcqRel) {
        return Ok(wm_state.running.load(Ordering::Relaxed));
    }

    let result = (|| -> Result<bool, String> {
        let window = app
            .get_webview_window("main")
            .ok_or_else(|| "Main window not found".to_string())?;

        if run {
            let _ = window.eval(
                "try{window.dispatchEvent(new CustomEvent('grindboard-wallpaper-paused',{detail:false}));}catch(e){}",
            );
            win_wallpaper::show_wallpaper_window_on_workerw(app, &window)?;
            wm_state.attached.store(true, Ordering::SeqCst);
            wm_state.running.store(true, Ordering::SeqCst);
            win_wallpaper::WALLPAPER_ATTACHED_FLAG.store(true, Ordering::SeqCst);
        } else {
            win_wallpaper::WALLPAPER_ATTACHED_FLAG.store(false, Ordering::SeqCst);
            wm_state.running.store(false, Ordering::SeqCst);
            let _ = window.eval(
                "try{window.dispatchEvent(new CustomEvent('grindboard-wallpaper-paused',{detail:true}));}catch(e){}",
            );
            win_wallpaper::hide_wallpaper_window_and_refresh_desktop(&window);
        }

        if let Ok(guard) = wm_state.wallpaper_tray_item.lock() {
            if let Some(item) = guard.as_ref() {
                let _ = item.set_text(if run { "Stop Wallpaper" } else { "Run Wallpaper" });
            }
        }
        Ok(run)
    })();

    wm_state.transitioning.store(false, Ordering::SeqCst);
    result
}

fn apply_wallpaper_mode(app: &AppHandle, enable: bool) -> Result<bool, String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "Main window not found".to_string())?;

    if enable {
        let _ = window.eval(
            "try{window.dispatchEvent(new CustomEvent('grindboard-wallpaper-paused',{detail:false}));}catch(e){}",
        );
        win_wallpaper::attach_window_to_workerw(app, &window)?;
    } else {
        win_wallpaper::detach_window_from_workerw(app, &window)?;
    }

    let wm_state = app.state::<WallpaperModeState>();
    wm_state.attached.store(enable, Ordering::SeqCst);
    wm_state.running.store(true, Ordering::SeqCst);
    win_wallpaper::WALLPAPER_ATTACHED_FLAG.store(enable, Ordering::SeqCst);
    if let Ok(guard) = wm_state.wallpaper_tray_item.lock() {
        if let Some(item) = guard.as_ref() {
            let _ = item.set_text("Stop Wallpaper");
        }
    }
    Ok(enable)
}

#[tauri::command]
fn toggle_wallpaper_mode(app: AppHandle) -> Result<bool, String> {
    let currently_attached = app
        .state::<WallpaperModeState>()
        .attached
        .load(Ordering::SeqCst);
    apply_wallpaper_mode(&app, !currently_attached)
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct InstallerPrefs {
    #[serde(default = "default_true")]
    auto_start: bool,
    #[serde(default = "default_true")]
    wallpaper_mode: bool,
    #[serde(default = "default_true")]
    overlay_widgets: bool,
    #[serde(default)]
    idle_quote_overlay: bool,
    #[serde(default = "default_true")]
    hide_desktop_icons: bool,
    #[serde(default)]
    applied: bool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DesktopIconsStateDisk {
    #[serde(default)]
    enabled: bool,
    #[serde(default)]
    icons_hidden_by_grindboard: bool,
    #[serde(default = "default_true")]
    icons_were_visible: bool,
}

impl Default for DesktopIconsStateDisk {
    fn default() -> Self {
        Self {
            enabled: false,
            icons_hidden_by_grindboard: false,
            icons_were_visible: true,
        }
    }
}

struct DesktopIconsManagerState {
    disk: Mutex<DesktopIconsStateDisk>,
    tray_item: Mutex<Option<tauri::menu::CheckMenuItem<tauri::Wry>>>,
}

fn desktop_icons_state_path() -> Option<PathBuf> {
    local_app_data_base_dir()
        .map(|base| base.join("GrindBoardWallpaper").join("desktop_icons_state.json"))
}

fn load_desktop_icons_state() -> DesktopIconsStateDisk {
    let Some(path) = desktop_icons_state_path() else {
        return DesktopIconsStateDisk::default();
    };
    read_string_with_backup(&path)
        .and_then(|raw| serde_json::from_str::<DesktopIconsStateDisk>(&raw).ok())
        .unwrap_or_default()
}

fn save_desktop_icons_state(state: DesktopIconsStateDisk) {
    if let Some(path) = desktop_icons_state_path() {
        if let Ok(json) = serde_json::to_string(&state) {
            let _ = atomic_write_bytes(&path, json.as_bytes());
        }
    }
}

#[cfg(target_os = "windows")]
fn find_desktop_icons_target_hwnd() -> Option<windows::Win32::Foundation::HWND> {
    use windows::core::w;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{FindWindowExW, FindWindowW};

    unsafe {
        let mut def_view = HWND(std::ptr::null_mut());
        if let Ok(progman) = FindWindowW(w!("Progman"), None) {
            if !progman.0.is_null() {
                if let Ok(dv) = FindWindowExW(Some(progman), None, w!("SHELLDLL_DefView"), None) {
                    if !dv.0.is_null() {
                        def_view = dv;
                    }
                }
            }
        }
        if def_view.0.is_null() {
            let mut workerw = HWND(std::ptr::null_mut());
            loop {
                let next = FindWindowExW(None, Some(workerw), w!("WorkerW"), None)
                    .unwrap_or(HWND(std::ptr::null_mut()));
                if next.0.is_null() {
                    break;
                }
                if let Ok(dv) = FindWindowExW(Some(next), None, w!("SHELLDLL_DefView"), None) {
                    if !dv.0.is_null() {
                        def_view = dv;
                        break;
                    }
                }
                workerw = next;
            }
        }
        if def_view.0.is_null() {
            return None;
        }
        let listview = FindWindowExW(Some(def_view), None, w!("SysListView32"), None)
            .unwrap_or(HWND(std::ptr::null_mut()));
        if !listview.0.is_null() {
            Some(listview)
        } else {
            Some(def_view)
        }
    }
}

fn apply_desktop_icons_visibility(app: &AppHandle, enabled: bool) -> DesktopIconsStateDisk {
    let mut state = app
        .try_state::<DesktopIconsManagerState>()
        .and_then(|s| s.disk.lock().ok().map(|g| *g))
        .unwrap_or_else(load_desktop_icons_state);

    #[cfg(target_os = "windows")]
    {
        use windows::Win32::UI::WindowsAndMessaging::{IsWindowVisible, ShowWindow, SW_HIDE, SW_SHOW};
        if let Some(target_hwnd) = find_desktop_icons_target_hwnd() {
            if enabled {
                if !state.icons_hidden_by_grindboard {
                    let was_visible = unsafe { IsWindowVisible(target_hwnd).as_bool() };
                    state.icons_were_visible = was_visible;
                    state.icons_hidden_by_grindboard = was_visible;
                }
                state.enabled = true;
                // Persist crash-safe state BEFORE hiding icons
                save_desktop_icons_state(state);
                if state.icons_hidden_by_grindboard {
                    unsafe {
                        let _ = ShowWindow(target_hwnd, SW_HIDE);
                    }
                }
            } else {
                // Only restore if GrindBoard hid them AND the user had them visible beforehand
                if state.icons_hidden_by_grindboard && state.icons_were_visible {
                    unsafe {
                        let _ = ShowWindow(target_hwnd, SW_SHOW);
                    }
                }
                state.enabled = false;
                state.icons_hidden_by_grindboard = false;
                save_desktop_icons_state(state);
            }
        } else {
            state.enabled = enabled;
            save_desktop_icons_state(state);
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        state.enabled = enabled;
        save_desktop_icons_state(state);
    }

    if let Some(mgr) = app.try_state::<DesktopIconsManagerState>() {
        if let Ok(mut g) = mgr.disk.lock() {
            *g = state;
        }
        if let Ok(item_g) = mgr.tray_item.lock() {
            if let Some(item) = item_g.as_ref() {
                let _ = item.set_checked(state.enabled);
            }
        }
    }

    if let Some(main_win) = app.get_webview_window("main") {
        let js = format!(
            "try{{window.dispatchEvent(new CustomEvent('grindboard-desktop-icons-changed',{{detail:{{enabled:{}}}}})}}catch(e){{}}",
            if state.enabled { "true" } else { "false" }
        );
        let _ = main_win.eval(&js);
    }

    state
}

fn restore_desktop_icons_on_exit(app: &AppHandle) {
    let state = app
        .try_state::<DesktopIconsManagerState>()
        .and_then(|s| s.disk.lock().ok().map(|g| *g))
        .unwrap_or_else(load_desktop_icons_state);
    if !state.icons_hidden_by_grindboard || !state.icons_were_visible {
        return;
    }
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_SHOW};
        if let Some(target_hwnd) = find_desktop_icons_target_hwnd() {
            unsafe {
                let _ = ShowWindow(target_hwnd, SW_SHOW);
            }
        }
    }
    let cleared = DesktopIconsStateDisk {
        enabled: state.enabled,
        icons_hidden_by_grindboard: false,
        icons_were_visible: state.icons_were_visible,
    };
    save_desktop_icons_state(cleared);
    if let Some(mgr) = app.try_state::<DesktopIconsManagerState>() {
        if let Ok(mut g) = mgr.disk.lock() {
            *g = cleared;
        }
    }
}

#[tauri::command]
fn get_hide_desktop_icons(app: AppHandle) -> bool {
    app.try_state::<DesktopIconsManagerState>()
        .and_then(|s| s.disk.lock().ok().map(|g| g.enabled))
        .unwrap_or_else(|| load_desktop_icons_state().enabled)
}

#[tauri::command]
fn set_hide_desktop_icons(app: AppHandle, enabled: bool) -> Result<bool, String> {
    let next = apply_desktop_icons_visibility(&app, enabled);
    Ok(next.enabled)
}

struct InstallerPrefsState(Mutex<Option<InstallerPrefs>>);

fn installer_prefs_candidates(app: &AppHandle) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    if let Some(base) = local_app_data_base_dir() {
        paths.push(base.join("GrindBoard Wallpaper").join("installer-prefs.json"));
        paths.push(base.join("GrindBoardWallpaper").join("installer-prefs.json"));
    }
    let data_dir_path = resolve_webview_data_dir_handle(app).join("installer-prefs.json");
    if !paths.contains(&data_dir_path) {
        paths.push(data_dir_path);
    }
    paths
}

fn load_and_mark_unapplied_installer_prefs(app: &AppHandle) -> Option<InstallerPrefs> {
    for path in installer_prefs_candidates(app) {
        let Some(raw) = read_string_with_backup(&path) else {
            continue;
        };
        let Ok(prefs) = serde_json::from_str::<InstallerPrefs>(&raw) else {
            continue;
        };
        if prefs.applied {
            continue;
        }
        let mut marked = prefs;
        marked.applied = true;
        if let Ok(json) = serde_json::to_string(&marked) {
            let _ = atomic_write_bytes(&path, json.as_bytes());
        }
        return Some(prefs);
    }
    None
}

#[tauri::command]
fn consume_installer_prefs(app: AppHandle) -> Option<InstallerPrefs> {
    let from_state = app
        .state::<InstallerPrefsState>()
        .0
        .lock()
        .ok()
        .and_then(|mut guard| guard.take());
    if from_state.is_some() {
        return from_state;
    }
    load_and_mark_unapplied_installer_prefs(&app)
}

fn load_saved_overlay_config(app: &AppHandle) -> OverlayWidgetsConfig {
    let path = resolve_webview_data_dir_handle(app).join("overlay_widgets.json");
    if let Some(raw) = read_string_with_backup(&path) {
        if let Ok(cfg) = serde_json::from_str::<OverlayWidgetsConfig>(&raw) {
            return cfg;
        }
    }
    // Floating Widgets enabled by default on fresh install unless unchecked in installer or toggled off
    OverlayWidgetsConfig {
        top_pill: true,
        companion: true,
        quick_toggles: false,
    }
}

fn persist_overlay_config(app: &AppHandle, cfg: &OverlayWidgetsConfig) {
    let path = resolve_webview_data_dir_handle(app).join("overlay_widgets.json");
    if let Ok(json) = serde_json::to_string(cfg) {
        let _ = atomic_write_bytes(&path, json.as_bytes());
    }
}

fn ensure_single_overlay_window(app: &AppHandle, show_now: bool) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
        win_wallpaper::set_overlay_visible(&existing, show_now);
        return Ok(());
    }

    let url = resolve_overlay_url(app);
    let data_dir = resolve_webview_data_dir_handle(app);
    let (wx, wy, _ww, _wh) = get_primary_work_area(app);

    let win = WebviewWindowBuilder::new(app, OVERLAY_WINDOW_LABEL, WebviewUrl::External(url))
        .title("")
        .decorations(false)
        .transparent(true)
        .background_color(Color(0, 0, 0, 0))
        .always_on_top(true)
        .skip_taskbar(true)
        .shadow(false)
        .resizable(false)
        .focused(false)
        .visible(false)
        .inner_size(1.0, 1.0)
        .data_directory(data_dir)
        .additional_browser_args(WEBVIEW_BROWSER_ARGS)
        .initialization_script(OVERLAY_INIT_SCRIPT)
        .build()
        .map_err(|e| format!("Failed creating overlay window: {e}"))?;

    win_wallpaper::configure_webview_defaults(&win, true);
    win_wallpaper::apply_overlay_win32_styles(
        &win,
        (wx, wy),
        (1, 1),
        show_now,
    );
    win_wallpaper::apply_overlay_region(&win, wx, wy, 1, 1, &[]);
    win_wallpaper::set_overlay_visible(&win, show_now);

    Ok(())
}

fn close_single_overlay_window(app: &AppHandle) {
    win_wallpaper::clear_overlay_tracking();
    if let Some(win) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
        win_wallpaper::set_overlay_visible(&win, false);
        let _ = win.close();
    }
}

fn close_all_overlay_windows(app: &AppHandle) {
    close_single_overlay_window(app);
    win_wallpaper::clear_idle_overlay_tracking();
    if let Some(idle_win) = app.get_webview_window(IDLE_OVERLAY_WINDOW_LABEL) {
        let _ = idle_win.hide();
        let _ = idle_win.destroy();
    }
}

#[tauri::command]
async fn show_idle_overlay(app: AppHandle) -> Result<(), String> {
    if !win_wallpaper::DASHBOARD_READY.load(Ordering::Relaxed) {
        return Ok(());
    }
    let (mon_x, mon_y, mon_w, mon_h) = get_primary_monitor_rect(&app);
    let scale = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| m.scale_factor())
        .unwrap_or(1.0);
    let logical_w = 520.0_f64;
    let logical_h = 360.0_f64;
    let phys_w = ((logical_w * scale).round() as i32).min(mon_w.max(320));
    let phys_h = ((logical_h * scale).round() as i32).min(mon_h.max(240));
    let pos_x = mon_x + ((mon_w - phys_w) / 2);
    let pos_y = mon_y + ((mon_h - phys_h) / 2);

    if let Some(existing) = app.get_webview_window(IDLE_OVERLAY_WINDOW_LABEL) {
        win_wallpaper::apply_idle_overlay_win32_styles(
            &existing,
            (pos_x, pos_y),
            (phys_w, phys_h),
            true,
            scale,
        );
        return Ok(());
    }

    let url = resolve_idle_overlay_url(&app);
    let data_dir = resolve_webview_data_dir_handle(&app);

    let win = WebviewWindowBuilder::new(&app, IDLE_OVERLAY_WINDOW_LABEL, WebviewUrl::External(url))
        .title("")
        .decorations(false)
        .transparent(true)
        .background_color(Color(0, 0, 0, 0))
        .always_on_top(true)
        .skip_taskbar(true)
        .shadow(false)
        .resizable(false)
        .focused(false)
        .visible(false)
        .inner_size(logical_w, logical_h)
        .data_directory(data_dir)
        .additional_browser_args(WEBVIEW_BROWSER_ARGS)
        .initialization_script(OVERLAY_INIT_SCRIPT)
        .build()
        .map_err(|e| format!("Failed creating idle overlay window: {e}"))?;

    win_wallpaper::configure_webview_defaults(&win, true);
    win_wallpaper::apply_idle_overlay_win32_styles(
        &win,
        (pos_x, pos_y),
        (phys_w, phys_h),
        false,
        scale,
    );

    Ok(())
}

#[tauri::command]
async fn reveal_idle_overlay(app: AppHandle) -> Result<(), String> {
    if !win_wallpaper::DASHBOARD_READY.load(Ordering::Relaxed) {
        return Ok(());
    }
    let (mon_x, mon_y, mon_w, mon_h) = get_primary_monitor_rect(&app);
    let scale = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| m.scale_factor())
        .unwrap_or(1.0);
    let phys_w = ((520.0_f64 * scale).round() as i32).min(mon_w.max(320));
    let phys_h = ((360.0_f64 * scale).round() as i32).min(mon_h.max(240));
    let pos_x = mon_x + ((mon_w - phys_w) / 2);
    let pos_y = mon_y + ((mon_h - phys_h) / 2);

    if let Some(existing) = app.get_webview_window(IDLE_OVERLAY_WINDOW_LABEL) {
        win_wallpaper::apply_idle_overlay_win32_styles(
            &existing,
            (pos_x, pos_y),
            (phys_w, phys_h),
            true,
            scale,
        );
    }
    Ok(())
}

#[tauri::command]
async fn hide_idle_overlay(app: AppHandle) -> Result<(), String> {
    win_wallpaper::clear_idle_overlay_tracking();
    if let Some(win) = app.get_webview_window(IDLE_OVERLAY_WINDOW_LABEL) {
        let _ = win.hide();
        let _ = win.close();
    }
    Ok(())
}

#[tauri::command]
async fn open_admin_window(app: AppHandle) -> Result<(), String> {
    win_wallpaper::OVERLAY_HAS_OPEN_MODALS.store(false, Ordering::SeqCst);
    let _ = reconcile_overlay_window(&app, false);

    if let Some(existing) = app.get_webview_window(ADMIN_WINDOW_LABEL) {
        let _ = existing.show();
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return Ok(());
    }

    let url = resolve_admin_url(&app);
    let data_dir = resolve_webview_data_dir_handle(&app);

    let win = WebviewWindowBuilder::new(&app, ADMIN_WINDOW_LABEL, WebviewUrl::External(url))
        .title("GrindBoard Admin Console")
        .decorations(true)
        .transparent(false)
        .resizable(true)
        .inner_size(1220.0, 820.0)
        .min_inner_size(820.0, 600.0)
        .center()
        .focused(true)
        .visible(true)
        .data_directory(data_dir)
        .additional_browser_args(WEBVIEW_BROWSER_ARGS)
        .build()
        .map_err(|e| format!("Failed creating admin window: {e}"))?;

    win_wallpaper::configure_webview_defaults(&win, false);
    let _ = win.set_focus();
    Ok(())
}

#[tauri::command]
async fn close_admin_window(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(ADMIN_WINDOW_LABEL) {
        let _ = win.close();
    }
    Ok(())
}

#[tauri::command]
fn set_window_pinned(window: WebviewWindow, pinned: bool) -> Result<bool, String> {
    win_wallpaper::OVERLAY_PINNED_TOPMOST.store(pinned, Ordering::SeqCst);
    let mut is_actually_topmost = pinned;
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{
            GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE, HWND_NOTOPMOST,
            HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, WS_EX_TOPMOST,
        };
        if let Ok(raw) = window.hwnd() {
            let hwnd = HWND(raw.0 as _);
            let insert_after = if pinned { HWND_TOPMOST } else { HWND_NOTOPMOST };
            unsafe {
                let _ = SetWindowPos(
                    hwnd,
                    Some(insert_after),
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                );
                let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
                let has_flag = (ex & (WS_EX_TOPMOST.0 as isize)) != 0;
                if !pinned && has_flag {
                    let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex & !(WS_EX_TOPMOST.0 as isize));
                    let _ = SetWindowPos(
                        hwnd,
                        Some(HWND_NOTOPMOST),
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                    );
                }
                let final_ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
                is_actually_topmost = (final_ex & (WS_EX_TOPMOST.0 as isize)) != 0;
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = window.set_always_on_top(pinned);
    }
    Ok(is_actually_topmost)
}

#[tauri::command]
fn set_sleep_power_save(app: AppHandle, active: bool) -> Result<(), String> {
    win_wallpaper::SLEEP_POWER_SAVE_ACTIVE.store(active, Ordering::SeqCst);
    if active {
        native_alarm_audio::stop_alarm(&app);
        if let Some(ov_win) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
            win_wallpaper::set_overlay_visible(&ov_win, false);
            let _ = ov_win.hide();
        }
        if let Some(idle_win) = app.get_webview_window(IDLE_OVERLAY_WINDOW_LABEL) {
            let _ = idle_win.hide();
        }
        win_wallpaper::clear_idle_overlay_tracking();
    } else {
        let _ = reconcile_overlay_window(&app, false);
    }
    Ok(())
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://localhost:")) {
        return Err("Only HTTPS or localhost URLs may be opened externally.".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        use windows::core::{w, HSTRING, PCWSTR};
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

        let url_h = HSTRING::from(trimmed);
        let res = unsafe {
            ShellExecuteW(
                None,
                w!("open"),
                PCWSTR(url_h.as_ptr()),
                PCWSTR::null(),
                PCWSTR::null(),
                SW_SHOWNORMAL,
            )
        };
        if (res.0 as isize) <= 32 {
            return Err("Failed opening system browser.".to_string());
        }
    }
    Ok(())
}

fn reconcile_overlay_window(app: &AppHandle, defer_window_ops: bool) -> Result<(), String> {
    if win_wallpaper::SLEEP_POWER_SAVE_ACTIVE.load(Ordering::Relaxed) {
        if let Some(win) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
            win_wallpaper::set_overlay_visible(&win, false);
            let _ = win.hide();
        }
        if let Some(idle_win) = app.get_webview_window(IDLE_OVERLAY_WINDOW_LABEL) {
            let _ = idle_win.hide();
        }
        return Ok(());
    }
    let ready = win_wallpaper::DASHBOARD_READY.load(Ordering::Relaxed);
    let plain_desktop = win_wallpaper::PLAIN_DESKTOP_ACTIVE.load(Ordering::Relaxed);
    let modals_open = win_wallpaper::OVERLAY_HAS_OPEN_MODALS.load(Ordering::Relaxed);
    let cfg = app
        .state::<OverlayManagerState>()
        .config
        .lock()
        .map(|g| *g)
        .unwrap_or_default();

    let should_exist = ready && (cfg.any_enabled() || modals_open);
    let should_show = ready && ((!plain_desktop && cfg.any_enabled()) || modals_open);

    if !should_exist {
        if let Some(win) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
            win_wallpaper::set_overlay_visible(&win, false);
        }
        if defer_window_ops {
            let app_owned = app.clone();
            tauri::async_runtime::spawn(async move {
                close_single_overlay_window(&app_owned);
            });
        } else {
            close_single_overlay_window(app);
        }
        return Ok(());
    }

    if let Some(existing) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
        win_wallpaper::set_overlay_visible(&existing, should_show);
        return Ok(());
    }

    if defer_window_ops {
        // Never build a new WebviewWindow synchronously inside run_on_main_thread (deadlocks WebView2)
        let app_owned = app.clone();
        tauri::async_runtime::spawn(async move {
            let _ = ensure_single_overlay_window(&app_owned, should_show);
        });
        Ok(())
    } else {
        ensure_single_overlay_window(app, should_show)
    }
}

fn sync_overlay_windows(app: &AppHandle, mut cfg: OverlayWidgetsConfig) -> Result<OverlayWidgetsConfig, String> {
    cfg.quick_toggles = false;

    let state = app.state::<OverlayManagerState>();
    if let Ok(mut guard) = state.config.lock() {
        *guard = cfg;
    }
    if cfg.any_enabled() {
        if let Ok(mut last_guard) = state.last_active.lock() {
            *last_guard = cfg;
        }
    }
    persist_overlay_config(app, &cfg);

    if let Ok(tray_guard) = state.tray_item.lock() {
        if let Some(item) = tray_guard.as_ref() {
            let _ = item.set_checked(cfg.any_enabled());
        }
    }
    if let Ok(comp_guard) = state.companion_tray_item.lock() {
        if let Some(item) = comp_guard.as_ref() {
            let _ = item.set_text(if cfg.companion { "Hide Companion" } else { "Show Companion" });
        }
    }

    reconcile_overlay_window(app, false)?;
    Ok(cfg)
}

fn apply_plain_desktop_state(app: &AppHandle, plain_desktop: bool) {
    notify_main_plain_desktop(app, plain_desktop);
    let _ = reconcile_overlay_window(app, true);
}

fn notify_main_plain_desktop(app: &AppHandle, plain_desktop: bool) {
    let _ = app.emit_to("main", "overlay-desktop-mode", plain_desktop);
    let _ = app.emit_to(OVERLAY_WINDOW_LABEL, "overlay-desktop-mode", plain_desktop);
    let flag_str = if plain_desktop { "\"1\"" } else { "\"0\"" };
    let flag_bool = if plain_desktop { "true" } else { "false" };
    if let Some(main_win) = app.get_webview_window("main") {
        let script = format!(
            "try{{localStorage.setItem('grindboard_overlay_plain_desktop',{flag_str});window.dispatchEvent(new CustomEvent('grindboard-plain-desktop',{{detail:{flag_bool}}}));if(typeof BroadcastChannel!=='undefined'){{var c=new BroadcastChannel('grindboard-overlay-sync');c.postMessage({{type:'PLAIN_DESKTOP_CHANGED',plainDesktop:{flag_bool}}});c.close();}}}}catch(e){{}}"
        );
        let _ = main_win.eval(&script);
    }
    if let Some(ov_win) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
        let script = format!(
            "try{{localStorage.setItem('grindboard_overlay_plain_desktop',{flag_str});window.dispatchEvent(new CustomEvent('grindboard-plain-desktop',{{detail:{flag_bool}}}));}}catch(e){{}}"
        );
        let _ = ov_win.eval(&script);
    }
}

fn notify_main_wallpaper_occluded(app: &AppHandle, occluded: bool) {
    let _ = app.emit_to("main", "wallpaper-occluded", occluded);
    if let Some(main_win) = app.get_webview_window("main") {
        let flag_bool = if occluded { "true" } else { "false" };
        let script = format!(
            "try{{window.dispatchEvent(new CustomEvent('grindboard-wallpaper-occluded',{{detail:{flag_bool}}}));}}catch(e){{}}"
        );
        let _ = main_win.eval(&script);
    }
}

#[tauri::command]
fn update_overlay_layout(
    app: AppHandle,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
    rects: Vec<OverlayInteractiveRect>,
    visual_rects: Option<Vec<OverlayInteractiveRect>>,
) {
    let region_rects = visual_rects.unwrap_or_else(|| rects.clone());
    let has_content = !rects.is_empty() && width > 1 && height > 1;
    win_wallpaper::OVERLAY_HAS_VALID_RECTS.store(has_content, Ordering::SeqCst);
    win_wallpaper::set_overlay_interactive_rects(rects);
    if let Some(win) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
        win_wallpaper::resize_overlay_bounds(&win, x, y, width, height);
        win_wallpaper::apply_overlay_region(&win, x, y, width, height, &region_rects);
        let should_reveal = has_content && win_wallpaper::OVERLAY_VISIBLE.load(Ordering::Relaxed);
        win_wallpaper::set_overlay_reveal_win32(&win, should_reveal);
    }
}

#[tauri::command]
async fn set_overlay_dashboard_ready(app: AppHandle, ready: bool) -> Result<(), String> {
    win_wallpaper::DASHBOARD_READY_EXPLICIT.store(true, Ordering::SeqCst);
    win_wallpaper::DASHBOARD_READY.store(ready, Ordering::SeqCst);
    if !ready {
        win_wallpaper::OVERLAY_HAS_OPEN_MODALS.store(false, Ordering::SeqCst);
        close_all_overlay_windows(&app);
        return Ok(());
    }
    reconcile_overlay_window(&app, false)
}

#[tauri::command]
async fn set_overlay_modals_open(app: AppHandle, open: bool) -> Result<(), String> {
    win_wallpaper::OVERLAY_HAS_OPEN_MODALS.store(open, Ordering::SeqCst);
    let _ = reconcile_overlay_window(&app, false);
    if let Some(ov_win) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
        if open {
            // Unpinned modals behave like normal Windows apps (HWND_NOTOPMOST)
            let is_pinned = win_wallpaper::OVERLAY_PINNED_TOPMOST.load(Ordering::Relaxed);
            let _ = set_window_pinned(ov_win, is_pinned);
        } else {
            // Restore Focus Pill / Companion topmost overlay without leaving user pin flag stuck true
            let _ = set_window_pinned(ov_win, true);
            win_wallpaper::OVERLAY_PINNED_TOPMOST.store(false, Ordering::SeqCst);
        }
    }
    Ok(())
}

#[tauri::command]
fn get_primary_work_area_bounds(app: AppHandle) -> (i32, i32, i32, i32) {
    get_primary_work_area(&app)
}

#[tauri::command]
fn set_overlay_focusable(app: AppHandle, focusable: bool) {
    if let Some(win) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
        win_wallpaper::set_overlay_focusable_win32(&win, focusable);
    }
}

#[tauri::command]
fn set_desktop_companion_rect(x: i32, y: i32, width: i32, height: i32) {
    win_wallpaper::set_desktop_companion_rect_win32(x, y, width, height);
}

#[tauri::command]
fn set_file_dialog_active(active: bool) {
    #[cfg(target_os = "windows")]
    win_wallpaper::FILE_DIALOG_ACTIVE.store(active, Ordering::SeqCst);
    #[cfg(not(target_os = "windows"))]
    let _ = active;
}

#[tauri::command]
fn set_overlay_drag_lock(app: AppHandle, locked: bool) {
    win_wallpaper::set_overlay_drag_lock_win32(&app, locked);
}

fn notify_main_overlay_config(app: &AppHandle, cfg: OverlayWidgetsConfig) {
    if let Some(main_win) = app.get_webview_window("main") {
        if let Ok(json_str) = serde_json::to_string(&cfg) {
            let script = format!(
                "try{{localStorage.setItem('grindboard_overlay_widgets',{s});window.dispatchEvent(new CustomEvent('grindboard-tray-overlay-sync',{{detail:{cfg_json}}}));if(typeof BroadcastChannel!=='undefined'){{var c=new BroadcastChannel('grindboard-overlay-sync');c.postMessage({{type:'OVERLAY_CONFIG_UPDATED',config:{cfg_json}}});c.close();}}}}catch(e){{}}",
                s = serde_json::to_string(&json_str).unwrap_or_else(|_| "\"{}\"".into()),
                cfg_json = json_str
            );
            let _ = main_win.eval(&script);
        }
    }
}

#[tauri::command]
async fn set_overlay_widgets(
    app: AppHandle,
    config: OverlayWidgetsConfig,
) -> Result<OverlayWidgetsConfig, String> {
    sync_overlay_windows(&app, config)
}

#[tauri::command]
fn get_overlay_widgets(app: AppHandle) -> OverlayWidgetsConfig {
    app.state::<OverlayManagerState>()
        .config
        .lock()
        .map(|g| *g)
        .unwrap_or_default()
}

#[tauri::command]
async fn reload_grindboard(app: AppHandle) -> Result<(), String> {
    win_wallpaper::DASHBOARD_READY.store(false, Ordering::SeqCst);
    win_wallpaper::DASHBOARD_READY_EXPLICIT.store(false, Ordering::SeqCst);
    win_wallpaper::OVERLAY_HAS_OPEN_MODALS.store(false, Ordering::SeqCst);
    close_all_overlay_windows(&app);
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "Main window not found".to_string())?;
    window.reload().map_err(|e| format!("Reload failed: {e}"))?;
    Ok(())
}

#[tauri::command]
async fn sign_out_grindboard(app: AppHandle, redirect_path: Option<String>) -> Result<(), String> {
    win_wallpaper::DASHBOARD_READY.store(false, Ordering::SeqCst);
    win_wallpaper::DASHBOARD_READY_EXPLICIT.store(false, Ordering::SeqCst);
    win_wallpaper::OVERLAY_HAS_OPEN_MODALS.store(false, Ordering::SeqCst);
    win_wallpaper::set_desktop_companion_rect_win32(0, 0, 0, 0);
    native_alarm_audio::stop_alarm(&app);
    close_all_overlay_windows(&app);
    let target = redirect_path
        .filter(|s| s.starts_with('/'))
        .unwrap_or_else(|| "/".to_string());
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "Main window not found".to_string())?;
    let target_json = serde_json::to_string(&target).unwrap_or_else(|_| "\"/\"".into());
    let script = format!(
        "try{{var t={target_json};if((window.location.pathname+window.location.search)===t){{window.location.reload();}}else{{window.location.replace(t);}}}}catch(e){{window.location.href='/';}}"
    );
    window.eval(&script).map_err(|e| format!("Sign-out redirect failed: {e}"))?;
    Ok(())
}

#[tauri::command]
fn play_alarm_sound(
    app: AppHandle,
    sound_url: String,
    volume: f32,
    loop_audio: Option<bool>,
    duration_ms: Option<u64>,
) -> Result<bool, String> {
    native_alarm_audio::play_alarm(
        &app,
        sound_url,
        volume,
        loop_audio.unwrap_or(false),
        duration_ms,
    )
}

#[tauri::command]
fn stop_alarm_sound(app: AppHandle) {
    native_alarm_audio::stop_alarm(&app);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            eprintln!("[SingleInstance] Secondary launch blocked; focusing existing instance.");
            let attached = app
                .state::<WallpaperModeState>()
                .attached
                .load(Ordering::Relaxed);
            let running = app
                .state::<WallpaperModeState>()
                .running
                .load(Ordering::Relaxed);
            if !attached {
                if let Some(main_win) = app.get_webview_window("main") {
                    let _ = main_win.unminimize();
                    let _ = main_win.show();
                    let _ = main_win.set_focus();
                }
            } else if !running {
                let _ = set_wallpaper_running(app, true);
            }
            let _ = reconcile_overlay_window(app, true);
            win_wallpaper::reassert_overlay_topmost(app, "single-instance");
        }))
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            None,
        ))
        .manage(InstallerPrefsState(Mutex::new(None)))
        .manage(native_alarm_audio::NativeAlarmState::default())
        .manage(WallpaperModeState {
            attached: AtomicBool::new(true),
            running: AtomicBool::new(true),
            transitioning: AtomicBool::new(false),
            interactive: AtomicBool::new(true),
            wallpaper_tray_item: Mutex::new(None),
        })
        .manage(OverlayManagerState {
            config: Mutex::new(OverlayWidgetsConfig::default()),
            last_active: Mutex::new(OverlayWidgetsConfig {
                top_pill: true,
                companion: true,
                quick_toggles: false,
            }),
            tray_item: Mutex::new(None),
            companion_tray_item: Mutex::new(None),
        })
        .invoke_handler(tauri::generate_handler![
            toggle_wallpaper_mode,
            reload_grindboard,
            sign_out_grindboard,
            set_overlay_widgets,
            get_overlay_widgets,
            update_overlay_layout,
            set_overlay_dashboard_ready,
            set_overlay_modals_open,
            consume_installer_prefs,
            get_primary_work_area_bounds,
            set_overlay_focusable,
            set_desktop_companion_rect,
            set_file_dialog_active,
            set_overlay_drag_lock,
            play_alarm_sound,
            stop_alarm_sound,
            show_idle_overlay,
            reveal_idle_overlay,
            hide_idle_overlay,
            open_admin_window,
            close_admin_window,
            open_external_url,
            set_window_pinned,
            set_sleep_power_save,
            get_hide_desktop_icons,
            set_hide_desktop_icons,
        ])
        .setup(|app| {
            let app_handle = app.handle();
            let target_url = resolve_target_url(app);
            let data_dir = resolve_webview_data_dir(app);
            let (mon_x, mon_y, mon_w, mon_h) = get_primary_monitor_rect(app_handle);

            let pending_installer_prefs = load_and_mark_unapplied_installer_prefs(app_handle);
            let want_wallpaper_mode = pending_installer_prefs
                .map(|p| p.wallpaper_mode)
                .unwrap_or(true);

            let autostart_marker_name = if cfg!(debug_assertions) {
                ".autostart_v1_dev_initialized"
            } else {
                ".autostart_v1_release_initialized"
            };
            let autostart_marker = data_dir.join(autostart_marker_name);

            let current_exe = std::env::current_exe().ok();
            if let Some(prefs) = pending_installer_prefs {
                let init_overlay = OverlayWidgetsConfig {
                    top_pill: prefs.overlay_widgets,
                    companion: prefs.overlay_widgets,
                    quick_toggles: false,
                };
                persist_overlay_config(app_handle, &init_overlay);
                if prefs.auto_start {
                    let _ = app.autolaunch().enable();
                } else {
                    let _ = app.autolaunch().disable();
                }
                deduplicate_windows_autostart(current_exe.as_deref(), prefs.auto_start);
                let _ = atomic_write_bytes(&autostart_marker, b"1");
                if let Ok(mut guard) = app.state::<InstallerPrefsState>().0.lock() {
                    *guard = Some(prefs);
                }
            }

            let main_window = WebviewWindowBuilder::new(
                app,
                "main",
                WebviewUrl::External(target_url),
            )
            .title("GrindBoard Wallpaper")
            .decorations(false)
            .resizable(false)
            .shadow(false)
            .skip_taskbar(want_wallpaper_mode)
            .focused(!want_wallpaper_mode)
            .visible(true)
            .data_directory(data_dir.clone())
            .additional_browser_args(WEBVIEW_BROWSER_ARGS)
            .initialization_script(NO_CONTEXTMENU_SCRIPT)
            .build()?;

            win_wallpaper::configure_webview_defaults(&main_window, false);

            let _ = main_window.set_position(PhysicalPosition::new(mon_x, mon_y));
            let _ = main_window.set_size(PhysicalSize::new(mon_w as u32, mon_h as u32));

            let wallpaper_attached = if want_wallpaper_mode {
                match win_wallpaper::attach_window_to_workerw(app_handle, &main_window) {
                    Ok(()) => true,
                    Err(err) => {
                        eprintln!("WorkerW attach skipped/fallback: {err}");
                        false
                    }
                }
            } else {
                false
            };
            let initial_running = wallpaper_attached || !want_wallpaper_mode;
            {
                let wm_state = app.state::<WallpaperModeState>();
                wm_state.attached.store(wallpaper_attached, Ordering::SeqCst);
                wm_state.running.store(initial_running, Ordering::SeqCst);
            }
            win_wallpaper::WALLPAPER_ATTACHED_FLAG.store(wallpaper_attached, Ordering::SeqCst);

            // Determine initial desktop vs app focus state BEFORE spawning overlay window
            win_wallpaper::init_initial_plain_desktop(app_handle);

            // Load persisted overlay preferences, but wait until main dashboard logs in & finishes LoadingScreen before spawning overlay
            let saved_overlay_cfg = load_saved_overlay_config(app_handle);
            {
                let ov_state = app.state::<OverlayManagerState>();
                if let Ok(mut cfg_guard) = ov_state.config.lock() {
                    *cfg_guard = saved_overlay_cfg;
                }
                if saved_overlay_cfg.any_enabled() {
                    if let Ok(mut last_guard) = ov_state.last_active.lock() {
                        *last_guard = saved_overlay_cfg;
                    }
                }
            }

            win_wallpaper::install_desktop_input_hook(app_handle);
            win_wallpaper::install_foreground_watcher(app_handle);

            // Enable Start with Windows by default on first run (unless installer-prefs already initialized it)
            if !autostart_marker.exists() {
                if app.autolaunch().enable().is_ok() {
                    let _ = atomic_write_bytes(&autostart_marker, b"1");
                }
            }
            let autostart_enabled = app.autolaunch().is_enabled().unwrap_or(false);
            deduplicate_windows_autostart(current_exe.as_deref(), autostart_enabled);

            let wallpaper_run_item = MenuItemBuilder::with_id(
                "toggle_wallpaper_run",
                if initial_running { "Stop Wallpaper" } else { "Run Wallpaper" },
            )
            .build(app)?;

            let open_settings_item = MenuItemBuilder::with_id(
                "open_settings",
                "Open Dashboard / Settings",
            )
            .build(app)?;

            let companion_visibility_item = MenuItemBuilder::with_id(
                "toggle_companion_visibility",
                if saved_overlay_cfg.companion { "Hide Companion" } else { "Show Companion" },
            )
            .build(app)?;

            let floating_widgets_item: CheckMenuItem<tauri::Wry> = CheckMenuItemBuilder::with_id(
                "toggle_floating_widgets",
                "Toggle Floating Widgets",
            )
            .checked(saved_overlay_cfg.any_enabled())
            .build(app)?;

            {
                let wm_state = app.state::<WallpaperModeState>();
                if let Ok(mut g) = wm_state.wallpaper_tray_item.lock() {
                    *g = Some(wallpaper_run_item.clone());
                };
            }
            {
                let ov_state = app.state::<OverlayManagerState>();
                if let Ok(mut tray_guard) = ov_state.tray_item.lock() {
                    *tray_guard = Some(floating_widgets_item.clone());
                }
                if let Ok(mut comp_guard) = ov_state.companion_tray_item.lock() {
                    *comp_guard = Some(companion_visibility_item.clone());
                };
            }

            let interactive_item: CheckMenuItem<tauri::Wry> = CheckMenuItemBuilder::with_id(
                "toggle_interactive",
                "Interactive Desktop Input (Alt = Desktop)",
            )
            .checked(true)
            .build(app)?;

            let autostart_item: CheckMenuItem<tauri::Wry> = CheckMenuItemBuilder::with_id(
                "toggle_autostart",
                "Launch on Startup",
            )
            .checked(autostart_enabled)
            .build(app)?;

            let initial_hide_icons = load_desktop_icons_state();
            let hide_icons_item: CheckMenuItem<tauri::Wry> = CheckMenuItemBuilder::with_id(
                "toggle_hide_icons",
                "Hide Windows Desktop Icons",
            )
            .checked(initial_hide_icons.enabled)
            .build(app)?;

            app.manage(DesktopIconsManagerState {
                disk: Mutex::new(initial_hide_icons),
                tray_item: Mutex::new(Some(hide_icons_item.clone())),
            });
            // Apply saved preference or crash-recover icons left hidden when disabled
            if initial_hide_icons.enabled {
                let _ = apply_desktop_icons_visibility(app.handle(), true);
            } else if initial_hide_icons.icons_hidden_by_grindboard {
                restore_desktop_icons_on_exit(app.handle());
            }

            let reload_item = MenuItemBuilder::with_id("reload", "Reload Wallpaper").build(app)?;
            let quit_item = MenuItemBuilder::with_id("quit", "Quit").build(app)?;

            let tray_menu = MenuBuilder::new(app)
                .item(&wallpaper_run_item)
                .separator()
                .item(&open_settings_item)
                .item(&companion_visibility_item)
                .item(&floating_widgets_item)
                .item(&hide_icons_item)
                .item(&interactive_item)
                .item(&reload_item)
                .item(&autostart_item)
                .separator()
                .item(&quit_item)
                .build()?;

            let tray_icon = Image::from_bytes(include_bytes!("../icons/icon.png"))
                .or_else(|_| {
                    app.default_window_icon()
                        .cloned()
                        .ok_or_else(|| tauri::Error::AssetNotFound("icons/icon.png".into()))
                })?;

            let floating_item_handle = floating_widgets_item.clone();
            let interactive_item_handle = interactive_item.clone();
            let autostart_item_handle = autostart_item.clone();

            if !TRAY_CREATED.swap(true, Ordering::SeqCst) {
            let _tray = TrayIconBuilder::with_id("grindboard-tray")
                .icon(tray_icon)
                .tooltip("GrindBoard Wallpaper")
                .menu(&tray_menu)
                .show_menu_on_left_click(false)
                .on_menu_event(move |app, event| match event.id().as_ref() {
                    "toggle_wallpaper_run" => {
                        let currently_running = app
                            .state::<WallpaperModeState>()
                            .running
                            .load(Ordering::SeqCst);
                        let _ = set_wallpaper_running(app, !currently_running);
                    }
                    "open_settings" => {
                        let ready = win_wallpaper::DASHBOARD_READY.load(Ordering::Relaxed);
                        if !ready {
                            if let Some(main_win) = app.get_webview_window("main") {
                                let _ = apply_wallpaper_mode(app, false);
                                let _ = main_win.show();
                                let _ = main_win.set_focus();
                            }
                            return;
                        }
                        if let Some(main_win) = app.get_webview_window("main") {
                            let _ = main_win.eval(
                                "try{window.dispatchEvent(new CustomEvent('grindboard-tray-open-settings'));}catch(e){}",
                            );
                        }
                        win_wallpaper::OVERLAY_HAS_OPEN_MODALS.store(true, Ordering::SeqCst);
                        let app_owned = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let _ = reconcile_overlay_window(&app_owned, false);
                            if let Some(ov_win) = app_owned.get_webview_window(OVERLAY_WINDOW_LABEL) {
                                let _ = ov_win.eval(
                                    "try{if(typeof BroadcastChannel!=='undefined'){var c=new BroadcastChannel('grindboard-overlay-sync');c.postMessage({type:'OPEN_SETTINGS'});c.close();}}catch(e){}",
                                );
                                win_wallpaper::set_overlay_focusable_win32(&ov_win, true);
                            }
                        });
                    }
                    "toggle_companion_visibility" => {
                        let ov_state = app.state::<OverlayManagerState>();
                        let mut next_cfg = ov_state.config.lock().map(|g| *g).unwrap_or_default();
                        next_cfg.companion = !next_cfg.companion;
                        let app_owned = app.clone();
                        let item_owned = floating_item_handle.clone();
                        tauri::async_runtime::spawn(async move {
                            if sync_overlay_windows(&app_owned, next_cfg).is_ok() {
                                let _ = item_owned.set_checked(next_cfg.any_enabled());
                                notify_main_overlay_config(&app_owned, next_cfg);
                            }
                        });
                    }
                    "toggle_floating_widgets" => {
                        let ov_state = app.state::<OverlayManagerState>();
                        let cur_cfg = ov_state.config.lock().map(|g| *g).unwrap_or_default();
                        let next_cfg = if cur_cfg.any_enabled() {
                            OverlayWidgetsConfig::default()
                        } else {
                            let fallback = ov_state
                                .last_active
                                .lock()
                                .map(|g| *g)
                                .unwrap_or(OverlayWidgetsConfig {
                                    top_pill: true,
                                    companion: true,
                                    quick_toggles: false,
                                });
                            if fallback.any_enabled() {
                                fallback
                            } else {
                                OverlayWidgetsConfig {
                                    top_pill: true,
                                    companion: true,
                                    quick_toggles: false,
                                }
                            }
                        };
                        let app_owned = app.clone();
                        let item_owned = floating_item_handle.clone();
                        tauri::async_runtime::spawn(async move {
                            if sync_overlay_windows(&app_owned, next_cfg).is_ok() {
                                let _ = item_owned.set_checked(next_cfg.any_enabled());
                                notify_main_overlay_config(&app_owned, next_cfg);
                            }
                        });
                    }
                    "toggle_interactive" => {
                        let wm_state = app.state::<WallpaperModeState>();
                        let next = !wm_state.interactive.load(Ordering::SeqCst);
                        wm_state.interactive.store(next, Ordering::SeqCst);
                        win_wallpaper::WALLPAPER_INTERACTIVE_FLAG.store(next, Ordering::SeqCst);
                        let _ = interactive_item_handle.set_checked(next);
                    }
                    "toggle_autostart" => {
                        let autolaunch = app.autolaunch();
                        let is_enabled = autolaunch.is_enabled().unwrap_or(false);
                        let res = if is_enabled {
                            autolaunch.disable()
                        } else {
                            autolaunch.enable()
                        };
                        let exe_now = std::env::current_exe().ok();
                        if res.is_ok() {
                            deduplicate_windows_autostart(exe_now.as_deref(), !is_enabled);
                            let _ = autostart_item_handle.set_checked(!is_enabled);
                        } else {
                            deduplicate_windows_autostart(exe_now.as_deref(), is_enabled);
                            let _ = autostart_item_handle.set_checked(is_enabled);
                        }
                    }
                    "toggle_hide_icons" => {
                        let currently_enabled = app
                            .try_state::<DesktopIconsManagerState>()
                            .and_then(|s| s.disk.lock().ok().map(|g| g.enabled))
                            .unwrap_or(false);
                        let _ = apply_desktop_icons_visibility(app, !currently_enabled);
                    }
                    "reload" => {
                        let _ = set_wallpaper_running(app, true);
                        let app_owned = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let _ = reload_grindboard(app_owned).await;
                        });
                    }
                    "quit" => {
                        restore_desktop_icons_on_exit(app);
                        native_alarm_audio::stop_alarm(app);
                        close_all_overlay_windows(app);
                        if let Some(main_win) = app.get_webview_window("main") {
                            let _ = main_win.close();
                        }
                        app.exit(0);
                    }
                    _ => {}
                })
                .build(app)?;
            }

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building GrindBoard Wallpaper application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            restore_desktop_icons_on_exit(app_handle);
            native_alarm_audio::stop_alarm(app_handle);
            close_all_overlay_windows(app_handle);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::native_alarm_audio;
    use rodio::Decoder;
    use std::io::Cursor;

    #[test]
    fn bundled_ringtones_decode_with_rodio() {
        let urls = [
            "/ringtones/narutoBGM.mp3",
            "/ringtones/Fight Song.mp3",
            "/ringtones/Heart broken.mp3",
            "/ringtones/Moneyheist.mp3",
            "/ringtones/On My Way.mp3",
            "/ringtones/Unstoppable.mp3",
            "/ringtones/alarm.mp3",
        ];
        let mut failures = Vec::new();
        for url in urls {
            let bytes = native_alarm_audio::resolve_audio_bytes_for_test(url)
                .unwrap_or_else(|e| panic!("Missing ringtone for {url}: {e}"));
            let res = std::panic::catch_unwind(|| Decoder::new(Cursor::new(bytes)));
            match res {
                Ok(Ok(_)) => {}
                Ok(Err(err)) => failures.push(format!("{url}: {err:?}")),
                Err(_) => failures.push(format!("{url}: panicked in rodio")),
            }
        }
        assert!(failures.is_empty(), "rodio failures:\n{}", failures.join("\n"));
    }
}
