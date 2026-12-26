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
const NOTES_WINDOW_LABEL: &str = "notes";
const APP_LIMIT_WINDOW_LABEL: &str = "app-limit";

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

fn grindboard_app_dir() -> Option<PathBuf> {
    Some(local_app_data_base_dir()?.join("GrindBoardWallpaper"))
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

    pub fn set_alarm_volume(app: &AppHandle, volume: f32) {
        let clamped = if volume.is_nan() { 1.0 } else { volume.clamp(0.0, 1.0) };
        if let Some(state) = app.try_state::<NativeAlarmState>() {
            if let Ok(guard) = state.active_sink.lock() {
                if let Some(sink) = guard.as_ref() {
                    sink.set_volume(clamped);
                }
            }
        }
    }

    pub fn stop_alarm_with_reason(app: &AppHandle, _reason: &str) {
        if let Some(state) = app.try_state::<NativeAlarmState>() {
            state.generation.fetch_add(1, Ordering::SeqCst);
            if let Ok(mut guard) = state.active_sink.lock() {
                if let Some(sink) = guard.take() {
                    sink.stop();
                }
            }
        }
    }

    pub fn stop_alarm(app: &AppHandle) {
        stop_alarm_with_reason(app, "rust");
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
        let clamped_vol = scaled.clamp(0.0, 1.0);

        let state = app.state::<NativeAlarmState>();
        let my_gen = state.generation.fetch_add(1, Ordering::SeqCst) + 1;
        if let Ok(mut guard) = state.active_sink.lock() {
            if let Some(prev) = guard.take() {
                prev.stop();
            }
        }
        if clamped_vol <= 0.0001 {
            return Ok(true);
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
            let mut empty_retries: u32 = 0;
            loop {
                if gen_ref.load(Ordering::SeqCst) != my_gen {
                    break;
                }
                if sink_arc.empty() {
                    if loop_audio && empty_retries < 5 {
                        if let Ok(Ok(redecoded)) = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                            Decoder::new(Cursor::new(bytes_slice.clone()))
                        })) {
                            empty_retries += 1;
                            sink_arc.append(redecoded.repeat_infinite());
                            std::thread::sleep(Duration::from_millis(80));
                            continue;
                        }
                    }
                    break;
                }
                empty_retries = 0;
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

fn resolve_notes_url(app: &AppHandle) -> tauri::Url {
    let base = resolve_target_url_handle(app);
    base.join("notes").unwrap_or_else(|_| {
        format!("{}/notes", base.as_str().trim_end_matches('/'))
            .parse()
            .expect("valid notes URL")
    })
}

fn resolve_app_limit_url(app: &AppHandle) -> tauri::Url {
    let base = resolve_target_url_handle(app);
    base.join("app-limit").unwrap_or_else(|_| {
        format!("{}/app-limit", base.as_str().trim_end_matches('/'))
            .parse()
            .expect("valid app-limit URL")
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
        CombineRgn, CreateRectRgn, DeleteObject, InvalidateRect, ScreenToClient,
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
        GW_HWNDPREV, GW_OWNER, HWND_TOP, HWND_TOPMOST, KBDLLHOOKSTRUCT, LLKHF_ALTDOWN,
        LLKHF_EXTENDED, LLKHF_UP, MSG, MSLLHOOKSTRUCT, SMTO_NORMAL, STYLESTRUCT, SWP_FRAMECHANGED,
        SWP_HIDEWINDOW, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW,
        SW_HIDE, SW_SHOW, SW_SHOWNA, WH_KEYBOARD_LL, WH_MOUSE_LL, WM_ERASEBKGND, WM_LBUTTONDOWN,
        WM_LBUTTONUP, WM_MBUTTONDOWN, WM_MBUTTONUP, WM_MOUSEHWHEEL, WM_MOUSEMOVE, WM_MOUSEWHEEL,
        WM_NCACTIVATE, WM_NCCALCSIZE, WM_NCDESTROY, WM_NCPAINT, WM_RBUTTONDOWN, WM_RBUTTONUP,
        WM_SETFOCUS, WM_STYLECHANGING, WS_BORDER, WS_CAPTION, WS_CHILD, WS_CLIPCHILDREN, WS_CLIPSIBLINGS,
        WS_DLGFRAME, WS_EX_APPWINDOW, WS_EX_CLIENTEDGE, WS_EX_DLGMODALFRAME, WS_EX_NOACTIVATE,
        WS_EX_STATICEDGE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_EX_WINDOWEDGE,
        WS_MAXIMIZEBOX, WS_MINIMIZEBOX, WS_OVERLAPPEDWINDOW, WS_POPUP, WS_SYSMENU, WS_THICKFRAME,
        WS_VISIBLE,
    };

    static HOOK_APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();
    static WATCHER_STARTED: AtomicBool = AtomicBool::new(false);
    pub(crate) static MAIN_HWND_RAW: AtomicIsize = AtomicIsize::new(0);
    static RENDER_HWND_RAW: AtomicIsize = AtomicIsize::new(0);
    static PROGMAN_HWND_RAW: AtomicIsize = AtomicIsize::new(0);
    static OVERLAY_HWND_RAW: AtomicIsize = AtomicIsize::new(0);
    pub static IDLE_OVERLAY_HWND_RAW: AtomicIsize = AtomicIsize::new(0);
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
    pub static SLEEP_POWER_SAVE_ACTIVE: AtomicBool = AtomicBool::new(false);
    pub static OVERLAY_HAS_VALID_RECTS: AtomicBool = AtomicBool::new(false);
    pub static PLAIN_DESKTOP_ACTIVE: AtomicBool = AtomicBool::new(false);
    pub static FILE_DIALOG_ACTIVE: AtomicBool = AtomicBool::new(false);
    pub static WALLPAPER_ATTACHED_FLAG: AtomicBool = AtomicBool::new(false);
    pub static WALLPAPER_INTERACTIVE_FLAG: AtomicBool = AtomicBool::new(true);
    pub static WALLPAPER_OCCLUDED_FLAG: AtomicBool = AtomicBool::new(false);
    pub static DESKTOP_ICONS_HIDDEN_FLAG: AtomicBool = AtomicBool::new(false);
    static OVERLAY_INTERACTIVE_RECTS: OnceLock<Mutex<Vec<OverlayInteractiveRect>>> =
        OnceLock::new();
    static DESKTOP_COMPANION_RECT: OnceLock<Mutex<Option<OverlayInteractiveRect>>> =
        OnceLock::new();
    static DESKTOP_WIDGET_RECTS: OnceLock<Mutex<Vec<OverlayInteractiveRect>>> =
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
                // When making the overlay interactive again, flush frame/hit-test state immediately
                // so clicks don't stall until switching to desktop and back.
                if !want_transparent {
                    let _ = SetWindowPos(
                        ov_hwnd,
                        Some(HWND_TOPMOST),
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
                    );
                }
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

    fn desktop_widget_rects_store() -> &'static Mutex<Vec<OverlayInteractiveRect>> {
        DESKTOP_WIDGET_RECTS.get_or_init(|| Mutex::new(Vec::new()))
    }

    pub fn set_desktop_widget_rects_win32(rects: Vec<OverlayInteractiveRect>) {
        if let Ok(mut guard) = desktop_widget_rects_store().lock() {
            *guard = rects;
        }
    }

    fn point_in_desktop_widget_rect(pt: POINT) -> bool {
        let Ok(guard) = desktop_widget_rects_store().try_lock() else {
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

    fn is_windows_shell_flyout(hwnd: HWND) -> bool {
        if hwnd.is_invalid() {
            return false;
        }
        let cls = get_window_class(hwnd);
        matches!(
            cls.as_str(),
            "ControlCenterWindow"
                | "Windows.UI.Core.CoreWindow"
                | "XamlExplorerHostIslandWindow"
                | "Xaml_WindowedPopupClass"
                | "NotifyIconOverflowWindow"
                | "TopLevelWindowForOverflowXamlIsland"
                | "Shell_InputSwitchTopLevelWindow"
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

        // Sleep-mode desktop control routing: route clicks on control pills to Window B (controls HWND),
        // pass empty wallpaper & other apps straight through untouched!
        if SLEEP_POWER_SAVE_ACTIVE.load(Ordering::Relaxed) {
            let ctrl_raw = crate::native_sleep::NATIVE_CONTROLS_HWND.load(Ordering::Relaxed);
            let sleep_raw = if ctrl_raw != 0 {
                ctrl_raw
            } else {
                crate::native_sleep::NATIVE_SLEEP_HWND.load(Ordering::Relaxed)
            };
            if sleep_raw != 0 {
                let sleep_hwnd = HWND(sleep_raw as *mut std::ffi::c_void);
                let wall_raw = crate::native_sleep::NATIVE_SLEEP_HWND.load(Ordering::Relaxed);
                let wall_hwnd = HWND(wall_raw as *mut std::ffi::c_void);
                if IsWindow(Some(sleep_hwnd)).as_bool() {
                    let hovered = WindowFromPoint(ms.pt);
                    let on_desktop_or_sleep = hovered == sleep_hwnd
                        || (wall_raw != 0 && hovered == wall_hwnd)
                        || is_desktop_shell_window(hovered)
                        || IsChild(sleep_hwnd, hovered).as_bool();
                    let dragging = crate::native_sleep::SLEEP_DRAGGING.load(Ordering::Relaxed);
                    let packed = ((ms.pt.x as i16 as u16) as usize)
                        | (((ms.pt.y as i16 as u16) as usize) << 16);
                    if msg == WM_MOUSEMOVE && (on_desktop_or_sleep || dragging) {
                        let _ = PostMessageW(
                            Some(sleep_hwnd),
                            crate::native_sleep::WM_APP_SLEEP_MOVE,
                            WPARAM(0),
                            LPARAM(packed as isize),
                        );
                        return CallNextHookEx(None, code, wparam, lparam);
                    } else if msg == WM_LBUTTONDOWN && on_desktop_or_sleep {
                        if crate::native_sleep::point_in_any_control(ms.pt.x, ms.pt.y) {
                            let _ = PostMessageW(
                                Some(sleep_hwnd),
                                crate::native_sleep::WM_APP_SLEEP_DOWN,
                                WPARAM(0),
                                LPARAM(packed as isize),
                            );
                            return LRESULT(1);
                        }
                    } else if msg == WM_LBUTTONUP && dragging {
                        let _ = PostMessageW(
                            Some(sleep_hwnd),
                            crate::native_sleep::WM_APP_SLEEP_UP,
                            WPARAM(0),
                            LPARAM(packed as isize),
                        );
                        return LRESULT(1);
                    }
                }
            }
            return CallNextHookEx(None, code, wparam, lparam);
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
        let shell_flyout_open = is_windows_shell_flyout(fg);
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

        let icons_hidden = DESKTOP_ICONS_HIDDEN_FLAG.load(Ordering::Relaxed);
        let over_widget_or_companion =
            point_in_desktop_companion_rect(ms.pt) || point_in_desktop_widget_rect(ms.pt);
        // When Windows desktop icons are visible, ONLY intercept clicks over active GrindBoard
        // widgets/toggles/companion so empty desktop areas pass straight through to Explorer icons.
        // While dashboard is still booting (!DASHBOARD_READY), keep clicks active so startup UI is never locked out.
        // When Win+A Quick Settings, Start Menu, Notifications, or other Windows shell flyouts
        // are foreground, let empty-desktop clicks pass through to Explorer so the flyout dismisses naturally.
        let over_desktop = !is_alt_pressed()
            && !shell_flyout_open
            && inside_rect
            && is_desktop_shell_window(hovered)
            && hovered != main_hwnd
            && !IsChild(main_hwnd, hovered).as_bool()
            && (icons_hidden || over_widget_or_companion || !DASHBOARD_READY.load(Ordering::Relaxed));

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

        // Password typing inside zero-WebView WorkerW sleep screen (only when desktop focused)
        if SLEEP_POWER_SAVE_ACTIVE.load(Ordering::Relaxed) {
            if crate::native_sleep::SLEEP_PASSWORD_OPEN.load(Ordering::Relaxed) {
                        let sleep_raw = {
                            let c = crate::native_sleep::NATIVE_CONTROLS_HWND.load(Ordering::Relaxed);
                            if c != 0 {
                                c
                            } else {
                                crate::native_sleep::NATIVE_SLEEP_HWND.load(Ordering::Relaxed)
                            }
                        };
                        let wall_raw = crate::native_sleep::NATIVE_SLEEP_HWND.load(Ordering::Relaxed);
                        if sleep_raw != 0 {
                            let fg = GetForegroundWindow();
                            let sleep_hwnd = HWND(sleep_raw as *mut std::ffi::c_void);
                            let wall_match = wall_raw != 0 && fg == HWND(wall_raw as *mut std::ffi::c_void);
                            let pass_focused = crate::native_sleep::SLEEP_PASSWORD_FOCUSED.load(Ordering::Relaxed);
                            if fg == sleep_hwnd || wall_match || is_desktop_shell_window(fg) || (pass_focused && fg.is_invalid()) {
                        let kb = &*(lparam.0 as *const KBDLLHOOKSTRUCT);
                        let is_down = (kb.flags.0 & LLKHF_UP.0) == 0;
                        let injected = (kb.flags.0 & 0x12) != 0;
                        let mod_block = is_key_down(VK_LWIN.0)
                            || is_key_down(VK_RWIN.0)
                            || is_key_down(VK_CONTROL.0)
                            || is_alt_pressed();
                        if is_down && !injected && !mod_block {
                            let vk = kb.vkCode;
                            if vk == VK_BACK.0 as u32 || vk == VK_RETURN.0 as u32 || vk == VK_ESCAPE.0 as u32 {
                                let _ = PostMessageW(
                                    Some(sleep_hwnd),
                                    crate::native_sleep::WM_APP_SLEEP_KEY,
                                    WPARAM(vk as usize),
                                    LPARAM(0),
                                );
                                return LRESULT(1);
                            }
                            let shift = is_key_down(VK_SHIFT.0);
                            let caps = (GetKeyState(VK_CAPITAL.0 as i32) & 1) != 0;
                            if let Some(txt) = translate_vk_to_unicode(vk, kb.scanCode, shift, caps) {
                                for ch in txt.encode_utf16() {
                                    if ch >= 0x20 && ch != 0x7F {
                                        let _ = PostMessageW(
                                            Some(sleep_hwnd),
                                            crate::native_sleep::WM_APP_SLEEP_CHAR,
                                            WPARAM(ch as usize),
                                            LPARAM(0),
                                        );
                                    }
                                }
                                return LRESULT(1);
                            }
                        }
                    }
                }
            }
            return CallNextHookEx(None, code, wparam, lparam);
        }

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
        if let Ok(parent) = windows::Win32::UI::WindowsAndMessaging::GetParent(hwnd) {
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
        if SLEEP_POWER_SAVE_ACTIVE.load(Ordering::Relaxed)
            || FILE_DIALOG_ACTIVE.load(Ordering::Relaxed)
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
                    if !crate::IDLE_OVERLAY_SHOULD_SHOW.load(Ordering::Relaxed) {
                        let _ = ShowWindow(idle_hwnd, SW_HIDE);
                    } else {
                        ensure_hwnd_topmost(idle_hwnd, reason);
                    }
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
                                // Only re-parent/re-attach if explorer restarted or main actually lost WorkerW / visibility.
                                // Avoids churning a healthy Win11 24H2 WebView2 child window on brief >3s pauses.
                                let needs_reattach = explorer_restarted
                                    || main_win
                                        .hwnd()
                                        .ok()
                                        .map(|h| unsafe { main_needs_workerw_reattach(HWND(h.0 as *mut std::ffi::c_void)) })
                                        .unwrap_or(true);
                                if needs_reattach {
                                    crate::sleep_log(&format!("[main] reattaching to WorkerW ({reason})"));
                                    let _ = attach_window_to_workerw(&app_clone, &main_win);
                                } else if let Ok(raw) = main_win.hwnd() {
                                    unsafe {
                                        let _ = InvalidateRect(Some(HWND(raw.0 as *mut std::ffi::c_void)), None, false);
                                    }
                                }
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

                // Periodic main desktop health check (never leave stray unresponsive overlays if main dies/detaches)
                let health_due = if ov_active {
                    tick_count % 120 == 0 // ~2s
                } else {
                    tick_count % 6 == 0 // ~2.1s
                };
                if health_due && !SLEEP_POWER_SAVE_ACTIVE.load(Ordering::Relaxed) && !crate::APP_QUITTING.load(Ordering::Relaxed) {
                    let main_alive = !main_hwnd.is_invalid() && unsafe { IsWindow(Some(main_hwnd)).as_bool() };
                    let main_detached_or_hidden = if main_alive && attached {
                        unsafe { main_needs_workerw_reattach(main_hwnd) }
                    } else {
                        false
                    };
                    if !main_alive || main_detached_or_hidden {
                        let app_heal = app_handle.clone();
                        let _ = app_handle.run_on_main_thread(move || {
                            if SLEEP_POWER_SAVE_ACTIVE.load(Ordering::Relaxed) || crate::APP_QUITTING.load(Ordering::Relaxed) {
                                return;
                            }
                            if let Some(main_win) = app_heal.get_webview_window("main") {
                                if WALLPAPER_ATTACHED_FLAG.load(Ordering::Relaxed) {
                                    let needs = main_win
                                        .hwnd()
                                        .ok()
                                        .map(|h| unsafe { main_needs_workerw_reattach(HWND(h.0 as *mut std::ffi::c_void)) })
                                        .unwrap_or(true);
                                    if needs {
                                        crate::sleep_log("[main] detached or hidden from WorkerW; reattaching");
                                        let _ = attach_window_to_workerw(&app_heal, &main_win);
                                    }
                                }
                            } else {
                                // Main window truly disappeared while NOT sleeping: hide stray overlays immediately & recover
                                let was_ready = DASHBOARD_READY.swap(false, Ordering::SeqCst);
                                if was_ready {
                                    OVERLAY_HAS_OPEN_MODALS.store(false, Ordering::SeqCst);
                                    let _ = crate::reconcile_overlay_window(&app_heal, true);
                                    crate::sleep_log("[main] missing while not sleeping; cleared DASHBOARD_READY & hid stray overlay");
                                }
                                static LAST_RECOVER_MS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
                                let now_ms = std::time::SystemTime::now()
                                    .duration_since(std::time::UNIX_EPOCH)
                                    .map(|d| d.as_millis() as u64)
                                    .unwrap_or(0);
                                let prev_ms = LAST_RECOVER_MS.load(Ordering::Relaxed);
                                if now_ms.saturating_sub(prev_ms) > 15_000 {
                                    LAST_RECOVER_MS.store(now_ms, Ordering::SeqCst);
                                    crate::sleep_log("[main] auto-recreating missing main dashboard window");
                                    let app_rec = app_heal.clone();
                                    tauri::async_runtime::spawn(async move {
                                        crate::recreate_main_after_sleep(&app_rec, false);
                                    });
                                }
                            }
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

    pub(crate) fn spawn_and_find_workerw() -> Option<(HWND, HWND)> {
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

    unsafe fn main_needs_workerw_reattach(hwnd: HWND) -> bool {
        if hwnd.is_invalid() || !IsWindow(Some(hwnd)).as_bool() {
            return true;
        }
        if !IsWindowVisible(hwnd).as_bool() {
            return true;
        }
        match GetParent(hwnd) {
            Ok(parent) if !parent.is_invalid() => {
                let cls = get_window_class(parent);
                !matches!(cls.as_str(), "WorkerW" | "Progman")
            }
            _ => true,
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
            let _ = InvalidateRect(Some(hwnd), None, false);
        }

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
            // Prevent default window class brush from painting a white/blue strip behind transparent WebView2
            WM_ERASEBKGND => LRESULT(1),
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

    unsafe fn enforce_borderless_overlay_hwnd_opts(hwnd: HWND, disable_dwm_nc: bool) -> bool {
        if let Ok(parent) = windows::Win32::UI::WindowsAndMessaging::GetParent(hwnd) {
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

        if disable_dwm_nc {
            // Disable DWM non-client frame rendering so Windows never composites a glass/white backdrop inside SetWindowRgn
            let nc_policy = DWMNCRP_DISABLED.0;
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_NCRENDERING_POLICY,
                &nc_policy as *const _ as *const std::ffi::c_void,
                std::mem::size_of_val(&nc_policy) as u32,
            );
        }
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

    unsafe fn enforce_borderless_overlay_hwnd(hwnd: HWND) -> bool {
        enforce_borderless_overlay_hwnd_opts(hwnd, true)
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
                    let _ = SetWindowPos(hwnd, Some(HWND_TOPMOST), 0, 0, 0, 0, flags);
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
                    let _ = SetWindowPos(hwnd, Some(HWND_TOPMOST), 0, 0, 0, 0, flags);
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

    /// Keep overlay window permanently as an unowned static HWND_TOPMOST toolwindow.
    pub fn set_overlay_appwindow_style(window: &WebviewWindow, _as_app_window: bool) {
        if let Ok(raw_hwnd) = window.hwnd() {
            let hwnd = HWND(raw_hwnd.0 as *mut std::ffi::c_void);
            unsafe {
                use windows::Win32::UI::WindowsAndMessaging::GWLP_HWNDPARENT;
                let _ = SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, 0);
                let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
                let next_ex = (ex & !(WS_EX_APPWINDOW.0 as isize))
                    | (WS_EX_TOOLWINDOW.0 | WS_EX_NOACTIVATE.0) as isize;
                let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next_ex);
                let _ = window.set_skip_taskbar(true);
                let _ = SetWindowPos(
                    hwnd,
                    Some(HWND_TOPMOST),
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
                );
            }
        }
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
        _scale_factor: f64,
    ) {
        if let Ok(raw_hwnd) = window.hwnd() {
            let hwnd = HWND(raw_hwnd.0 as *mut std::ffi::c_void);
            IDLE_OVERLAY_HWND_RAW.store(hwnd.0 as isize, Ordering::SeqCst);
            unsafe {
                // Keep DWM enabled for true WebView2 DirectComposition per-pixel alpha corners
                // (DWMNCRP_DISABLED + SetWindowRgn on a focusable popup triggers a classic pale caption strip on click).
                let _ = enforce_borderless_overlay_hwnd_opts(hwnd, false);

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

                // Clear any previous GDI region so CSS rounded-[24px] renders cleanly via DirectComposition
                let _ = SetWindowRgn(hwnd, None, reveal_now);

                let w = size.0.max(1);
                let h = size.1.max(1);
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
    pub static SLEEP_POWER_SAVE_ACTIVE: AtomicBool = AtomicBool::new(false);
    pub static OVERLAY_HAS_VALID_RECTS: AtomicBool = AtomicBool::new(false);
    pub static PLAIN_DESKTOP_ACTIVE: AtomicBool = AtomicBool::new(false);
    pub static FILE_DIALOG_ACTIVE: AtomicBool = AtomicBool::new(false);
    pub static WALLPAPER_ATTACHED_FLAG: AtomicBool = AtomicBool::new(false);
    pub static WALLPAPER_INTERACTIVE_FLAG: AtomicBool = AtomicBool::new(true);
    pub static WALLPAPER_OCCLUDED_FLAG: AtomicBool = AtomicBool::new(false);
    pub static DESKTOP_ICONS_HIDDEN_FLAG: AtomicBool = AtomicBool::new(false);

    pub fn set_desktop_widget_rects_win32(_rects: Vec<OverlayInteractiveRect>) {}

    pub fn set_overlay_appwindow_style(_window: &WebviewWindow, _as_app_window: bool) {}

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
                let _ = item.set_text(if run { "Sleep Mode" } else { "Wake GrindBoard" });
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
            let _ = item.set_text("Sleep Mode");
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
fn find_desktop_icons_targets() -> Option<(windows::Win32::Foundation::HWND, Option<windows::Win32::Foundation::HWND>)> {
    use windows::core::w;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{EnumWindows, FindWindowExW, FindWindowW};
    use windows::core::BOOL;

    unsafe extern "system" fn find_defview_proc(top_hwnd: HWND, lparam: windows::Win32::Foundation::LPARAM) -> BOOL {
        if let Ok(dv) = FindWindowExW(Some(top_hwnd), None, w!("SHELLDLL_DefView"), None) {
            if !dv.0.is_null() {
                let out = lparam.0 as *mut HWND;
                if !out.is_null() {
                    *out = dv;
                }
                return BOOL(0);
            }
        }
        BOOL(1)
    }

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
            let _ = EnumWindows(
                Some(find_defview_proc),
                windows::Win32::Foundation::LPARAM(&mut def_view as *mut HWND as isize),
            );
        }
        if def_view.0.is_null() {
            return None;
        }
        let listview = FindWindowExW(Some(def_view), None, w!("SysListView32"), None)
            .ok()
            .filter(|h| !h.0.is_null());
        Some((def_view, listview))
    }
}

#[cfg(target_os = "windows")]
fn find_desktop_icons_target_hwnd() -> Option<windows::Win32::Foundation::HWND> {
    find_desktop_icons_targets().map(|(def_view, listview)| listview.unwrap_or(def_view))
}

fn apply_desktop_icons_visibility(app: &AppHandle, enabled: bool) -> DesktopIconsStateDisk {
    let mut state = app
        .try_state::<DesktopIconsManagerState>()
        .and_then(|s| s.disk.lock().ok().map(|g| *g))
        .unwrap_or_else(load_desktop_icons_state);

    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Graphics::Gdi::InvalidateRect;
        use windows::Win32::UI::WindowsAndMessaging::{IsWindowVisible, ShowWindow, SW_HIDE, SW_SHOW};
        if let Some((def_view, listview)) = find_desktop_icons_targets() {
            let primary_target = listview.unwrap_or(def_view);
            let before_visible = unsafe {
                IsWindowVisible(primary_target).as_bool() && IsWindowVisible(def_view).as_bool()
            };
            if enabled {
                if !state.icons_hidden_by_grindboard {
                    state.icons_were_visible = before_visible;
                    state.icons_hidden_by_grindboard = true;
                }
                state.enabled = true;
                // Persist crash-safe state BEFORE hiding icons
                save_desktop_icons_state(state);
                unsafe {
                    if let Some(lv) = listview {
                        let _ = ShowWindow(lv, SW_HIDE);
                    }
                    // Win11 24H2 fallback: also hide SHELLDLL_DefView if SysListView32 stayed visible
                    if let Some(lv) = listview {
                        if IsWindowVisible(lv).as_bool() {
                            let _ = ShowWindow(def_view, SW_HIDE);
                        }
                    } else {
                        let _ = ShowWindow(def_view, SW_HIDE);
                    }
                    let _ = InvalidateRect(Some(def_view), None, true);
                }
            } else {
                // Explicit user toggle to Show: always restore both SHELLDLL_DefView & SysListView32
                unsafe {
                    let _ = ShowWindow(def_view, SW_SHOW);
                    if let Some(lv) = listview {
                        let _ = ShowWindow(lv, SW_SHOW);
                    }
                    let _ = InvalidateRect(Some(def_view), None, true);
                }
                state.enabled = false;
                state.icons_hidden_by_grindboard = false;
                save_desktop_icons_state(state);
            }
            let after_visible = unsafe {
                IsWindowVisible(primary_target).as_bool() && IsWindowVisible(def_view).as_bool()
            };
            eprintln!(
                "[icons] apply enabled={enabled} def_view={:?} lv={:?} visible={before_visible}->{after_visible}",
                def_view.0,
                listview.map(|h| h.0)
            );
        } else {
            eprintln!("[icons] target SHELLDLL_DefView/SysListView32 not found (enabled={enabled})");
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
    win_wallpaper::DESKTOP_ICONS_HIDDEN_FLAG.store(state.enabled, Ordering::SeqCst);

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
    win_wallpaper::DESKTOP_ICONS_HIDDEN_FLAG.store(false, Ordering::SeqCst);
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
    IDLE_OVERLAY_SHOULD_SHOW.store(false, Ordering::SeqCst);
    IDLE_OVERLAY_GEN.fetch_add(1, Ordering::SeqCst);
    close_single_overlay_window(app);
    win_wallpaper::clear_idle_overlay_tracking();
    if let Some(idle_win) = app.get_webview_window(IDLE_OVERLAY_WINDOW_LABEL) {
        let _ = idle_win.hide();
        let _ = idle_win.destroy();
    }
}

fn ensure_idle_overlay_window(app: &AppHandle, show_now: bool) -> Result<(), String> {
    if !win_wallpaper::DASHBOARD_READY.load(Ordering::Relaxed)
        || win_wallpaper::SLEEP_POWER_SAVE_ACTIVE.load(Ordering::Relaxed)
    {
        return Ok(());
    }
    static BUILDING: AtomicBool = AtomicBool::new(false);

    let (mon_x, mon_y, mon_w, mon_h) = get_primary_monitor_rect(app);
    let scale = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| m.scale_factor())
        .unwrap_or(1.0);
    let logical_w = 430.0_f64;
    let logical_h = 360.0_f64;
    let phys_w = ((logical_w * scale).round() as i32).min(mon_w.max(320));
    let phys_h = ((logical_h * scale).round() as i32).min(mon_h.max(240));
    let pos_x = mon_x + ((mon_w - phys_w) / 2);
    let pos_y = mon_y + ((mon_h - phys_h) / 2);

    let my_gen = IDLE_OVERLAY_GEN.load(Ordering::SeqCst);
    let effective_show = show_now && IDLE_OVERLAY_SHOULD_SHOW.load(Ordering::Relaxed);

    if let Some(existing) = app.get_webview_window(IDLE_OVERLAY_WINDOW_LABEL) {
        let still_want = effective_show
            && IDLE_OVERLAY_SHOULD_SHOW.load(Ordering::Relaxed)
            && IDLE_OVERLAY_GEN.load(Ordering::SeqCst) == my_gen;
        win_wallpaper::apply_idle_overlay_win32_styles(
            &existing,
            (pos_x, pos_y),
            (phys_w, phys_h),
            still_want,
            scale,
        );
        return Ok(());
    }

    if BUILDING.swap(true, Ordering::SeqCst) {
        return Ok(());
    }
    struct BuildingGuard;
    impl Drop for BuildingGuard {
        fn drop(&mut self) {
            BUILDING.store(false, Ordering::SeqCst);
        }
    }
    let _building_guard = BuildingGuard;

    let url = resolve_idle_overlay_url(app);
    let data_dir = resolve_webview_data_dir_handle(app);

    let win = WebviewWindowBuilder::new(app, IDLE_OVERLAY_WINDOW_LABEL, WebviewUrl::External(url))
        .title("")
        .decorations(false)
        .transparent(true)
        .background_color(Color(0, 0, 0, 0))
        .always_on_top(true)
        .skip_taskbar(true)
        .shadow(false)
        .resizable(false)
        .focused(false)
        .visible(show_now)
        .inner_size(logical_w, logical_h)
        .data_directory(data_dir)
        .additional_browser_args(WEBVIEW_BROWSER_ARGS)
        .initialization_script(OVERLAY_INIT_SCRIPT)
        .build()
        .map_err(|e| format!("Failed creating idle overlay window: {e}"))?;

    let still_want = effective_show
        && IDLE_OVERLAY_SHOULD_SHOW.load(Ordering::Relaxed)
        && IDLE_OVERLAY_GEN.load(Ordering::SeqCst) == my_gen;
    win_wallpaper::configure_webview_defaults(&win, true);
    win_wallpaper::apply_idle_overlay_win32_styles(
        &win,
        (pos_x, pos_y),
        (phys_w, phys_h),
        still_want,
        scale,
    );

    Ok(())
}

static IDLE_OVERLAY_SHOULD_SHOW: AtomicBool = AtomicBool::new(false);
static IDLE_OVERLAY_GEN: AtomicU64 = AtomicU64::new(0);

#[tauri::command]
async fn show_idle_overlay(app: AppHandle) -> Result<(), String> {
    IDLE_OVERLAY_SHOULD_SHOW.store(true, Ordering::SeqCst);
    IDLE_OVERLAY_GEN.fetch_add(1, Ordering::SeqCst);
    ensure_idle_overlay_window(&app, true)
}

#[tauri::command]
async fn reveal_idle_overlay(app: AppHandle) -> Result<(), String> {
    if !win_wallpaper::DASHBOARD_READY.load(Ordering::Relaxed)
        || !IDLE_OVERLAY_SHOULD_SHOW.load(Ordering::Relaxed)
    {
        return Ok(());
    }
    let my_gen = IDLE_OVERLAY_GEN.load(Ordering::SeqCst);
    let (mon_x, mon_y, mon_w, mon_h) = get_primary_monitor_rect(&app);
    let scale = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| m.scale_factor())
        .unwrap_or(1.0);
    let phys_w = ((430.0_f64 * scale).round() as i32).min(mon_w.max(320));
    let phys_h = ((360.0_f64 * scale).round() as i32).min(mon_h.max(240));
    let pos_x = mon_x + ((mon_w - phys_w) / 2);
    let pos_y = mon_y + ((mon_h - phys_h) / 2);

    let app_clone = app.clone();
    let _ = app.run_on_main_thread(move || {
        // Abort if hide_idle_overlay ran while this reveal was queued on the main thread
        if !IDLE_OVERLAY_SHOULD_SHOW.load(Ordering::Relaxed)
            || IDLE_OVERLAY_GEN.load(Ordering::SeqCst) != my_gen
        {
            return;
        }
        if let Some(existing) = app_clone.get_webview_window(IDLE_OVERLAY_WINDOW_LABEL) {
            win_wallpaper::apply_idle_overlay_win32_styles(
                &existing,
                (pos_x, pos_y),
                (phys_w, phys_h),
                true,
                scale,
            );
            return;
        }
        #[cfg(target_os = "windows")]
        {
            let raw = win_wallpaper::IDLE_OVERLAY_HWND_RAW.load(Ordering::Relaxed);
            if raw != 0 {
                use windows::Win32::Foundation::HWND;
                use windows::Win32::UI::WindowsAndMessaging::{
                    IsWindow, SetWindowPos, ShowWindow, HWND_TOPMOST, SWP_FRAMECHANGED,
                    SWP_NOACTIVATE, SWP_SHOWWINDOW, SW_SHOWNA,
                };
                let hwnd = HWND(raw as *mut std::ffi::c_void);
                unsafe {
                    if IsWindow(Some(hwnd)).as_bool() {
                        let _ = SetWindowPos(
                            hwnd,
                            Some(HWND_TOPMOST),
                            pos_x,
                            pos_y,
                            phys_w,
                            phys_h,
                            SWP_SHOWWINDOW | SWP_NOACTIVATE | SWP_FRAMECHANGED,
                        );
                        let _ = ShowWindow(hwnd, SW_SHOWNA);
                    }
                }
            }
        }
    });
    Ok(())
}

#[tauri::command]
fn hide_idle_overlay(app: AppHandle) -> Result<(), String> {
    IDLE_OVERLAY_SHOULD_SHOW.store(false, Ordering::SeqCst);
    IDLE_OVERLAY_GEN.fetch_add(1, Ordering::SeqCst);
    #[cfg(target_os = "windows")]
    let prev_raw = win_wallpaper::IDLE_OVERLAY_HWND_RAW.load(Ordering::Relaxed);
    #[cfg(not(target_os = "windows"))]
    let _prev_raw: isize = 0;

    // Keep the pre-warmed WebView2 window alive (hide only) so future timer-complete / idle
    // modals open instantaneously without WebView2 create/destroy churn. Full destroy still
    // happens in close_all_overlay_windows / enter_sleep / sign-out / quit.
    // Hide immediately (ShowWindow is thread-safe) AND again on main thread as belt-and-suspenders
    // so the pre-warmed idle quote window can never get stuck visible.
    #[cfg(target_os = "windows")]
    if prev_raw != 0 {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{
            IsWindow, SetWindowPos, ShowWindow, SWP_HIDEWINDOW, SWP_NOACTIVATE, SWP_NOMOVE,
            SWP_NOSIZE, SWP_NOZORDER, SW_HIDE,
        };
        let hwnd = HWND(prev_raw as *mut std::ffi::c_void);
        unsafe {
            if IsWindow(Some(hwnd)).as_bool() {
                let _ = ShowWindow(hwnd, SW_HIDE);
                let _ = SetWindowPos(
                    hwnd,
                    None,
                    0,
                    0,
                    0,
                    0,
                    SWP_HIDEWINDOW | SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER,
                );
            }
        }
    }

    let app_hide = app.clone();
    let _ = app.run_on_main_thread(move || {
        #[cfg(target_os = "windows")]
        if prev_raw != 0 {
            use windows::Win32::Foundation::HWND;
            use windows::Win32::UI::WindowsAndMessaging::{IsWindow, ShowWindow, SW_HIDE};
            let hwnd = HWND(prev_raw as *mut std::ffi::c_void);
            unsafe {
                if IsWindow(Some(hwnd)).as_bool() {
                    let _ = ShowWindow(hwnd, SW_HIDE);
                }
            }
        }
        if let Some(win) = app_hide.get_webview_window(IDLE_OVERLAY_WINDOW_LABEL) {
            #[cfg(target_os = "windows")]
            if let Ok(raw) = win.hwnd() {
                use windows::Win32::Foundation::HWND;
                use windows::Win32::UI::WindowsAndMessaging::{
                    IsWindow, SetWindowPos, ShowWindow, SWP_HIDEWINDOW, SWP_NOACTIVATE,
                    SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SW_HIDE,
                };
                let hwnd = HWND(raw.0 as *mut std::ffi::c_void);
                unsafe {
                    if IsWindow(Some(hwnd)).as_bool() {
                        let _ = ShowWindow(hwnd, SW_HIDE);
                        let _ = SetWindowPos(
                            hwnd,
                            None,
                            0,
                            0,
                            0,
                            0,
                            SWP_HIDEWINDOW | SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER,
                        );
                    }
                }
            }
            let _ = win.hide();
        }
    });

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
fn set_desktop_widget_rects(rects: Vec<OverlayInteractiveRect>) {
    win_wallpaper::set_desktop_widget_rects_win32(rects);
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FastUnlockVerifierDisk {
    enabled: bool,
    salt_hex: String,
    hash_hex: String,
    iterations: u32,
    #[serde(default)]
    updated_at: u64,
}

mod fast_unlock {
    use super::*;

    pub fn verifier_path() -> Option<PathBuf> {
        Some(grindboard_app_dir()?.join("fast_unlock.json"))
    }

    pub fn pending_reset_flag_path() -> Option<PathBuf> {
        Some(grindboard_app_dir()?.join("pending_lock_reset.flag"))
    }

    pub fn load_verifier() -> Option<FastUnlockVerifierDisk> {
        let p = verifier_path()?;
        let raw = std::fs::read_to_string(p).ok()?;
        let rec: FastUnlockVerifierDisk = serde_json::from_str(&raw).ok()?;
        if !rec.enabled || rec.salt_hex.is_empty() || rec.hash_hex.is_empty() {
            return None;
        }
        Some(rec)
    }

    pub fn save_verifier(rec: Option<&FastUnlockVerifierDisk>) {
        if let Some(p) = verifier_path() {
            match rec {
                Some(v) if v.enabled && !v.salt_hex.is_empty() && !v.hash_hex.is_empty() => {
                    if let Ok(json) = serde_json::to_string(v) {
                        let _ = atomic_write_bytes(&p, json.as_bytes());
                    }
                }
                _ => {
                    let _ = std::fs::remove_file(p);
                }
            }
        }
    }

    fn hex_to_bytes(hex: &str) -> Vec<u8> {
        let b = hex.trim().as_bytes();
        let mut out = Vec::with_capacity(b.len() / 2);
        let mut i = 0;
        while i + 1 < b.len() {
            if let Ok(s) = std::str::from_utf8(&b[i..i + 2]) {
                if let Ok(v) = u8::from_str_radix(s, 16) {
                    out.push(v);
                }
            }
            i += 2;
        }
        out
    }

    // Standard FIPS 180-4 SHA-256 (zero external crate deps)
    const SHA256_K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    const SHA256_IV: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];

    #[inline(always)]
    fn sha256_compress(h: &mut [u32; 8], chunk: &[u8; 64]) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([chunk[i * 4], chunk[i * 4 + 1], chunk[i * 4 + 2], chunk[i * 4 + 3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = *h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(SHA256_K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            hh = g; g = f; f = e; e = d.wrapping_add(t1);
            d = c; c = b; b = a; a = t1.wrapping_add(t2);
        }
        h[0] = h[0].wrapping_add(a); h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c); h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e); h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g); h[7] = h[7].wrapping_add(hh);
    }

    fn sha256(msg: &[u8]) -> [u8; 32] {
        let mut h = SHA256_IV;
        let bit_len = (msg.len() as u64) * 8;
        let mut data = msg.to_vec();
        data.push(0x80);
        while (data.len() % 64) != 56 {
            data.push(0);
        }
        data.extend_from_slice(&bit_len.to_be_bytes());
        for chunk in data.chunks_exact(64) {
            let mut blk = [0u8; 64];
            blk.copy_from_slice(chunk);
            sha256_compress(&mut h, &blk);
        }
        let mut out = [0u8; 32];
        for (i, word) in h.iter().enumerate() {
            out[i * 4..i * 4 + 4].copy_from_slice(&word.to_be_bytes());
        }
        out
    }

    // Zero-allocation HMAC-SHA256 for 32-byte messages using precomputed ipad/opad midstates
    #[inline(always)]
    fn hmac_sha256_32_precomputed(ipad_state: [u32; 8], opad_state: [u32; 8], msg: &[u8; 32]) -> [u8; 32] {
        let mut blk = [0u8; 64];
        blk[..32].copy_from_slice(msg);
        blk[32] = 0x80;
        // Total inner message length = 64 (ipad) + 32 (msg) = 96 bytes = 768 bits
        blk[56..64].copy_from_slice(&768u64.to_be_bytes());
        let mut inner_h = ipad_state;
        sha256_compress(&mut inner_h, &blk);

        let mut outer_blk = [0u8; 64];
        for (i, word) in inner_h.iter().enumerate() {
            outer_blk[i * 4..i * 4 + 4].copy_from_slice(&word.to_be_bytes());
        }
        outer_blk[32] = 0x80;
        outer_blk[56..64].copy_from_slice(&768u64.to_be_bytes());
        let mut outer_h = opad_state;
        sha256_compress(&mut outer_h, &outer_blk);

        let mut out = [0u8; 32];
        for (i, word) in outer_h.iter().enumerate() {
            out[i * 4..i * 4 + 4].copy_from_slice(&word.to_be_bytes());
        }
        out
    }

    fn hmac_sha256(key: &[u8], msg: &[u8]) -> [u8; 32] {
        let mut k_pad = [0u8; 64];
        if key.len() > 64 {
            k_pad[..32].copy_from_slice(&sha256(key));
        } else {
            k_pad[..key.len()].copy_from_slice(key);
        }
        let mut ipad = [0x36u8; 64];
        let mut opad = [0x5cu8; 64];
        for i in 0..64 {
            ipad[i] ^= k_pad[i];
            opad[i] ^= k_pad[i];
        }
        let mut inner = Vec::with_capacity(64 + msg.len());
        inner.extend_from_slice(&ipad);
        inner.extend_from_slice(msg);
        let inner_hash = sha256(&inner);
        let mut outer = [0u8; 96];
        outer[..64].copy_from_slice(&opad);
        outer[64..96].copy_from_slice(&inner_hash);
        sha256(&outer)
    }

    pub fn verify_password(password: &str, rec: &FastUnlockVerifierDisk) -> bool {
        let salt = hex_to_bytes(&rec.salt_hex);
        let expected = hex_to_bytes(&rec.hash_hex);
        if salt.is_empty() || expected.len() != 32 {
            return false;
        }
        let key = password.as_bytes();
        let mut k_pad = [0u8; 64];
        if key.len() > 64 {
            k_pad[..32].copy_from_slice(&sha256(key));
        } else {
            k_pad[..key.len()].copy_from_slice(key);
        }
        let mut ipad = [0x36u8; 64];
        let mut opad = [0x5cu8; 64];
        for i in 0..64 {
            ipad[i] ^= k_pad[i];
            opad[i] ^= k_pad[i];
        }
        let mut ipad_state = SHA256_IV;
        let mut opad_state = SHA256_IV;
        sha256_compress(&mut ipad_state, &ipad);
        sha256_compress(&mut opad_state, &opad);

        let iters = rec.iterations.clamp(10_000, 600_000);
        let mut salt_block = Vec::with_capacity(salt.len() + 4);
        salt_block.extend_from_slice(&salt);
        salt_block.extend_from_slice(&1u32.to_be_bytes());
        let mut u = hmac_sha256(key, &salt_block);
        let mut t = u;
        for _ in 1..iters {
            u = hmac_sha256_32_precomputed(ipad_state, opad_state, &u);
            for i in 0..32 {
                t[i] ^= u[i];
            }
        }
        let mut diff = 0u8;
        for i in 0..32 {
            diff |= t[i] ^ expected[i];
        }
        diff == 0
    }
}

#[tauri::command]
fn sync_fast_unlock_verifier(verifier: Option<FastUnlockVerifierDisk>) -> Result<(), String> {
    fast_unlock::save_verifier(verifier.as_ref());
    Ok(())
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct InstalledAppShortcut {
    name: String,
    path: String,
}

#[cfg(target_os = "windows")]
fn collect_lnk_files(dir: &std::path::Path, out: &mut Vec<InstalledAppShortcut>, depth: u8) {
    if depth > 4 || out.len() > 400 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_lnk_files(&path, out, depth + 1);
        } else if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
            if ext.eq_ignore_ascii_case("lnk") {
                if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                    let lower = stem.to_ascii_lowercase();
                    if [
                        "uninstall",
                        "readme",
                        "help",
                        "release notes",
                        "changelog",
                        "license",
                        "manual",
                        "documentation",
                        "website",
                        "bug report",
                        "reset settings",
                    ]
                    .iter()
                    .any(|kw| lower.contains(kw))
                    {
                        continue;
                    }
                    out.push(InstalledAppShortcut {
                        name: stem.to_string(),
                        path: path.to_string_lossy().to_string(),
                    });
                }
            }
        }
    }
}

#[tauri::command]
fn list_installed_apps() -> Vec<InstalledAppShortcut> {
    let mut out = Vec::new();
    #[cfg(target_os = "windows")]
    {
        for var in ["ProgramData", "APPDATA"] {
            if let Ok(base) = std::env::var(var) {
                let start_menu = PathBuf::from(base).join("Microsoft\\Windows\\Start Menu\\Programs");
                if start_menu.exists() {
                    collect_lnk_files(&start_menu, &mut out, 0);
                }
            }
        }
        out.sort_by(|a, b| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()));
        out.dedup_by(|a, b| a.name.eq_ignore_ascii_case(&b.name));
    }
    out
}

#[tauri::command]
async fn pick_local_app_file(app: AppHandle) -> Option<InstalledAppShortcut> {
    #[cfg(target_os = "windows")]
    {
        struct LocalPickerGuard {
            app: AppHandle,
        }
        impl Drop for LocalPickerGuard {
            fn drop(&mut self) {
                win_wallpaper::FILE_DIALOG_ACTIVE.store(false, Ordering::SeqCst);
                if let Some(ov_win) = self.app.get_webview_window(OVERLAY_WINDOW_LABEL) {
                    if let Ok(raw_hwnd) = ov_win.hwnd() {
                        use windows::Win32::Foundation::HWND;
                        use windows::Win32::UI::WindowsAndMessaging::{
                            SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
                        };
                        unsafe {
                            let _ = SetWindowPos(
                                HWND(raw_hwnd.0 as *mut std::ffi::c_void),
                                Some(HWND_TOPMOST),
                                0,
                                0,
                                0,
                                0,
                                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                            );
                        }
                    }
                }
            }
        }

        win_wallpaper::FILE_DIALOG_ACTIVE.store(true, Ordering::SeqCst);
        let _guard = LocalPickerGuard { app: app.clone() };

        if let Some(ov_win) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
            if let Ok(raw_hwnd) = ov_win.hwnd() {
                use windows::Win32::Foundation::HWND;
                use windows::Win32::UI::WindowsAndMessaging::{
                    SetWindowPos, HWND_NOTOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
                };
                unsafe {
                    let _ = SetWindowPos(
                        HWND(raw_hwnd.0 as *mut std::ffi::c_void),
                        Some(HWND_NOTOPMOST),
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                    );
                }
            }
        }

        tauri::async_runtime::spawn_blocking(move || -> Option<InstalledAppShortcut> {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            let ps_script = "\
Add-Type -AssemblyName System.Windows.Forms; \
Add-Type -AssemblyName System.Drawing; \
$owner = New-Object System.Windows.Forms.Form; \
$owner.TopMost = $true; \
$owner.ShowInTaskbar = $false; \
$owner.FormBorderStyle = 'None'; \
$owner.Opacity = 0; \
$owner.StartPosition = 'Manual'; \
$owner.Location = New-Object System.Drawing.Point(-32000, -32000); \
$owner.Size = New-Object System.Drawing.Size(1, 1); \
$f = New-Object System.Windows.Forms.OpenFileDialog; \
$f.Filter = 'Apps & Shortcuts (*.exe;*.lnk)|*.exe;*.lnk'; \
$f.Title = 'Select Windows App or Shortcut'; \
try { \
  $owner.Show(); \
  $owner.Activate(); \
  if ($f.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $f.FileName } \
} finally { \
  $f.Dispose(); \
  $owner.Close(); \
  $owner.Dispose(); \
}";
            let output = std::process::Command::new("powershell")
                .args(["-NoProfile", "-Sta", "-Command", ps_script])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .ok()?;
            if !output.status.success() {
                return None;
            }
            let picked = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if picked.is_empty() {
                return None;
            }
            let p = PathBuf::from(&picked);
            let ext = p.extension()?.to_str()?.to_ascii_lowercase();
            if !p.is_file() || (ext != "exe" && ext != "lnk") {
                return None;
            }
            let name = p.file_stem()?.to_str()?.to_string();
            Some(InstalledAppShortcut { name, path: picked })
        })
        .await
        .ok()
        .flatten()
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = app;
        None
    }
}

#[tauri::command]
fn launch_local_app(path: String) -> Result<(), String> {
    let trimmed = path.trim();
    let p = PathBuf::from(trimmed);
    if !p.is_file() {
        return Err("Selected app file does not exist.".to_string());
    }
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    if ext != "exe" && ext != "lnk" {
        return Err("Only .exe and .lnk files may be launched.".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        use windows::core::{w, HSTRING, PCWSTR};
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

        let path_h = HSTRING::from(trimmed);
        let res = unsafe {
            ShellExecuteW(
                None,
                w!("open"),
                PCWSTR(path_h.as_ptr()),
                PCWSTR::null(),
                PCWSTR::null(),
                SW_SHOWNORMAL,
            )
        };
        if (res.0 as isize) <= 32 {
            return Err("Failed launching selected app.".to_string());
        }
    }
    Ok(())
}

/// Serializes sleep/unlock WebView teardown & recreation so single-instance callbacks never race.
static APP_QUITTING: AtomicBool = AtomicBool::new(false);
static SLEEP_TRANSITION_LOCK: std::sync::OnceLock<Mutex<()>> = std::sync::OnceLock::new();
fn sleep_transition_mutex() -> &'static Mutex<()> {
    SLEEP_TRANSITION_LOCK.get_or_init(|| Mutex::new(()))
}

fn wake_from_sleep_to_dashboard(app: &AppHandle) {
    eprintln!("[sleep] waking from sleep / recovering main window");
    win_wallpaper::SLEEP_POWER_SAVE_ACTIVE.store(false, Ordering::SeqCst);
    native_sleep::close_if_open();
    let app_clone = app.clone();
    tauri::async_runtime::spawn(async move {
        recreate_main_after_sleep(&app_clone, false);
    });
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LockCustomQuote {
    text: String,
    #[serde(default)]
    author: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LockWallpaperConfigDisk {
    #[serde(default)]
    quotes_enabled: bool,
    #[serde(default = "default_quote_pos")]
    quote_position: String,
    #[serde(default = "default_quote_source")]
    quote_source: String,
    #[serde(default = "default_true")]
    use_default_quotes: bool,
    #[serde(default)]
    custom_quotes: Vec<LockCustomQuote>,
    #[serde(default = "default_wallpaper_mode")]
    wallpaper_mode: String,
    #[serde(default)]
    custom_wallpaper_file: Option<String>,
}

fn default_wallpaper_mode() -> String {
    "pc".to_string()
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct LockWallpaperStatus {
    mode: String,
    file_name: Option<String>,
    preview_data_uri: Option<String>,
    size_bytes: Option<u64>,
}

fn default_quote_source() -> String {
    "both".to_string()
}

fn default_quote_pos() -> String {
    "bottom".to_string()
}

mod lock_wallpaper {
    use super::*;

    const MAX_PREVIEW_BYTES: u64 = 6 * 1024 * 1024;

    pub fn config_path() -> Option<PathBuf> {
        Some(grindboard_app_dir()?.join("lock_wallpaper.json"))
    }

    pub fn load_config() -> LockWallpaperConfigDisk {
        config_path()
            .and_then(|p| std::fs::read_to_string(p).ok())
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_else(|| LockWallpaperConfigDisk {
                quote_position: "bottom".to_string(),
                wallpaper_mode: default_wallpaper_mode(),
                ..Default::default()
            })
    }

    pub fn save_config(cfg: &LockWallpaperConfigDisk) {
        if let Some(p) = config_path() {
            if let Ok(json) = serde_json::to_string(cfg) {
                let _ = atomic_write_bytes(&p, json.as_bytes());
            }
        }
    }

    pub fn resolve_custom_file(file_name: &str) -> Option<PathBuf> {
        let trimmed = file_name.trim();
        if trimmed.is_empty() || trimmed.contains('/') || trimmed.contains('\\') || trimmed.contains("..") {
            return None;
        }
        let dir = grindboard_app_dir()?;
        let p = dir.join(trimmed);
        if p.is_file() { Some(p) } else { None }
    }

    pub fn remove_stale_custom_files(keep_name: Option<&str>) {
        let Some(dir) = grindboard_app_dir() else { return; };
        let Ok(entries) = std::fs::read_dir(&dir) else { return; };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            let lower = name.to_ascii_lowercase();
            if lower.starts_with("lock-wallpaper.") && keep_name.map(|k| !k.eq_ignore_ascii_case(&name)).unwrap_or(true) {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }

    pub fn active_wallpaper_path() -> Option<(PathBuf, String)> {
        let cfg = load_config();
        if cfg.wallpaper_mode == "custom" {
            if let Some(ref fname) = cfg.custom_wallpaper_file {
                if let Some(p) = resolve_custom_file(fname) {
                    return Some((p, "custom".to_string()));
                }
            }
        }
        None
    }

    fn mime_for_ext(path: &std::path::Path) -> &'static str {
        match path
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .as_deref()
        {
            Some("png") => "image/png",
            Some("bmp") => "image/bmp",
            _ => "image/jpeg",
        }
    }

    pub fn current_status() -> LockWallpaperStatus {
        let cfg = load_config();
        if cfg.wallpaper_mode == "custom" {
            if let Some(fname) = cfg.custom_wallpaper_file {
                if let Some(p) = resolve_custom_file(&fname) {
                    let size_bytes = std::fs::metadata(&p).ok().map(|m| m.len());
                    let preview_data_uri = match size_bytes {
                        Some(sz) if sz <= MAX_PREVIEW_BYTES => std::fs::read(&p).ok().map(|bytes| {
                            format!(
                                "data:{};base64,{}",
                                mime_for_ext(&p),
                                app_icons::bytes_to_base64(&bytes)
                            )
                        }),
                        _ => None,
                    };
                    return LockWallpaperStatus {
                        mode: "custom".to_string(),
                        file_name: Some(fname),
                        preview_data_uri,
                        size_bytes,
                    };
                }
            }
        }
        LockWallpaperStatus {
            mode: "pc".to_string(),
            file_name: None,
            preview_data_uri: None,
            size_bytes: None,
        }
    }
}

#[tauri::command]
fn get_lock_screen_wallpaper() -> LockWallpaperStatus {
    lock_wallpaper::current_status()
}

#[tauri::command]
async fn pick_and_save_lock_wallpaper(app: AppHandle) -> Result<Option<LockWallpaperStatus>, String> {
    #[cfg(target_os = "windows")]
    {
        struct FileDialogGuard {
            app: AppHandle,
        }
        impl Drop for FileDialogGuard {
            fn drop(&mut self) {
                win_wallpaper::FILE_DIALOG_ACTIVE.store(false, Ordering::SeqCst);
                let app_clone = self.app.clone();
                let _ = self.app.run_on_main_thread(move || {
                    win_wallpaper::reassert_overlay_topmost(&app_clone, "file-dialog-closed");
                    if let Some(ov_win) = app_clone.get_webview_window(OVERLAY_WINDOW_LABEL) {
                        let _ = ov_win.set_focus();
                    }
                });
            }
        }

        win_wallpaper::FILE_DIALOG_ACTIVE.store(true, Ordering::SeqCst);
        let _guard = FileDialogGuard { app: app.clone() };

        if let Some(ov_win) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
            if let Ok(raw_hwnd) = ov_win.hwnd() {
                use windows::Win32::Foundation::HWND;
                use windows::Win32::UI::WindowsAndMessaging::{
                    SetWindowPos, HWND_NOTOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
                };
                unsafe {
                    let _ = SetWindowPos(
                        HWND(raw_hwnd.0 as *mut std::ffi::c_void),
                        Some(HWND_NOTOPMOST),
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                    );
                }
            }
        }

        tauri::async_runtime::spawn_blocking(move || -> Result<Option<LockWallpaperStatus>, String> {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            let ps_script = "\
Add-Type -AssemblyName System.Windows.Forms; \
Add-Type -AssemblyName System.Drawing; \
$owner = New-Object System.Windows.Forms.Form; \
$owner.TopMost = $true; \
$owner.ShowInTaskbar = $false; \
$owner.FormBorderStyle = 'None'; \
$owner.Opacity = 0; \
$owner.StartPosition = 'Manual'; \
$owner.Location = New-Object System.Drawing.Point(-32000, -32000); \
$owner.Size = New-Object System.Drawing.Size(1, 1); \
$f = New-Object System.Windows.Forms.OpenFileDialog; \
$f.Filter = 'Images (*.png;*.jpg;*.jpeg;*.bmp)|*.png;*.jpg;*.jpeg;*.bmp'; \
$f.Title = 'Select Sleep Screen Wallpaper'; \
try { \
  $owner.Show(); \
  $owner.Activate(); \
  if ($f.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $f.FileName } \
} finally { \
  $f.Dispose(); \
  $owner.Close(); \
  $owner.Dispose(); \
}";
            let output = std::process::Command::new("powershell")
                .args(["-NoProfile", "-Sta", "-Command", ps_script])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .map_err(|e| format!("Failed to open file dialog: {e}"))?;
            if !output.status.success() {
                return Ok(None);
            }
            let picked = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if picked.is_empty() {
                return Ok(None);
            }
            let src = PathBuf::from(&picked);
            if !src.is_file() {
                return Err("Selected image file does not exist.".to_string());
            }
            let ext = src
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_ascii_lowercase())
                .unwrap_or_default();
            if !matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "bmp") {
                return Err("Unsupported image format. Please choose PNG, JPG, JPEG, or BMP.".to_string());
            }
            let dir = grindboard_app_dir().ok_or_else(|| "App data directory unavailable.".to_string())?;
            std::fs::create_dir_all(&dir).map_err(|e| format!("Failed to prepare app directory: {e}"))?;
            let file_name = format!("lock-wallpaper.{ext}");
            let dest = dir.join(&file_name);
            let bytes = std::fs::read(&src).map_err(|e| format!("Failed to read selected image: {e}"))?;
            atomic_write_bytes(&dest, &bytes)
                .map_err(|e| format!("Failed to save sleep wallpaper: {e}"))?;
            lock_wallpaper::remove_stale_custom_files(Some(&file_name));

            let mut cfg = lock_wallpaper::load_config();
            cfg.wallpaper_mode = "custom".to_string();
            cfg.custom_wallpaper_file = Some(file_name);
            lock_wallpaper::save_config(&cfg);
            Ok(Some(lock_wallpaper::current_status()))
        })
        .await
        .map_err(|e| format!("File picker task failed: {e}"))?
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = app;
        Ok(None)
    }
}

#[tauri::command]
fn clear_lock_screen_wallpaper() -> Result<LockWallpaperStatus, String> {
    lock_wallpaper::remove_stale_custom_files(None);
    let mut cfg = lock_wallpaper::load_config();
    cfg.wallpaper_mode = "pc".to_string();
    cfg.custom_wallpaper_file = None;
    lock_wallpaper::save_config(&cfg);
    Ok(lock_wallpaper::current_status())
}

#[tauri::command]
fn sync_lock_screen_prefs(
    quotes_enabled: bool,
    quote_position: String,
    quote_source: Option<String>,
    use_default_quotes: Option<bool>,
    custom_quotes: Option<Vec<LockCustomQuote>>,
) -> Result<(), String> {
    let mut cfg = lock_wallpaper::load_config();
    cfg.quotes_enabled = quotes_enabled;
    cfg.quote_position = match quote_position.as_str() {
        "top" | "center" | "bottom" => quote_position,
        _ => "bottom".to_string(),
    };
    if let Some(src) = quote_source {
        cfg.quote_source = match src.as_str() {
            "custom" | "default" | "both" => src,
            _ => "both".to_string(),
        };
    }
    if let Some(use_def) = use_default_quotes {
        cfg.use_default_quotes = use_def;
    }
    if let Some(cq) = custom_quotes {
        cfg.custom_quotes = cq
            .into_iter()
            .filter(|q| !q.text.trim().is_empty())
            .take(200)
            .collect();
    }
    lock_wallpaper::save_config(&cfg);
    Ok(())
}

#[cfg(target_os = "windows")]
mod native_sleep {
    use super::*;
    use std::ffi::c_void;
    use std::sync::atomic::{AtomicI32, AtomicIsize, AtomicU8, Ordering};
    use windows::core::w;
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
    use windows::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject,
        GetDeviceCaps, InvalidateRect, ReleaseDC, SelectObject, GetDC, HBITMAP, HDC,
        LOGPIXELSX, PAINTSTRUCT, SRCCOPY, BeginPaint, EndPaint,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW,
        GetMessageW, KillTimer, LoadCursorW, PostMessageW, PostQuitMessage, RegisterClassW,
        SetCursor, SetParent, SetTimer, SetWindowLongPtrW, SetWindowPos, ShowWindow,
        TranslateMessage, GWL_STYLE, HWND_BOTTOM, HWND_TOP, IDC_ARROW, IDC_HAND,
        IDC_IBEAM, MSG, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_SHOWWINDOW, SW_SHOW, WM_APP,
        WM_CLOSE, WM_DESTROY, WM_ERASEBKGND, WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MOUSEMOVE,
        WM_PAINT, WM_SETCURSOR, WM_TIMER, WNDCLASSW, WS_CHILD, WS_CLIPCHILDREN,
        WS_CLIPSIBLINGS, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_POPUP,
    };

    pub const WM_APP_SLEEP_MOVE: u32 = WM_APP + 20;
    pub const WM_APP_SLEEP_DOWN: u32 = WM_APP + 21;
    pub const WM_APP_SLEEP_UP: u32 = WM_APP + 22;
    pub const WM_APP_SLEEP_KEY: u32 = WM_APP + 24;
    pub const WM_APP_SLEEP_CHAR: u32 = WM_APP + 25;
    pub const WM_APP_SLEEP_VERIFY_RESULT: u32 = WM_APP + 26;

    pub static NATIVE_SLEEP_HWND: AtomicIsize = AtomicIsize::new(0);
    pub static NATIVE_CONTROLS_HWND: AtomicIsize = AtomicIsize::new(0);
    pub static NATIVE_CONTROLS_ULW_OK: AtomicBool = AtomicBool::new(false);
    static SLEEP_WINDOW_OPENING: AtomicBool = AtomicBool::new(false);
    pub static SLEEP_PASSWORD_OPEN: AtomicBool = AtomicBool::new(false);
    pub static SLEEP_PASSWORD_FOCUSED: AtomicBool = AtomicBool::new(false);
    static SLEEP_PASSWORD_VISIBLE: AtomicBool = AtomicBool::new(false);
    static SLEEP_VERIFYING: AtomicBool = AtomicBool::new(false);
    pub static SLEEP_DRAGGING: AtomicBool = AtomicBool::new(false);

    static SLEEP_APP_HANDLE: std::sync::OnceLock<AppHandle> = std::sync::OnceLock::new();
    static SLEEP_START_INSTANT: std::sync::OnceLock<Mutex<Instant>> = std::sync::OnceLock::new();
    static SLEEP_ERROR_MSG: std::sync::OnceLock<Mutex<String>> = std::sync::OnceLock::new();
    static SLEEP_PASS_TEXT: std::sync::OnceLock<Mutex<String>> = std::sync::OnceLock::new();
    static SLEEP_FORGOT_CONFIRM: AtomicBool = AtomicBool::new(false);
    static SLEEP_HOVER_ID: AtomicU8 = AtomicU8::new(0);
    static SLEEP_PRESS_ID: AtomicU8 = AtomicU8::new(0);
    static SLEEP_DRAG_START_Y: AtomicI32 = AtomicI32::new(0);
    static SLEEP_DRAG_OFFSET_Y: AtomicI32 = AtomicI32::new(0);
    static SLEEP_ANIM_PHASE: AtomicI32 = AtomicI32::new(0);
    static SLEEP_CLOCK_FORMAT_MODE: AtomicU8 = AtomicU8::new(0);
    static SLEEP_NEXT_QUOTE_AT_SECS: AtomicU64 = AtomicU64::new(0);
    static SLEEP_WIN_ORIGIN_X: AtomicI32 = AtomicI32::new(0);
    static SLEEP_WIN_ORIGIN_Y: AtomicI32 = AtomicI32::new(0);
    static SLEEP_WIN_W: AtomicI32 = AtomicI32::new(1920);
    static SLEEP_WIN_H: AtomicI32 = AtomicI32::new(1080);
    static SLEEP_DPI_SCALE_BITS: std::sync::OnceLock<Mutex<f32>> = std::sync::OnceLock::new();
    static SLEEP_BG_CACHE: std::sync::OnceLock<Mutex<Option<(isize, isize)>>> =
        std::sync::OnceLock::new();
    static SLEEP_UI_RECTS: std::sync::OnceLock<Mutex<SleepUiRects>> = std::sync::OnceLock::new();
    static SLEEP_QUOTE_TEXT: std::sync::OnceLock<Mutex<Option<(String, String)>>> =
        std::sync::OnceLock::new();
    static GDIPLUS_TOKEN: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

    const HIT_NONE: u8 = 0;
    const HIT_ICONS: u8 = 1;
    const HIT_START: u8 = 2;
    const HIT_PASS_BOX: u8 = 3;
    const HIT_PASS_SUBMIT: u8 = 4;
    const HIT_PASS_CANCEL: u8 = 5;
    const HIT_PASS_FORGOT: u8 = 6;
    const HIT_RESET_CONFIRM: u8 = 7;
    const HIT_RESET_BACK: u8 = 8;
    const HIT_CLOCK: u8 = 9;
    const HIT_PASS_EYE: u8 = 10;
    const HIT_APP_TIME: u8 = 11;
    static SLEEP_APP_TIME_OPEN: AtomicBool = AtomicBool::new(false);


    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct FRect {
        x: f32,
        y: f32,
        w: f32,
        h: f32,
    }

    impl FRect {
        fn contains(&self, px: i32, py: i32) -> bool {
            self.w > 0.0
                && self.h > 0.0
                && (px as f32) >= self.x
                && (px as f32) <= self.x + self.w
                && (py as f32) >= self.y
                && (py as f32) <= self.y + self.h
        }
    }

    #[derive(Clone, Copy, Default)]
    struct SleepUiRects {
        icons: FRect,
        start: FRect,
        pass_card: FRect,
        pass_box: FRect,
        pass_eye: FRect,
        pass_cancel: FRect,
        pass_submit: FRect,
        pass_forgot: FRect,
        reset_back: FRect,
        reset_confirm: FRect,
        clock: FRect,
        app_time: FRect,
    }

    const SLEEP_QUOTES: &[(&str, &str)] = &[
        ("Lost time is never found again.", "Benjamin Franklin"),
        ("You may delay, but time will not.", "Benjamin Franklin"),
        ("The way you spend your hours is the way you build your life.", "Annie Dillard"),
        ("Focus is saying no to a hundred good ideas.", "Steve Jobs"),
        ("Either you run the day, or the day runs you.", "Jim Rohn"),
        ("Time is what we want most, but what we use worst.", "William Penn"),
        ("Discipline is choosing between what you want now and what you want most.", "Abraham Lincoln"),
        ("Don\u{2019}t watch the clock; do what it does. Keep going.", "Sam Levenson"),
        ("Action cures fear; hesitation feeds it.", "David J. Schwartz"),
        ("A year from now you may wish you had started today.", "Karen Lamb"),
        ("Starve your distractions, feed your focus.", "GrindBoard"),
        ("Small daily blocks of deep work compound into extraordinary mastery.", "Cal Newport"),
        ("Procrastination is the thief of time, collar him.", "Charles Dickens"),
        ("The secret of getting ahead is getting started.", "Mark Twain"),
        ("Twenty-five minutes of undivided attention beats four hours of half-focus.", "GrindBoard"),
        ("Amateurs wait for inspiration. Professionals start the timer.", "Steven Pressfield"),
        ("You do not rise to the level of your goals. You fall to the level of your systems.", "James Clear"),
        ("Clarity comes from engagement, not thought.", "Marie Forleo"),
        ("Do the hard jobs first. The easy jobs will take care of themselves.", "Dale Carnegie"),
        ("It always seems impossible until it\u{2019}s done.", "Nelson Mandela"),
        ("Start where you are. Use what you have. Do what you can.", "Arthur Ashe"),
        ("The future depends on what you do today.", "Mahatma Gandhi"),
        ("Waste no more time arguing what a good man should be. Be one.", "Marcus Aurelius"),
        ("We suffer more often in imagination than in reality.", "Seneca"),
        ("Energy and persistence conquer all things.", "Benjamin Franklin"),
        ("Motivation gets you going; discipline keeps you growing.", "GrindBoard"),
        ("One uninterrupted hour outperforms a fractured afternoon.", "GrindBoard"),
        ("Close the tabs. Silence the noise. Build the thing.", "GrindBoard"),
        ("Momentum starts the second you stop negotiating with yourself.", "GrindBoard"),
        ("Protect your mornings like your best work depends on them.", "GrindBoard"),
        ("Done today beats perfect someday.", "GrindBoard"),
    ];

    // Minimal Win32 GetLocalTime FFI (kernel32.dll — zero extra Cargo features)
    #[repr(C)]
    #[derive(Default)]
    struct SystemTime {
        year: u16,
        month: u16,
        day_of_week: u16,
        day: u16,
        hour: u16,
        minute: u16,
        second: u16,
        milliseconds: u16,
    }

        #[link(name = "kernel32")]
    extern "system" {
        fn GetLocalTime(lp_system_time: *mut SystemTime);
        fn GetLocaleInfoEx(
            lp_locale_name: *const u16,
            lc_type: u32,
            lp_lc_data: *mut u16,
            cch_data: i32,
        ) -> i32;
    }


    // Minimal GDI+ flat C-ABI bindings (gdiplus.dll — built into Windows 10/11)
    #[repr(C)]
    struct GdiplusStartupInput {
        gdiplus_version: u32,
        debug_event_callback: *const c_void,
        suppress_background_thread: i32,
        suppress_external_codecs: i32,
    }

    #[link(name = "gdiplus")]
    extern "system" {
        fn GdiplusStartup(token: *mut usize, input: *const GdiplusStartupInput, output: *mut c_void) -> i32;
        fn GdiplusShutdown(token: usize);
        fn GdipCreateBitmapFromFile(filename: *const u16, bitmap: *mut *mut c_void) -> i32;
        fn GdipGetImageWidth(image: *mut c_void, width: *mut u32) -> i32;
        fn GdipGetImageHeight(image: *mut c_void, height: *mut u32) -> i32;
        fn GdipDisposeImage(image: *mut c_void) -> i32;
        fn GdipCreateFromHDC(hdc: *mut c_void, graphics: *mut *mut c_void) -> i32;
        fn GdipDeleteGraphics(graphics: *mut c_void) -> i32;
        fn GdipSetSmoothingMode(graphics: *mut c_void, mode: i32) -> i32;
        fn GdipSetInterpolationMode(graphics: *mut c_void, mode: i32) -> i32;
        fn GdipSetTextRenderingHint(graphics: *mut c_void, mode: i32) -> i32;
        fn GdipDrawImageRectRect(
            graphics: *mut c_void,
            image: *mut c_void,
            dstx: f32,
            dsty: f32,
            dstw: f32,
            dsth: f32,
            srcx: f32,
            srcy: f32,
            srcw: f32,
            srch: f32,
            src_unit: i32,
            image_attrs: *const c_void,
            callback: *const c_void,
            callback_data: *const c_void,
        ) -> i32;
        fn GdipCreateSolidFill(color: u32, brush: *mut *mut c_void) -> i32;
        fn GdipDeleteBrush(brush: *mut c_void) -> i32;
        fn GdipFillRectangle(graphics: *mut c_void, brush: *mut c_void, x: f32, y: f32, w: f32, h: f32) -> i32;
        fn GdipCreatePen1(color: u32, width: f32, unit: i32, pen: *mut *mut c_void) -> i32;
        fn GdipDeletePen(pen: *mut c_void) -> i32;
        fn GdipDrawLine(graphics: *mut c_void, pen: *mut c_void, x1: f32, y1: f32, x2: f32, y2: f32) -> i32;
        fn GdipFillEllipse(graphics: *mut c_void, brush: *mut c_void, x: f32, y: f32, w: f32, h: f32) -> i32;
        fn GdipCreatePath(fill_mode: i32, path: *mut *mut c_void) -> i32;
        fn GdipDeletePath(path: *mut c_void) -> i32;
        fn GdipAddPathArc(path: *mut c_void, x: f32, y: f32, w: f32, h: f32, start_angle: f32, sweep_angle: f32) -> i32;
        fn GdipClosePathFigure(path: *mut c_void) -> i32;
        fn GdipFillPath(graphics: *mut c_void, brush: *mut c_void, path: *mut c_void) -> i32;
        fn GdipDrawPath(graphics: *mut c_void, pen: *mut c_void, path: *mut c_void) -> i32;
        fn GdipCreateFontFamilyFromName(name: *const u16, collection: *const c_void, family: *mut *mut c_void) -> i32;
        fn GdipDeleteFontFamily(family: *mut c_void) -> i32;
        fn GdipCreateFont(family: *mut c_void, em_size: f32, style: i32, unit: i32, font: *mut *mut c_void) -> i32;
        fn GdipDeleteFont(font: *mut c_void) -> i32;
        fn GdipCreateStringFormat(attrs: i32, lang: u16, format: *mut *mut c_void) -> i32;
        fn GdipDeleteStringFormat(format: *mut c_void) -> i32;
        fn GdipSetStringFormatAlign(format: *mut c_void, align: i32) -> i32;
        fn GdipSetStringFormatLineAlign(format: *mut c_void, align: i32) -> i32;
        fn GdipDrawString(
            graphics: *mut c_void,
            string: *const u16,
            length: i32,
            font: *mut c_void,
            layout_rect: *const FRect,
            format: *mut c_void,
            brush: *mut c_void,
        ) -> i32;

                fn GdipSetPixelOffsetMode(graphics: *mut c_void, mode: i32) -> i32;
        fn GdipCreateLineBrushFromRect(
            rect: *const FRect,
            color1: u32,
            color2: u32,
            mode: i32,
            wrap_mode: i32,
            line_gradient: *mut *mut c_void,
        ) -> i32;
        fn GdipSetPenStartCap(pen: *mut c_void, start_cap: i32) -> i32;
        fn GdipSetPenEndCap(pen: *mut c_void, end_cap: i32) -> i32;
        fn GdipSetPenLineJoin(pen: *mut c_void, line_join: i32) -> i32;
        fn GdipMeasureString(
            graphics: *mut c_void,
            string: *const u16,
            length: i32,
            font: *mut c_void,
            layout_rect: *const FRect,
            string_format: *mut c_void,
            bounding_box: *mut FRect,
            codepoints_fitted: *mut i32,
            lines_filled: *mut i32,
        ) -> i32;


    }

    fn ensure_gdiplus() {
        if GDIPLUS_TOKEN.load(Ordering::Relaxed) != 0 {
            return;
        }
        let mut token: usize = 0;
        let input = GdiplusStartupInput {
            gdiplus_version: 1,
            debug_event_callback: std::ptr::null(),
            suppress_background_thread: 0,
            suppress_external_codecs: 0,
        };
        unsafe {
            if GdiplusStartup(&mut token, &input, std::ptr::null_mut()) == 0 {
                GDIPLUS_TOKEN.store(token, Ordering::SeqCst);
            }
        }
    }

    fn dpi_scale() -> f32 {
        SLEEP_DPI_SCALE_BITS
            .get()
            .and_then(|m| m.lock().ok().map(|v| *v))
            .unwrap_or(1.0)
            .clamp(1.0, 2.5)
    }

    fn ui_rects_store() -> &'static Mutex<SleepUiRects> {
        SLEEP_UI_RECTS.get_or_init(|| Mutex::new(SleepUiRects::default()))
    }

    fn pass_text_store() -> &'static Mutex<String> {
        SLEEP_PASS_TEXT.get_or_init(|| Mutex::new(String::new()))
    }

    fn error_store() -> &'static Mutex<String> {
        SLEEP_ERROR_MSG.get_or_init(|| Mutex::new(String::new()))
    }

    fn bg_cache_store() -> &'static Mutex<Option<(isize, isize)>> {
        SLEEP_BG_CACHE.get_or_init(|| Mutex::new(None))
    }

        fn is_system_24h_clock() -> bool {
        let mut buf = [0u16; 64];
        unsafe {
            let mut len = GetLocaleInfoEx(
                std::ptr::null(),
                0x0000_0079,
                buf.as_mut_ptr(),
                buf.len() as i32,
            );
            if len <= 0 {
                len = GetLocaleInfoEx(
                    std::ptr::null(),
                    0x0000_1003,
                    buf.as_mut_ptr(),
                    buf.len() as i32,
                );
            }
            if len > 0 {
                let fmt = String::from_utf16_lossy(&buf[..(len as usize).saturating_sub(1)]);
                return fmt.contains('H');
            }
        }
        true
    }

    fn next_quote_delay_secs() -> u64 {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos() as u64)
            .unwrap_or(0);
        let mut x = nanos ^ nanos.rotate_left(19) ^ 0x9E37_79B9_7F4A_7C15;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        270 + (x % 61)
    }

    fn pick_next_quote() {
        let q_store = SLEEP_QUOTE_TEXT.get_or_init(|| Mutex::new(None));
        let Ok(mut qg) = q_store.lock() else {
            return;
        };
        let cfg = lock_wallpaper::load_config();
        let mut pool: Vec<(String, String)> = Vec::new();
        let push_custom = |out: &mut Vec<(String, String)>| {
            for q in &cfg.custom_quotes {
                let txt = q.text.trim();
                if !txt.is_empty() {
                    let auth = if q.author.trim().is_empty() {
                        "Unknown"
                    } else {
                        q.author.trim()
                    };
                    out.push((txt.to_string(), auth.to_string()));
                }
            }
        };
        let push_default = |out: &mut Vec<(String, String)>| {
            for (t, a) in SLEEP_QUOTES {
                out.push(((*t).to_string(), (*a).to_string()));
            }
        };
        match cfg.quote_source.as_str() {
            "custom" => {
                push_custom(&mut pool);
                if pool.is_empty() {
                    push_default(&mut pool);
                }
            }
            "default" => {
                if cfg.use_default_quotes {
                    push_default(&mut pool);
                } else {
                    push_custom(&mut pool);
                    if pool.is_empty() {
                        push_default(&mut pool);
                    }
                }
            }
            _ => {
                push_custom(&mut pool);
                if cfg.use_default_quotes || pool.is_empty() {
                    push_default(&mut pool);
                }
            }
        }
        if pool.is_empty() {
            return;
        }
        let now_dur = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default();
        let mut seed = (now_dur.as_nanos() as u64)
            ^ (now_dur.as_secs().rotate_left(17))
            ^ ((&pool as *const _ as usize) as u64);
        seed ^= seed >> 12;
        seed ^= seed << 25;
        seed ^= seed >> 27;
        let prev_text = qg.as_ref().map(|(t, _)| t.clone()).unwrap_or_default();
        let mut idx = (seed as usize) % pool.len();
        if pool.len() > 1 && pool[idx].0 == prev_text {
            idx = (idx + 1) % pool.len();
        }
        if let Some(chosen) = pool.into_iter().nth(idx) {
            *qg = Some(chosen);
        }
    }


    fn compute_rects(mw: i32, mh: i32, s: f32, drag_y: i32) -> SleepUiRects {
        let cx = (mw as f32) * 0.5;
        let start_w = 268.0 * s;
        let start_h = 40.0 * s;
        let start_y = (mh as f32) - 132.0 * s + (drag_y as f32);
        let icons_w = 142.0 * s;
        let icons_h = 30.0 * s;
        let icons_y = (mh as f32) - 196.0 * s;

        let card_w = 348.0 * s;
        let card_h = 212.0 * s;
        let card_x = cx - card_w * 0.5;
        let card_y = (mh as f32) * 0.5 + 8.0 * s;
        let pad = 20.0 * s;
        let btn_w = (card_w - pad * 2.0 - 10.0 * s) * 0.5;

        let clock_w = 360.0 * s;
        let clock_h = 122.0 * s;
        let clock_top = (mh as f32) * 0.25;

        let pass_box = FRect { x: card_x + pad, y: card_y + 50.0 * s, w: card_w - pad * 2.0, h: 40.0 * s };
        let eye_w = 34.0 * s;
        let pass_eye = FRect { x: pass_box.x + pass_box.w - eye_w - 3.0 * s, y: pass_box.y + 3.0 * s, w: eye_w, h: pass_box.h - 6.0 * s };

        SleepUiRects {
            icons: FRect { x: cx - icons_w * 0.5, y: icons_y, w: icons_w, h: icons_h },
            start: FRect { x: cx - start_w * 0.5, y: start_y, w: start_w, h: start_h },
            pass_card: FRect { x: card_x, y: card_y, w: card_w, h: card_h },
            pass_box,
            pass_eye,
            pass_cancel: FRect { x: card_x + pad, y: card_y + 118.0 * s, w: btn_w, h: 36.0 * s },
            pass_submit: FRect { x: card_x + pad + btn_w + 10.0 * s, y: card_y + 118.0 * s, w: btn_w, h: 36.0 * s },
            pass_forgot: FRect { x: card_x + pad, y: card_y + 166.0 * s, w: card_w - pad * 2.0, h: 26.0 * s },
            reset_back: FRect { x: card_x + pad, y: card_y + 144.0 * s, w: btn_w, h: 38.0 * s },
            reset_confirm: FRect { x: card_x + pad + btn_w + 10.0 * s, y: card_y + 144.0 * s, w: btn_w, h: 38.0 * s },
            clock: FRect { x: cx - clock_w * 0.5, y: clock_top, w: clock_w, h: clock_h },
            app_time: FRect { x: cx - 54.0 * s, y: (mh as f32) - 240.0 * s, w: 108.0 * s, h: 30.0 * s },
        }
    }



    fn hit_test_local(lx: i32, ly: i32) -> u8 {
        let Ok(rects) = ui_rects_store().try_lock() else {
            return HIT_NONE;
        };
        if SLEEP_PASSWORD_OPEN.load(Ordering::Relaxed) {
            if SLEEP_FORGOT_CONFIRM.load(Ordering::Relaxed) {
                if rects.reset_confirm.contains(lx, ly) { return HIT_RESET_CONFIRM; }
                if rects.reset_back.contains(lx, ly) { return HIT_RESET_BACK; }
            } else {
                if rects.pass_eye.contains(lx, ly) { return HIT_PASS_EYE; }
                if rects.pass_box.contains(lx, ly) { return HIT_PASS_BOX; }
                if rects.pass_submit.contains(lx, ly) { return HIT_PASS_SUBMIT; }
                if rects.pass_cancel.contains(lx, ly) { return HIT_PASS_CANCEL; }
                if rects.pass_forgot.contains(lx, ly) { return HIT_PASS_FORGOT; }
            }
        }
        if rects.icons.contains(lx, ly) { return HIT_ICONS; }
        if rects.start.contains(lx, ly) { return HIT_START; }
        if rects.clock.contains(lx, ly) { return HIT_CLOCK; }
        if app_time_tracker::is_enabled() && rects.app_time.contains(lx, ly) { return HIT_APP_TIME; }
        HIT_NONE
    }

    pub fn point_in_any_control(sx: i32, sy: i32) -> bool {
        let lx = sx - SLEEP_WIN_ORIGIN_X.load(Ordering::Relaxed);
        let ly = sy - SLEEP_WIN_ORIGIN_Y.load(Ordering::Relaxed);
        hit_test_local(lx, ly) != HIT_NONE
    }

    pub fn focus_if_open() -> bool {
        let raw = {
            let w = NATIVE_SLEEP_HWND.load(Ordering::Relaxed);
            if w != 0 {
                w
            } else {
                NATIVE_CONTROLS_HWND.load(Ordering::Relaxed)
            }
        };
        if raw == 0 {
            return false;
        }
        let hwnd = HWND(raw as *mut c_void);
        unsafe {
            let _ = ShowWindow(hwnd, SW_SHOW);
            let _ = InvalidateRect(Some(hwnd), None, false);
        }
        true
    }

    pub fn close_if_open() {
        let wall_raw = NATIVE_SLEEP_HWND.swap(0, Ordering::SeqCst);
        let ctrl_raw = NATIVE_CONTROLS_HWND.swap(0, Ordering::SeqCst);
        NATIVE_CONTROLS_ULW_OK.store(false, Ordering::SeqCst);
        SLEEP_PASSWORD_OPEN.store(false, Ordering::SeqCst);
        SLEEP_PASSWORD_VISIBLE.store(false, Ordering::SeqCst);
        SLEEP_VERIFYING.store(false, Ordering::SeqCst);
        SLEEP_FORGOT_CONFIRM.store(false, Ordering::SeqCst);
        SLEEP_APP_TIME_OPEN.store(false, Ordering::SeqCst);
        SLEEP_DRAGGING.store(false, Ordering::SeqCst);
        if ctrl_raw != 0 {
            let hwnd = HWND(ctrl_raw as *mut c_void);
            unsafe { let _ = PostMessageW(Some(hwnd), WM_CLOSE, WPARAM(0), LPARAM(0)); }
        }
        if wall_raw != 0 {
            let hwnd = HWND(wall_raw as *mut c_void);
            unsafe { let _ = PostMessageW(Some(hwnd), WM_CLOSE, WPARAM(0), LPARAM(0)); }
        }
    }

    unsafe fn free_bg_cache() {
        if let Ok(mut g) = bg_cache_store().lock() {
            if let Some((dc_raw, bmp_raw)) = g.take() {
                let dc = HDC(dc_raw as *mut c_void);
                let bmp = HBITMAP(bmp_raw as *mut c_void);
                if !bmp.is_invalid() {
                    let _ = DeleteObject(bmp.into());
                }
                if !dc.is_invalid() {
                    let _ = DeleteDC(dc);
                }
            }
        }
    }

    static SLEEP_WP_PAINT_LOG_COUNT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    static SLEEP_WP_ERASE_LOG_COUNT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    static SLEEP_SESSION_PIX_LOGGED: AtomicBool = AtomicBool::new(false);

    #[link(name = "user32")]
    extern "system" {
        fn SystemParametersInfoW(ui_action: u32, ui_param: u32, pv_param: *mut c_void, f_win_ini: u32) -> i32;
        fn GetSysColor(index: i32) -> u32;
    }

    fn current_windows_desktop_wallpaper_path() -> Option<PathBuf> {
        let mut buf = [0u16; 1024];
        let ok = unsafe { SystemParametersInfoW(0x0073, buf.len() as u32, buf.as_mut_ptr() as *mut c_void, 0) };
        if ok != 0 {
            let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
            if end > 0 {
                let p = PathBuf::from(String::from_utf16_lossy(&buf[..end]));
                if p.is_file() {
                    return Some(p);
                }
            }
        }
        if let Ok(appdata) = std::env::var("APPDATA") {
            let transcoded = PathBuf::from(appdata)
                .join("Microsoft")
                .join("Windows")
                .join("Themes")
                .join("TranscodedWallpaper");
            if transcoded.is_file() {
                return Some(transcoded);
            }
        }
        None
    }

    pub fn wp_diag_snapshot() -> (bool, i32, i32, u32, u32) {
        let has_bg = bg_cache_store().lock().map(|g| g.is_some()).unwrap_or(false);
        (
            has_bg,
            SLEEP_WIN_W.load(Ordering::Relaxed),
            SLEEP_WIN_H.load(Ordering::Relaxed),
            SLEEP_WP_PAINT_LOG_COUNT.load(Ordering::Relaxed),
            SLEEP_WP_ERASE_LOG_COUNT.load(Ordering::Relaxed),
        )
    }

    unsafe fn build_bg_cache_for(hwnd_opt: Option<HWND>, mw: i32, mh: i32, path_override: Option<(PathBuf, &'static str)>, apply_scrim: bool) {
        free_bg_cache();
        SLEEP_WP_PAINT_LOG_COUNT.store(0, Ordering::Relaxed);
        SLEEP_WP_ERASE_LOG_COUNT.store(0, Ordering::Relaxed);
        ensure_gdiplus();
        let screen_dc = GetDC(hwnd_opt);
        let mem_dc = CreateCompatibleDC(Some(screen_dc));
        let mem_bmp = CreateCompatibleBitmap(screen_dc, mw.max(1), mh.max(1));
        let _ = SelectObject(mem_dc, mem_bmp.into());
        let _ = ReleaseDC(hwnd_opt, screen_dc);

        let mut gfx: *mut c_void = std::ptr::null_mut();
        if GdipCreateFromHDC(mem_dc.0, &mut gfx) == 0 && !gfx.is_null() {
            let _ = GdipSetInterpolationMode(gfx, 7); // HighQualityBicubic
            let _ = GdipSetSmoothingMode(gfx, 4); // AntiAlias

            // Solid desktop color fallback when using PC wallpaper, deep slate for custom mode
            let base_argb = if apply_scrim {
                0xFF0A0F1A
            } else {
                let c = GetSysColor(1); // COLOR_DESKTOP (0x00BBGGRR)
                let r = c & 0xFF;
                let g = (c >> 8) & 0xFF;
                let b = (c >> 16) & 0xFF;
                0xFF000000 | (r << 16) | (g << 8) | b
            };
            let mut base_br: *mut c_void = std::ptr::null_mut();
            if GdipCreateSolidFill(base_argb, &mut base_br) == 0 && !base_br.is_null() {
                let _ = GdipFillRectangle(gfx, base_br, 0.0, 0.0, mw as f32, mh as f32);
                let _ = GdipDeleteBrush(base_br);
            }

            let resolved = path_override
                .map(|(p, k)| (p, k.to_string()))
                .or_else(lock_wallpaper::active_wallpaper_path);
            if let Some((path, source_kind)) = resolved {
                let size_bytes = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
                let wide: Vec<u16> = path
                    .to_string_lossy()
                    .encode_utf16()
                    .chain(std::iter::once(0))
                    .collect();
                let mut img: *mut c_void = std::ptr::null_mut();
                if GdipCreateBitmapFromFile(wide.as_ptr(), &mut img) == 0 && !img.is_null() {
                    let mut iw: u32 = 0;
                    let mut ih: u32 = 0;
                    let _ = GdipGetImageWidth(img, &mut iw);
                    let _ = GdipGetImageHeight(img, &mut ih);
                    if iw > 0 && ih > 0 {
                        let fw = mw as f32;
                        let fh = mh as f32;
                        let siw = iw as f32;
                        let sih = ih as f32;
                        let scale = (fw / siw).max(fh / sih);
                        let crop_w = fw / scale;
                        let crop_h = fh / scale;
                        let src_x = (siw - crop_w) * 0.5;
                        let src_y = (sih - crop_h) * 0.5;
                        let draw_status = GdipDrawImageRectRect(
                            gfx, img, 0.0, 0.0, fw, fh, src_x, src_y, crop_w, crop_h,
                            2, // UnitPixel
                            std::ptr::null(), std::ptr::null(), std::ptr::null(),
                        );
                        if draw_status == 0 {
                            sleep_log(&format!("[sleep] decoded lock wallpaper ({source_kind}): {} ({iw}x{ih}, {size_bytes}B)", path.display()));
                        } else {
                            sleep_log(&format!("[sleep-wp] GdipDrawImageRectRect FAILED status={draw_status} ({source_kind}): {}", path.display()));
                        }
                    }
                    let _ = GdipDisposeImage(img);
                } else {
                    sleep_log(&format!("[sleep] GDI+ decode failed ({source_kind}): {} ({size_bytes}B)", path.display()));
                }
            } else {
                sleep_log("[sleep] no wallpaper file resolved; using desktop color fill");
            }

            if apply_scrim {
                // Soft dark scrim for custom wallpaper mode so white glass controls remain crisp
                let mut scrim_br: *mut c_void = std::ptr::null_mut();
                if GdipCreateSolidFill(0x78070B14, &mut scrim_br) == 0 && !scrim_br.is_null() {
                    let _ = GdipFillRectangle(gfx, scrim_br, 0.0, 0.0, mw as f32, mh as f32);
                    let _ = GdipDeleteBrush(scrim_br);
                }
            }
            let _ = GdipDeleteGraphics(gfx);
        }
        let _ = windows::Win32::Graphics::Gdi::GdiFlush();

        if let Ok(mut g) = bg_cache_store().lock() {
            *g = Some((mem_dc.0 as isize, mem_bmp.0 as isize));
        }
        sleep_log(&format!(
            "[sleep-wp] hbitmap ready {}x{} scrim={apply_scrim} bmp={:?} dc={:?} valid={}",
            mw.max(1),
            mh.max(1),
            mem_bmp.0,
            mem_dc.0,
            !mem_bmp.is_invalid() && !mem_dc.is_invalid()
        ));
    }

    unsafe fn build_bg_cache(hwnd: HWND, mw: i32, mh: i32) {
        build_bg_cache_for(Some(hwnd), mw, mh, None, true);
    }

    unsafe fn build_pc_wallpaper_bg_cache(mw: i32, mh: i32) {
        let wp = current_windows_desktop_wallpaper_path().map(|p| (p, "pc"));
        build_bg_cache_for(None, mw, mh, wp, false);
    }

        unsafe fn create_rounded_path(r: FRect, radius: f32) -> *mut c_void {
        let mut path: *mut c_void = std::ptr::null_mut();
        if GdipCreatePath(0, &mut path) != 0 || path.is_null() {
            return std::ptr::null_mut();
        }
        let rad = radius.min(r.w * 0.5).min(r.h * 0.5).max(1.0);
        let d = rad * 2.0;
        let _ = GdipAddPathArc(path, r.x, r.y, d, d, 180.0, 90.0);
        let _ = GdipAddPathArc(path, r.x + r.w - d, r.y, d, d, 270.0, 90.0);
        let _ = GdipAddPathArc(path, r.x + r.w - d, r.y + r.h - d, d, d, 0.0, 90.0);
        let _ = GdipAddPathArc(path, r.x, r.y + r.h - d, d, d, 90.0, 90.0);
        let _ = GdipClosePathFigure(path);
        path
    }

    unsafe fn draw_rounded_rect(gfx: *mut c_void, r: FRect, radius: f32, fill: u32, border: u32, border_w: f32) {
        let path = create_rounded_path(r, radius);
        if path.is_null() {
            return;
        }
        if (fill >> 24) > 0 {
            let mut br: *mut c_void = std::ptr::null_mut();
            if GdipCreateSolidFill(fill, &mut br) == 0 && !br.is_null() {
                let _ = GdipFillPath(gfx, br, path);
                let _ = GdipDeleteBrush(br);
            }
        }
        if (border >> 24) > 0 && border_w > 0.0 {
            let mut pen: *mut c_void = std::ptr::null_mut();
            if GdipCreatePen1(border, border_w, 2, &mut pen) == 0 && !pen.is_null() {
                let _ = GdipDrawPath(gfx, pen, path);
                let _ = GdipDeletePen(pen);
            }
        }
        let _ = GdipDeletePath(path);
    }

    unsafe fn draw_glass_surface(
        gfx: *mut c_void,
        r: FRect,
        radius: f32,
        fill_top: u32,
        fill_bottom: u32,
        border: u32,
        border_w: f32,
        highlight_alpha: u8,
        shadow_strength: f32,
        s: f32,
    ) {
        if shadow_strength > 0.0 {
            let layers: [(f32, f32, f32); 3] = [
                (5.5 * s, 10.0 * s, 12.0),
                (2.8 * s, 5.5 * s, 18.0),
                (1.0 * s, 2.5 * s, 24.0),
            ];
            for (spread, dy, base_a) in layers {
                let a = ((base_a * shadow_strength).round() as u32).min(255);
                let sr = FRect {
                    x: r.x - spread,
                    y: r.y + dy - spread * 0.35,
                    w: r.w + spread * 2.0,
                    h: r.h + spread * 1.4,
                };
                draw_rounded_rect(gfx, sr, radius + spread, a << 24, 0, 0.0);
            }
        }

        let path = create_rounded_path(r, radius);
        if path.is_null() {
            return;
        }

        let mut br: *mut c_void = std::ptr::null_mut();
        let grad_ok = r.w > 0.0
            && r.h > 0.0
            && GdipCreateLineBrushFromRect(&r, fill_top, fill_bottom, 1, 3, &mut br) == 0
            && !br.is_null();
        if grad_ok {
            let _ = GdipFillPath(gfx, br, path);
            let _ = GdipDeleteBrush(br);
        } else if GdipCreateSolidFill(fill_top, &mut br) == 0 && !br.is_null() {
            let _ = GdipFillPath(gfx, br, path);
            let _ = GdipDeleteBrush(br);
        }

        if highlight_alpha > 0 {
            let rad = radius.min(r.w * 0.5).min(r.h * 0.5).max(1.0);
            let inset = rad.max(10.0 * s);
            if r.w > inset * 2.0 + 4.0 {
                let col = ((highlight_alpha as u32) << 24) | 0x00FFFFFF;
                let mut hpen: *mut c_void = std::ptr::null_mut();
                if GdipCreatePen1(col, 1.0 * s, 2, &mut hpen) == 0 && !hpen.is_null() {
                    let _ = GdipDrawLine(
                        gfx,
                        hpen,
                        r.x + inset,
                        r.y + 1.0 * s,
                        r.x + r.w - inset,
                        r.y + 1.0 * s,
                    );
                    let _ = GdipDeletePen(hpen);
                }
            }
        }

        if (border >> 24) > 0 && border_w > 0.0 {
            let mut pen: *mut c_void = std::ptr::null_mut();
            if GdipCreatePen1(border, border_w, 2, &mut pen) == 0 && !pen.is_null() {
                let _ = GdipDrawPath(gfx, pen, path);
                let _ = GdipDeletePen(pen);
            }
        }
        let _ = GdipDeletePath(path);
    }

    unsafe fn draw_chevron(gfx: *mut c_void, cx: f32, cy: f32, half_w: f32, h: f32, color: u32, stroke_w: f32) {
        let mut pen: *mut c_void = std::ptr::null_mut();
        if GdipCreatePen1(color, stroke_w, 2, &mut pen) == 0 && !pen.is_null() {
            let _ = GdipSetPenStartCap(pen, 2);
            let _ = GdipSetPenEndCap(pen, 2);
            let _ = GdipSetPenLineJoin(pen, 2);
            let top_y = cy - h * 0.5;
            let bot_y = cy + h * 0.5;
            let _ = GdipDrawLine(gfx, pen, cx - half_w, bot_y, cx, top_y);
            let _ = GdipDrawLine(gfx, pen, cx, top_y, cx + half_w, bot_y);
            let _ = GdipDeletePen(pen);
        }
    }

            unsafe fn draw_moon_icon(gfx: *mut c_void, cx: f32, cy: f32, r: f32, color: u32) {
        let dx = 0.62 * r;
        let dy = 0.38 * r;
        let dist = (dx * dx + dy * dy).sqrt();
        let phi = (-dy).atan2(dx).to_degrees();
        let alpha = (dist / (2.0 * r)).clamp(-1.0, 1.0).acos().to_degrees();
        let d = r * 2.0;

        let mut path: *mut c_void = std::ptr::null_mut();
        if GdipCreatePath(0, &mut path) == 0 && !path.is_null() {
            let _ = GdipAddPathArc(path, cx - r, cy - r, d, d, phi + alpha, 360.0 - 2.0 * alpha);
            let _ = GdipAddPathArc(path, cx + dx - r, cy - dy - r, d, d, phi + alpha + 180.0, -2.0 * alpha);
            let _ = GdipClosePathFigure(path);

            let mut br: *mut c_void = std::ptr::null_mut();
            if GdipCreateSolidFill(color, &mut br) == 0 && !br.is_null() {
                let _ = GdipFillPath(gfx, br, path);
                let _ = GdipDeleteBrush(br);
            }
            let _ = GdipDeletePath(path);
        }
    }

    unsafe fn draw_mono_text(gfx: *mut c_void, text: &str, rect: FRect, size: f32, bold: bool, color: u32, halign: i32) {
        let wide: Vec<u16> = text.encode_utf16().collect();
        if wide.is_empty() {
            return;
        }
        let mut fam: *mut c_void = std::ptr::null_mut();
        for name in ["Cascadia Mono", "Consolas", "Segoe UI"] {
            let nw: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
            if GdipCreateFontFamilyFromName(nw.as_ptr(), std::ptr::null(), &mut fam) == 0 && !fam.is_null() {
                break;
            }
        }
        if fam.is_null() {
            return;
        }
        let mut font: *mut c_void = std::ptr::null_mut();
        if GdipCreateFont(fam, size, if bold { 1 } else { 0 }, 2, &mut font) == 0 && !font.is_null() {
            let mut fmt: *mut c_void = std::ptr::null_mut();
            let _ = GdipCreateStringFormat(0, 0, &mut fmt);
            if !fmt.is_null() {
                let _ = GdipSetStringFormatAlign(fmt, halign);
                let _ = GdipSetStringFormatLineAlign(fmt, 1);
            }
            let mut br: *mut c_void = std::ptr::null_mut();
            if GdipCreateSolidFill(color, &mut br) == 0 && !br.is_null() {
                let _ = GdipDrawString(gfx, wide.as_ptr(), wide.len() as i32, font, &rect, fmt, br);
                let _ = GdipDeleteBrush(br);
            }
            if !fmt.is_null() {
                let _ = GdipDeleteStringFormat(fmt);
            }
            let _ = GdipDeleteFont(font);
        }
        let _ = GdipDeleteFontFamily(fam);
    }


        unsafe fn draw_eye_icon(gfx: *mut c_void, cx: f32, cy: f32, s: f32, hidden: bool, color: u32, cutout: u32) {
        let hw = 6.8 * s;
        let hh = 4.1 * s;
        let r = (hw * hw + hh * hh) / (2.0 * hh);
        let theta = (hw / r).clamp(-1.0, 1.0).asin().to_degrees();
        let d = r * 2.0;

        let mut path: *mut c_void = std::ptr::null_mut();
        if GdipCreatePath(0, &mut path) == 0 && !path.is_null() {
            let _ = GdipAddPathArc(path, cx - r, cy - hh, d, d, 270.0 - theta, theta * 2.0);
            let _ = GdipAddPathArc(path, cx - r, cy + hh - d, d, d, 90.0 - theta, theta * 2.0);
            let _ = GdipClosePathFigure(path);

            let mut pen: *mut c_void = std::ptr::null_mut();
            if GdipCreatePen1(color, 1.45 * s, 2, &mut pen) == 0 && !pen.is_null() {
                let _ = GdipSetPenStartCap(pen, 2);
                let _ = GdipSetPenEndCap(pen, 2);
                let _ = GdipSetPenLineJoin(pen, 2);
                let _ = GdipDrawPath(gfx, pen, path);
                let _ = GdipDeletePen(pen);
            }
            let _ = GdipDeletePath(path);
        }

        let pr = 2.0 * s;
        let mut pbr: *mut c_void = std::ptr::null_mut();
        if GdipCreateSolidFill(color, &mut pbr) == 0 && !pbr.is_null() {
            let _ = GdipFillEllipse(gfx, pbr, cx - pr, cy - pr, pr * 2.0, pr * 2.0);
            let _ = GdipDeleteBrush(pbr);
        }

        if hidden {
            let x1 = cx - 6.0 * s;
            let y1 = cy - 5.2 * s;
            let x2 = cx + 6.0 * s;
            let y2 = cy + 5.2 * s;

            let mut kpen: *mut c_void = std::ptr::null_mut();
            if GdipCreatePen1(cutout, 3.0 * s, 2, &mut kpen) == 0 && !kpen.is_null() {
                let _ = GdipSetPenStartCap(kpen, 2);
                let _ = GdipSetPenEndCap(kpen, 2);
                let _ = GdipDrawLine(gfx, kpen, x1, y1, x2, y2);
                let _ = GdipDeletePen(kpen);
            }

            let mut spen: *mut c_void = std::ptr::null_mut();
            if GdipCreatePen1(color, 1.5 * s, 2, &mut spen) == 0 && !spen.is_null() {
                let _ = GdipSetPenStartCap(spen, 2);
                let _ = GdipSetPenEndCap(spen, 2);
                let _ = GdipDrawLine(gfx, spen, x1, y1, x2, y2);
                let _ = GdipDeletePen(spen);
            }
        }
    }


    unsafe fn make_font(display: bool, size: f32, bold: bool) -> (*mut c_void, *mut c_void) {
        let primary = if display { "Segoe UI Variable Display" } else { "Segoe UI Variable Text" };
        let wide: Vec<u16> = primary.encode_utf16().chain(std::iter::once(0)).collect();
        let mut fam: *mut c_void = std::ptr::null_mut();
        if GdipCreateFontFamilyFromName(wide.as_ptr(), std::ptr::null(), &mut fam) != 0 || fam.is_null() {
            let fallback: Vec<u16> = "Segoe UI".encode_utf16().chain(std::iter::once(0)).collect();
            let _ = GdipCreateFontFamilyFromName(fallback.as_ptr(), std::ptr::null(), &mut fam);
        }
        let mut font: *mut c_void = std::ptr::null_mut();
        if !fam.is_null() {
            let style = if bold { 1 } else { 0 };
            let _ = GdipCreateFont(fam, size, style, 2, &mut font);
        }
        (fam, font)
    }

    unsafe fn measure_text_size(gfx: *mut c_void, text: &str, max_w: f32, size: f32, bold: bool, display: bool) -> (f32, f32) {
        let wide: Vec<u16> = text.encode_utf16().collect();
        if wide.is_empty() {
            return (0.0, 0.0);
        }
        let (fam, font) = make_font(display, size, bold);
        if font.is_null() {
            if !fam.is_null() {
                let _ = GdipDeleteFontFamily(fam);
            }
            return (0.0, 0.0);
        }
        let mut fmt: *mut c_void = std::ptr::null_mut();
        let _ = GdipCreateStringFormat(0, 0, &mut fmt);
        if !fmt.is_null() {
            let _ = GdipSetStringFormatAlign(fmt, 1);
            let _ = GdipSetStringFormatLineAlign(fmt, 0);
        }
        let layout = FRect { x: 0.0, y: 0.0, w: max_w, h: 400.0 };
        let mut bounds = FRect::default();
        let mut fitted: i32 = 0;
        let mut lines: i32 = 0;
        let _ = GdipMeasureString(
            gfx,
            wide.as_ptr(),
            wide.len() as i32,
            font,
            &layout,
            fmt,
            &mut bounds,
            &mut fitted,
            &mut lines,
        );
        if !fmt.is_null() {
            let _ = GdipDeleteStringFormat(fmt);
        }
        let _ = GdipDeleteFont(font);
        if !fam.is_null() {
            let _ = GdipDeleteFontFamily(fam);
        }
        (bounds.w, bounds.h)
    }

    unsafe fn draw_text_styled(
        gfx: *mut c_void,
        text: &str,
        rect: FRect,
        size: f32,
        bold: bool,
        display: bool,
        color: u32,
        halign: i32,
        soft_shadow: bool,
        s: f32,
    ) {
        let wide: Vec<u16> = text.encode_utf16().collect();
        if wide.is_empty() {
            return;
        }
        let (fam, font) = make_font(display, size, bold);
        if font.is_null() {
            if !fam.is_null() {
                let _ = GdipDeleteFontFamily(fam);
            }
            return;
        }
        let mut fmt: *mut c_void = std::ptr::null_mut();
        let _ = GdipCreateStringFormat(0, 0, &mut fmt);
        if !fmt.is_null() {
            let _ = GdipSetStringFormatAlign(fmt, halign);
            let _ = GdipSetStringFormatLineAlign(fmt, 1);
        }
                if soft_shadow {
            let passes: [(f32, f32, u32); 4] = [
                (0.0, 0.0, 0x20000000),
                (0.0, 6.0 * s, 0x26000000),
                (0.0, 3.0 * s, 0x38000000),
                (0.0, 1.3 * s, 0x4D000000),
            ];
            for (dx, dy, scol) in passes {
                let mut sbr: *mut c_void = std::ptr::null_mut();
                if GdipCreateSolidFill(scol, &mut sbr) == 0 && !sbr.is_null() {
                    let sr = FRect { x: rect.x + dx, y: rect.y + dy, w: rect.w, h: rect.h };
                    let _ = GdipDrawString(gfx, wide.as_ptr(), wide.len() as i32, font, &sr, fmt, sbr);
                    let _ = GdipDeleteBrush(sbr);
                }
            }
        }

        let mut br: *mut c_void = std::ptr::null_mut();
        if GdipCreateSolidFill(color, &mut br) == 0 && !br.is_null() {
            let _ = GdipDrawString(gfx, wide.as_ptr(), wide.len() as i32, font, &rect, fmt, br);
            let _ = GdipDeleteBrush(br);
        }
        if !fmt.is_null() {
            let _ = GdipDeleteStringFormat(fmt);
        }
        let _ = GdipDeleteFont(font);
        if !fam.is_null() {
            let _ = GdipDeleteFontFamily(fam);
        }
    }

    fn last_controls_rgn_store() -> &'static Mutex<Vec<(i32, i32, i32, i32, i32)>> {
        static RGN: std::sync::OnceLock<Mutex<Vec<(i32, i32, i32, i32, i32)>>> = std::sync::OnceLock::new();
        RGN.get_or_init(|| Mutex::new(Vec::new()))
    }

    fn push_rgn_spec(specs: &mut Vec<(i32, i32, i32, i32, i32)>, r: FRect, radius: f32, pad: f32) {
        let l = (r.x - pad).floor() as i32;
        let t = (r.y - pad).floor() as i32;
        let ri = (r.x + r.w + pad).ceil() as i32 + 1;
        let b = (r.y + r.h + pad).ceil() as i32 + 1;
        let d = ((radius + pad) * 2.0).round().max(0.0) as i32;
        specs.push((l, t, ri, b, d));
    }

    unsafe fn apply_controls_region(hwnd: HWND, specs: Vec<(i32, i32, i32, i32, i32)>) {
        use windows::Win32::Graphics::Gdi::{
            CombineRgn, CreateRectRgn, CreateRoundRectRgn, SetWindowRgn, RGN_OR,
        };
        let mut last = match last_controls_rgn_store().lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        if *last == specs {
            return;
        }
        let combined = CreateRectRgn(0, 0, 0, 0);
        for &(l, t, ri, b, d) in &specs {
            let part = if d > 0 {
                CreateRoundRectRgn(l, t, ri, b, d, d)
            } else {
                CreateRectRgn(l, t, ri, b)
            };
            if !part.is_invalid() {
                let _ = CombineRgn(Some(combined), Some(combined), Some(part), RGN_OR);
                let _ = DeleteObject(part.into());
            }
        }
        if SetWindowRgn(hwnd, Some(combined), true) == 0 {
            let _ = DeleteObject(combined.into());
        } else {
            *last = specs;
        }
    }

    unsafe fn render_controls_layered(hwnd: HWND) {
        let wall_raw = NATIVE_SLEEP_HWND.load(Ordering::Relaxed);
        if wall_raw != 0 && wall_raw != (hwnd.0 as isize) {
            render_controls_to_dc(HWND(wall_raw as *mut c_void), None, false);
        }
        render_controls_to_dc(hwnd, None, true);
    }

    unsafe fn render_controls_to_dc(hwnd: HWND, target_dc_opt: Option<HDC>, apply_rgn: bool) {
        let mw = SLEEP_WIN_W.load(Ordering::Relaxed).max(1);
        let mh = SLEEP_WIN_H.load(Ordering::Relaxed).max(1);
        let mx = SLEEP_WIN_ORIGIN_X.load(Ordering::Relaxed);
        let my = SLEEP_WIN_ORIGIN_Y.load(Ordering::Relaxed);
        let s = dpi_scale();

        let drag_y = SLEEP_DRAG_OFFSET_Y.load(Ordering::Relaxed);
        let rects = compute_rects(mw, mh, s, drag_y);
        if let Ok(mut rg) = ui_rects_store().lock() {
            *rg = rects;
        }

        let own_dc = target_dc_opt.is_none();
        let target_dc = match target_dc_opt {
            Some(dc) => dc,
            None => GetDC(Some(hwnd)),
        };
        let mem_dc = CreateCompatibleDC(Some(target_dc));
        let mem_bmp = CreateCompatibleBitmap(target_dc, mw, mh);
        let old_bmp = SelectObject(mem_dc, mem_bmp.into());

        // Pre-fill mem_dc with the exact cached cover-fit wallpaper so glass pills &
        // anti-aliased edges blend seamlessly without WS_EX_LAYERED / UpdateLayeredWindow
        // (which DWM refuses to composite on cross-process WS_CHILD windows inside Progman).
        let mut bg_blitted = false;
        if let Ok(bg_guard) = bg_cache_store().lock() {
            if let Some((bg_dc_raw, bg_bmp_raw)) = *bg_guard {
                let bg_dc = HDC(bg_dc_raw as *mut c_void);
                let bg_bmp = HBITMAP(bg_bmp_raw as *mut c_void);
                bg_blitted = BitBlt(mem_dc, 0, 0, mw, mh, Some(bg_dc), 0, 0, SRCCOPY).is_ok();
                if !bg_blitted && bg_dc_raw == 0 && !bg_bmp.is_invalid() {
                    let tmp_dc = CreateCompatibleDC(Some(target_dc));
                    let prev_tmp = SelectObject(tmp_dc, bg_bmp.into());
                    bg_blitted = BitBlt(mem_dc, 0, 0, mw, mh, Some(tmp_dc), 0, 0, SRCCOPY).is_ok();
                    let _ = SelectObject(tmp_dc, prev_tmp);
                    let _ = DeleteDC(tmp_dc);
                }
            }
        }
        if !bg_blitted {
            let brush = windows::Win32::Graphics::Gdi::CreateSolidBrush(windows::Win32::Foundation::COLORREF(0x00160D09));
            let fill_r = RECT { left: 0, top: 0, right: mw, bottom: mh };
            let _ = windows::Win32::Graphics::Gdi::FillRect(mem_dc, &fill_r, brush);
            let _ = DeleteObject(brush.into());
        }

        ensure_gdiplus();
        let mut gfx: *mut c_void = std::ptr::null_mut();
        let mut rgn_specs: Vec<(i32, i32, i32, i32, i32)> = Vec::with_capacity(8);
        let mut draw_ok = false;
        if GdipCreateFromHDC(mem_dc.0, &mut gfx) == 0 && !gfx.is_null() {
            draw_ok = true;
            let _ = GdipSetSmoothingMode(gfx, 4);
            let _ = GdipSetPixelOffsetMode(gfx, 2);
            let _ = GdipSetTextRenderingHint(gfx, 3);

                let hover = SLEEP_HOVER_ID.load(Ordering::Relaxed);
                let press = SLEEP_PRESS_ID.load(Ordering::Relaxed);
                let dragging = SLEEP_DRAGGING.load(Ordering::Relaxed);
                let cx = (mw as f32) * 0.5;
                let phase = (SLEEP_ANIM_PHASE.load(Ordering::Relaxed) as f32) * 0.14;
                let pulse = (phase.sin() * 0.5 + 0.5).clamp(0.0, 1.0);

                                let elapsed = SLEEP_START_INSTANT
                    .get()
                    .and_then(|m| m.lock().ok().map(|i| i.elapsed().as_secs()))
                    .unwrap_or(0);
                let hours = elapsed / 3600;
                let mins = (elapsed % 3600) / 60;
                let secs = elapsed % 60;
                let time_txt = if hours > 0 {
                    format!("{hours}:{mins:02}:{secs:02}")
                } else {
                    format!("{mins:02}:{secs:02}")
                };
                let pill_w = if hours > 0 { 200.0 * s } else { 174.0 * s };
                let pill_h = 38.0 * s;
                let pill_r = FRect { x: cx - pill_w * 0.5, y: 26.0 * s, w: pill_w, h: pill_h };
                push_rgn_spec(&mut rgn_specs, pill_r, 19.0 * s, 0.0);
                draw_glass_surface(gfx, pill_r, 19.0 * s, 0x900E1420, 0x7A080C14, 0x36FFFFFF, 1.0 * s, 36, 0.50, s);

                let moon_a = ((0xC8 as f32) + pulse * (0x37 as f32)) as u32;
                draw_moon_icon(gfx, pill_r.x + 21.0 * s, pill_r.y + pill_r.h * 0.5, 6.2 * s, (moon_a << 24) | 0x007DD3FC);

                draw_text_styled(
                    gfx,
                    "SLEEP",
                    FRect { x: pill_r.x + 33.0 * s, y: pill_r.y, w: 46.0 * s, h: pill_r.h },
                    11.0 * s,
                    true,
                    false,
                    0xB8CBD5E1,
                    0,
                    false,
                    s,
                );

                let div_x = pill_r.x + 84.0 * s;
                let mut dpen: *mut c_void = std::ptr::null_mut();
                if GdipCreatePen1(0x36FFFFFF, 1.0 * s, 2, &mut dpen) == 0 && !dpen.is_null() {
                    let _ = GdipDrawLine(gfx, dpen, div_x, pill_r.y + 10.0 * s, div_x, pill_r.y + pill_r.h - 10.0 * s);
                    let _ = GdipDeletePen(dpen);
                }

                draw_mono_text(
                    gfx,
                    &time_txt,
                    FRect { x: div_x + 8.0 * s, y: pill_r.y, w: pill_r.x + pill_r.w - (div_x + 8.0 * s) - 10.0 * s, h: pill_r.h },
                    15.0 * s,
                    true,
                    0xFFFFFFFF,
                    1,
                );


                let mut st = SystemTime::default();
                GetLocalTime(&mut st);
                let use_24h = match SLEEP_CLOCK_FORMAT_MODE.load(Ordering::Relaxed) {
                    1 => false,
                    2 => true,
                    _ => is_system_24h_clock(),
                };
                let (clock_txt, meridiem) = if use_24h {
                    (format!("{:02}:{:02}", st.hour, st.minute), None)
                } else {
                    let h12 = match st.hour % 12 {
                        0 => 12,
                        h => h,
                    };
                    (
                        format!("{:02}:{:02}", h12, st.minute),
                        Some(if st.hour >= 12 { "PM" } else { "AM" }),
                    )
                };
                let days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
                let months = ["", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
                let weekday_txt = days.get(st.day_of_week as usize).copied().unwrap_or("");
                let month_day_txt = format!(
                    "{} {}",
                    months.get(st.month as usize).copied().unwrap_or(""),
                    st.day
                );
                let clock_top = (mh as f32) * 0.25;
                let (cw, _) = measure_text_size(gfx, &clock_txt, 560.0 * s, 108.0 * s, true, true);
                let clock_rgn_w = cw + if meridiem.is_some() { 82.0 * s } else { 24.0 * s };
                let clock_rgn_x = if meridiem.is_some() { cx - cw * 0.5 - 12.0 * s } else { cx - clock_rgn_w * 0.5 };
                push_rgn_spec(
                    &mut rgn_specs,
                    FRect { x: clock_rgn_x, y: clock_top + 6.0 * s, w: clock_rgn_w, h: 108.0 * s },
                    18.0 * s,
                    0.0,
                );
                let clock_r = FRect { x: 0.0, y: clock_top, w: mw as f32, h: 122.0 * s };
                draw_text_styled(gfx, &clock_txt, clock_r, 108.0 * s, true, true, 0xFFFFFFFF, 1, true, s);
                if let Some(ampm) = meridiem {
                    let ampm_r = FRect {
                        x: cx + cw * 0.5 + 4.0 * s,
                        y: clock_top + 64.0 * s,
                        w: 64.0 * s,
                        h: 34.0 * s,
                    };
                    draw_text_styled(gfx, ampm, ampm_r, 23.0 * s, true, false, 0xECFFFFFF, 0, true, s);
                }
                let date_font_sz = 16.5 * s;
                let sep_txt = "\u{00B7}";
                let (ww, _) = measure_text_size(gfx, weekday_txt, 400.0 * s, date_font_sz, true, false);
                let (sw, _) = measure_text_size(gfx, sep_txt, 40.0 * s, date_font_sz, false, false);
                let (dw, _) = measure_text_size(gfx, &month_day_txt, 400.0 * s, date_font_sz, false, false);
                let sep_gap = 4.0 * s;
                let date_content_w = ww + sep_gap + sw + sep_gap + dw;
                let date_pill_w = date_content_w + 40.0 * s;
                let date_pill_h = 32.0 * s;
                let date_pill = FRect {
                    x: cx - date_pill_w * 0.5,
                    y: clock_top + 122.0 * s,
                    w: date_pill_w,
                    h: date_pill_h,
                };
                push_rgn_spec(&mut rgn_specs, date_pill, 16.0 * s, 0.0);
                draw_glass_surface(gfx, date_pill, 16.0 * s, 0x900E1420, 0x7A080C14, 0x36FFFFFF, 1.0 * s, 34, 0.45, s);
                let tx = date_pill.x + 20.0 * s;
                draw_text_styled(gfx, weekday_txt, FRect { x: tx, y: date_pill.y, w: ww, h: date_pill.h }, date_font_sz, true, false, 0xFFFFFFFF, 1, false, s);
                draw_text_styled(gfx, sep_txt, FRect { x: tx + ww + sep_gap, y: date_pill.y, w: sw, h: date_pill.h }, date_font_sz, false, false, 0xB8E2E8F0, 1, false, s);
                draw_text_styled(gfx, &month_day_txt, FRect { x: tx + ww + sep_gap + sw + sep_gap, y: date_pill.y, w: dw, h: date_pill.h }, date_font_sz, false, false, 0xDCE2E8F0, 1, false, s);

                let cfg = lock_wallpaper::load_config();
                if cfg.quotes_enabled {
                    if let Some((q_text, q_author)) = SLEEP_QUOTE_TEXT
                        .get()
                        .and_then(|m| m.lock().ok().and_then(|g| g.clone()))
                    {
                        let quoted = format!("\u{201C}{q_text}\u{201D}");
                        let author_line = format!("— {q_author}");
                        let max_text_w = ((mw as f32) * 0.62).clamp(480.0 * s, 840.0 * s);
                        let (tw, th) = measure_text_size(gfx, &quoted, max_text_w, 15.0 * s, false, false);
                        let (aw, _) = measure_text_size(gfx, &author_line, max_text_w, 12.0 * s, true, false);
                        let card_w = (tw.max(aw) + 60.0 * s).clamp(320.0 * s, max_text_w + 60.0 * s);
                        let text_h = th.clamp(22.0 * s, 68.0 * s);
                        let card_h = text_h + 44.0 * s;
                        let qy = match cfg.quote_position.as_str() {
                            "top" => 74.0 * s,
                            "center" => date_pill.y + date_pill.h + 18.0 * s,
                            _ => rects.icons.y - card_h - 20.0 * s,
                        };
                        let qr = FRect { x: cx - card_w * 0.5, y: qy, w: card_w, h: card_h };
                        push_rgn_spec(&mut rgn_specs, qr, 18.0 * s, 0.0);
                        draw_glass_surface(
                            gfx,
                            qr,
                            18.0 * s,
                            0x900E1420,
                            0x7A080C14,
                            0x36FFFFFF,
                            1.0 * s,
                            36,
                            0.55,
                            s,
                        );
                        draw_text_styled(
                            gfx,
                            &quoted,
                            FRect { x: qr.x + 26.0 * s, y: qr.y + 11.0 * s, w: qr.w - 52.0 * s, h: text_h + 6.0 * s },
                            15.0 * s,
                            false,
                            false,
                            0xFAFFFFFF,
                            1,
                            false,
                            s,
                        );
                        draw_text_styled(
                            gfx,
                            &author_line,
                            FRect { x: qr.x + 26.0 * s, y: qr.y + text_h + 17.0 * s, w: qr.w - 52.0 * s, h: 20.0 * s },
                            12.0 * s,
                            true,
                            false,
                            0xD9CBD5E1,
                            1,
                            false,
                            s,
                        );
                    }
                }


                let icons_hidden = win_wallpaper::DESKTOP_ICONS_HIDDEN_FLAG.load(Ordering::Relaxed);
                let (icons_top, icons_bot, icons_border, icons_hi) = if press == HIT_ICONS {
                    (0xB00A0E17, 0x99060910, 0x6EFFFFFF, 40u8)
                } else if hover == HIT_ICONS {
                    (0xA6172030, 0x8F0E1420, 0x56FFFFFF, 38u8)
                } else {
                    (0x900E1420, 0x7A080C14, 0x36FFFFFF, 34u8)
                };
                push_rgn_spec(&mut rgn_specs, rects.icons, 15.0 * s, 0.0);
                draw_glass_surface(gfx, rects.icons, 15.0 * s, icons_top, icons_bot, icons_border, 1.0 * s, icons_hi, 0.48, s);
                
                                let eye_col = if icons_hidden { 0xFF38BDF8 } else { 0xFF34D399 };
                draw_eye_icon(
                    gfx,
                    rects.icons.x + 21.0 * s,
                    rects.icons.y + rects.icons.h * 0.5,
                    s,
                    icons_hidden,
                    eye_col,
                    icons_top | 0xFF000000,
                );
                draw_text_styled(
                    gfx,
                    if icons_hidden { "Icons Hidden" } else { "Icons Shown" },
                    FRect { x: rects.icons.x + 31.0 * s, y: rects.icons.y, w: rects.icons.w - 39.0 * s, h: rects.icons.h },
                    12.0 * s,
                    true,
                    false,
                    0xF5F8FAFC,
                    1,
                    false,
                    s,
                );


                let start_active = press == HIT_START || dragging;
                let (st_top, st_bot, st_border, st_hi) = if start_active {
                    (0xB50D121E, 0x9E070B13, 0x80FFFFFF, 46u8)
                } else if hover == HIT_START {
                    (0xAB172030, 0x940E1420, 0x66FFFFFF, 44u8)
                } else {
                    (0x940E1420, 0x7E080C14, 0x36FFFFFF, 36u8)
                };
                push_rgn_spec(&mut rgn_specs, rects.start, 20.0 * s, 0.0);
                push_rgn_spec(&mut rgn_specs, FRect { x: cx - 18.0 * s, y: rects.start.y - 24.0 * s, w: 36.0 * s, h: 24.0 * s }, 8.0 * s, 0.0);
                draw_glass_surface(gfx, rects.start, 20.0 * s, st_top, st_bot, st_border, 1.0 * s, st_hi, 0.58, s);
                draw_text_styled(
                    gfx,
                    "Swipe up to start grind today",
                    FRect { x: rects.start.x + 12.0 * s, y: rects.start.y, w: rects.start.w - 24.0 * s, h: rects.start.h },
                    13.0 * s,
                    true,
                    false,
                    0xFFFFFFFF,
                    1,
                    false,
                    s,
                );
                let bob = phase.sin() * 2.2 * s;
                let ch_y = rects.start.y - 14.0 * s + bob;
                let ch_col = if hover == HIT_START || start_active { 0xFFFFFFFF } else { 0xF0F8FAFC };
                draw_chevron(gfx, cx, ch_y + 1.2 * s, 7.0 * s, 4.4 * s, 0x66000000, 3.2 * s);
                draw_chevron(gfx, cx, ch_y, 7.0 * s, 4.4 * s, ch_col, 2.0 * s);


                if SLEEP_PASSWORD_OPEN.load(Ordering::Relaxed) {
                    push_rgn_spec(&mut rgn_specs, rects.pass_card, 20.0 * s, 0.0);
                    draw_glass_surface(gfx, rects.pass_card, 20.0 * s, 0xEB111622, 0xE0090D16, 0x36FFFFFF, 1.0 * s, 36, 1.1, s);
                    if SLEEP_FORGOT_CONFIRM.load(Ordering::Relaxed) {
                        draw_text_styled(
                            gfx,
                            "Reset Local Session?",
                            FRect { x: rects.pass_card.x + 18.0 * s, y: rects.pass_card.y + 16.0 * s, w: rects.pass_card.w - 36.0 * s, h: 26.0 * s },
                            15.0 * s,
                            true,
                            false,
                            0xFFFCD34D,
                            1,
                            false,
                            s,
                        );
                        draw_text_styled(
                            gfx,
                            "Clears cached login & Fast Unlock on this PC\nand reopens Sign In. Cloud data stays safe.",
                            FRect { x: rects.pass_card.x + 20.0 * s, y: rects.pass_card.y + 52.0 * s, w: rects.pass_card.w - 40.0 * s, h: 66.0 * s },
                            12.0 * s,
                            false,
                            false,
                            0xDCE2E8F0,
                            1,
                            false,
                            s,
                        );
                        draw_rounded_rect(gfx, rects.reset_back, 10.0 * s, if hover == HIT_RESET_BACK { 0x38FFFFFF } else { 0x1EFFFFFF }, 0x30FFFFFF, 1.0 * s);
                        draw_text_styled(gfx, "Back", rects.reset_back, 12.5 * s, true, false, 0xFFF8FAFC, 1, false, s);
                        draw_rounded_rect(gfx, rects.reset_confirm, 10.0 * s, if hover == HIT_RESET_CONFIRM { 0xFFF43F5E } else { 0xFFE11D48 }, 0x00000000, 0.0);
                        draw_text_styled(gfx, "Reset & Sign in", rects.reset_confirm, 12.5 * s, true, false, 0xFFFFFFFF, 1, false, s);
                    } else {
                        draw_text_styled(
                            gfx,
                            "Enter GrindBoard Password",
                            FRect { x: rects.pass_card.x + 18.0 * s, y: rects.pass_card.y + 14.0 * s, w: rects.pass_card.w - 36.0 * s, h: 24.0 * s },
                            13.5 * s,
                            true,
                            false,
                            0xFFF8FAFC,
                            1,
                            false,
                            s,
                        );
                        draw_rounded_rect(gfx, rects.pass_box, 10.0 * s, 0xC40B101B, 0x6E38BDF8, 1.2 * s);
                        let pw_visible = SLEEP_PASSWORD_VISIBLE.load(Ordering::Relaxed);
                        let pw_raw = pass_text_store().lock().map(|t| t.clone()).unwrap_or_default();
                        let pw_len = pw_raw.chars().count();
                        let caret_on = (SLEEP_ANIM_PHASE.load(Ordering::Relaxed) / 10) % 2 == 0;
                        let display_pw = if pw_len == 0 {
                            if caret_on { "Type password...|" } else { "Type password..." }.to_string()
                        } else if pw_visible {
                            let chars: Vec<char> = pw_raw.chars().collect();
                            let tail: String = if chars.len() > 26 {
                                chars[chars.len() - 26..].iter().collect()
                            } else {
                                pw_raw
                            };
                            if caret_on { format!("{tail}|") } else { tail }
                        } else {
                            let dots: String = std::iter::repeat('•').take(pw_len.min(32)).collect();
                            if caret_on { format!("{dots}|") } else { dots }
                        };
                        draw_text_styled(
                            gfx,
                            &display_pw,
                            FRect { x: rects.pass_box.x + 12.0 * s, y: rects.pass_box.y, w: rects.pass_box.w - 46.0 * s, h: rects.pass_box.h },
                            13.5 * s,
                            false,
                            false,
                            if pw_len == 0 { 0x9994A3B8 } else { 0xFFFFFFFF },
                            0,
                            false,
                            s,
                        );
                        if hover == HIT_PASS_EYE {
                            draw_rounded_rect(gfx, rects.pass_eye, 7.0 * s, 0x26FFFFFF, 0x00000000, 0.0);
                        }
                        draw_eye_icon(
                            gfx,
                            rects.pass_eye.x + rects.pass_eye.w * 0.5,
                            rects.pass_eye.y + rects.pass_eye.h * 0.5,
                            s * 0.95,
                            !pw_visible,
                            if hover == HIT_PASS_EYE { 0xFFE0F2FE } else { 0xB8CBD5E1 },
                            0xC40B101B,
                        );
                        let err_txt = error_store().lock().map(|e| e.clone()).unwrap_or_default();
                        if !err_txt.is_empty() {
                            draw_text_styled(
                                gfx,
                                &err_txt,
                                FRect { x: rects.pass_card.x + 18.0 * s, y: rects.pass_box.y + 42.0 * s, w: rects.pass_card.w - 36.0 * s, h: 20.0 * s },
                                11.0 * s,
                                true,
                                false,
                                0xFFFCA5A5,
                                1,
                                false,
                                s,
                            );
                        }
                        let is_verifying = SLEEP_VERIFYING.load(Ordering::Relaxed);
                        let anim_dots = match (SLEEP_ANIM_PHASE.load(Ordering::Relaxed) / 6) % 4 {
                            0 => "",
                            1 => ".",
                            2 => "..",
                            _ => "...",
                        };
                        draw_rounded_rect(gfx, rects.pass_cancel, 10.0 * s, if is_verifying { 0x10FFFFFF } else if hover == HIT_PASS_CANCEL { 0x38FFFFFF } else { 0x1EFFFFFF }, 0x30FFFFFF, 1.0 * s);
                        draw_text_styled(gfx, "Cancel", rects.pass_cancel, 12.5 * s, true, false, if is_verifying { 0x80F1F5F9 } else { 0xFFF1F5F9 }, 1, false, s);
                        draw_rounded_rect(
                            gfx,
                            rects.pass_submit,
                            10.0 * s,
                            if is_verifying { 0xCC0284C7 } else if hover == HIT_PASS_SUBMIT { 0xFF7DD3FC } else { 0xFF38BDF8 },
                            0x00000000,
                            0.0,
                        );
                        let submit_label = if is_verifying {
                            format!("Checking{anim_dots}")
                        } else {
                            "Unlock".to_string()
                        };
                        draw_text_styled(gfx, &submit_label, rects.pass_submit, 12.5 * s, true, false, if is_verifying { 0xFFF8FAFC } else { 0xFF0B1120 }, 1, false, s);
                        draw_text_styled(
                            gfx,
                            "Forgot password? Reset & Sign in",
                            rects.pass_forgot,
                            11.0 * s,
                            false,
                            false,
                            if hover == HIT_PASS_FORGOT { 0xFFBAE6FD } else { 0xFF94A3B8 },
                            1,
                            false,
                            s,
                        );
                    }
                }

                // Read-only Local App Time pill & unfocused summary card (only when tracking is enabled)
                if app_time_tracker::is_enabled() {
                    let fmt_hm = |secs: u64| -> String {
                        let h = secs / 3600;
                        let m = (secs % 3600) / 60;
                        if h > 0 { format!("{h}h {m}m") } else { format!("{m}m") }
                    };
                    let open = SLEEP_APP_TIME_OPEN.load(Ordering::Relaxed);
                    let (t_top, t_bot, t_border) = if open || press == HIT_APP_TIME {
                        (0xB5102028, 0x9E091319, 0x7034D399)
                    } else if hover == HIT_APP_TIME {
                        (0xAB172030, 0x940E1420, 0x6634D399)
                    } else {
                        (0x900E1420, 0x7A080C14, 0x36FFFFFF)
                    };
                    push_rgn_spec(&mut rgn_specs, rects.app_time, 16.0 * s, 0.0);
                    draw_glass_surface(gfx, rects.app_time, 16.0 * s, t_top, t_bot, t_border, 1.0 * s, 36, 0.50, s);
                    draw_text_styled(gfx, "App Time", rects.app_time, 11.5 * s, true, false, if open { 0xFF6EE7B7 } else { 0xF0F8FAFC }, 1, false, s);

                    if open {
                        let st = app_time_tracker::get_stats("today");
                        let panel_w = 248.0 * s;
                        let panel_h = 128.0 * s;
                        let panel = FRect {
                            x: cx - panel_w * 0.5,
                            y: rects.app_time.y - panel_h - 10.0 * s,
                            w: panel_w,
                            h: panel_h,
                        };
                        push_rgn_spec(&mut rgn_specs, panel, 16.0 * s, 0.0);
                        draw_glass_surface(gfx, panel, 16.0 * s, 0xE60B101B, 0xD8070B13, 0x40FFFFFF, 1.0 * s, 32, 0.85, s);
                        draw_text_styled(gfx, "Today (Local)", FRect { x: panel.x + 14.0 * s, y: panel.y + 10.0 * s, w: panel_w - 28.0 * s, h: 18.0 * s }, 11.0 * s, true, false, 0xFF6EE7B7, 0, false, s);
                        let lines = [
                            ("Focus Apps", fmt_hm(st.total_focus_seconds), 0xFF7DD3FC),
                            ("Sleep (Unfocused)", fmt_hm(st.sleep_seconds), 0xFFA5B4FC),
                            ("Idle", fmt_hm(st.idle_seconds), 0xFFFCD34D),
                            ("Other Apps", fmt_hm(st.other_seconds), 0xFFCBD5E1),
                        ];
                        for (i, (label, val, col)) in lines.iter().enumerate() {
                            let ry = panel.y + (34.0 + (i as f32) * 21.0) * s;
                            draw_text_styled(gfx, label, FRect { x: panel.x + 14.0 * s, y: ry, w: 130.0 * s, h: 18.0 * s }, 11.0 * s, false, false, 0xDCE2E8F0, 0, false, s);
                            draw_text_styled(gfx, val, FRect { x: panel.x + panel_w - 94.0 * s, y: ry, w: 80.0 * s, h: 18.0 * s }, 11.0 * s, true, false, *col, 2, false, s);
                        }
                    }
                }

            let _ = GdipDeleteGraphics(gfx);
        }
        let _ = windows::Win32::Graphics::Gdi::GdiFlush();

        if !SLEEP_SESSION_PIX_LOGGED.swap(true, Ordering::Relaxed) {
            let has_custom_wp = lock_wallpaper::active_wallpaper_path().is_some();
            let px_out = windows::Win32::Graphics::Gdi::GetPixel(mem_dc, 10, 10).0;
            let px_pill = windows::Win32::Graphics::Gdi::GetPixel(
                mem_dc,
                (rects.icons.x + 12.0 * s) as i32,
                (rects.icons.y + rects.icons.h * 0.5) as i32,
            )
            .0;
            let out_argb = (
                (px_out >> 24) & 0xFF,
                px_out & 0xFF,
                (px_out >> 8) & 0xFF,
                (px_out >> 16) & 0xFF,
            );
            let pill_argb = (
                (px_pill >> 24) & 0xFF,
                px_pill & 0xFF,
                (px_pill >> 8) & 0xFF,
                (px_pill >> 16) & 0xFF,
            );
            sleep_log(&format!(
                "[sleep-diag] has_custom_wp={has_custom_wp} bg_blitted={bg_blitted} draw_ok={draw_ok} pill_argb={pill_argb:?} outside_argb={out_argb:?} glass_alpha=0x90..0x7A"
            ));
        }

        if apply_rgn {
            apply_controls_region(hwnd, rgn_specs);
        }

        let blit_res = BitBlt(target_dc, 0, 0, mw, mh, Some(mem_dc), 0, 0, SRCCOPY);
        let ok = draw_ok && blit_res.is_ok();
        if apply_rgn {
            static RGN_BLIT_LOGGED: AtomicBool = AtomicBool::new(false);
            if !RGN_BLIT_LOGGED.swap(true, Ordering::Relaxed) || !ok {
                let vis = windows::Win32::UI::WindowsAndMessaging::IsWindowVisible(hwnd).as_bool();
                let mut rc = RECT::default();
                let _ = windows::Win32::UI::WindowsAndMessaging::GetWindowRect(hwnd, &mut rc);
                sleep_log(&format!(
                    "[sleep] Window B BitBlt ok={ok} bg_blitted={bg_blitted} size={mw}x{mh} pos=({mx},{my}) vis={vis} rect=({},{},{},{}) err={blit_res:?}",
                    rc.left, rc.top, rc.right, rc.bottom
                ));
            }
            NATIVE_CONTROLS_ULW_OK.store(ok, Ordering::SeqCst);
        } else {
            let cnt = SLEEP_WP_PAINT_LOG_COUNT.fetch_add(1, Ordering::Relaxed);
            if cnt < 5 || !bg_blitted || !ok {
                sleep_log(&format!(
                    "[sleep-wp] WM_PAINT blitted #{cnt} {mw}x{mh} dpi={s:.2} has_bg={bg_blitted} ok={ok}"
                ));
            }
        }

        let _ = SelectObject(mem_dc, old_bmp);
        let _ = DeleteObject(mem_bmp.into());
        let _ = DeleteDC(mem_dc);
        if own_dc {
            let _ = ReleaseDC(Some(hwnd), target_dc);
        }
    }



    unsafe fn refresh_controls(hwnd: HWND) {
        let ctrl_raw = NATIVE_CONTROLS_HWND.load(Ordering::Relaxed);
         let elapsed = SLEEP_START_INSTANT
            .get()
            .and_then(|m| m.lock().ok().map(|i| i.elapsed().as_secs()))
            .unwrap_or(0);
        let next_at = SLEEP_NEXT_QUOTE_AT_SECS.load(Ordering::Relaxed);
        if next_at > 0 && elapsed >= next_at {
            pick_next_quote();
            SLEEP_NEXT_QUOTE_AT_SECS.store(elapsed + next_quote_delay_secs(), Ordering::SeqCst);
        }
        if ctrl_raw != 0 {
            render_controls_layered(HWND(ctrl_raw as *mut c_void));
        } else {
            let _ = InvalidateRect(Some(hwnd), None, false);
        }
    }

    unsafe fn paint_frame(hwnd: HWND) {
        let is_controls = NATIVE_CONTROLS_HWND.load(Ordering::Relaxed) == (hwnd.0 as isize);
        let mut ps = PAINTSTRUCT::default();
        let hdc = BeginPaint(hwnd, &mut ps);
        render_controls_to_dc(hwnd, Some(hdc), is_controls);
        let _ = EndPaint(hwnd, &ps);
    }

    fn finish_unlock(hwnd: HWND, reset_to_login: bool) {
        sleep_log(&format!("[sleep] unlock start (reset={reset_to_login})"));
        if reset_to_login {
            fast_unlock::save_verifier(None);
            if let Some(p) = fast_unlock::pending_reset_flag_path() {
                let _ = atomic_write_bytes(&p, b"1");
            }
        }
        SLEEP_PASSWORD_OPEN.store(false, Ordering::SeqCst);
        SLEEP_PASSWORD_VISIBLE.store(false, Ordering::SeqCst);
        SLEEP_VERIFYING.store(false, Ordering::SeqCst);
        SLEEP_FORGOT_CONFIRM.store(false, Ordering::SeqCst);
        SLEEP_APP_TIME_OPEN.store(false, Ordering::SeqCst);
        SLEEP_DRAGGING.store(false, Ordering::SeqCst);
        SLEEP_DRAG_OFFSET_Y.store(0, Ordering::SeqCst);
        if let Ok(mut p) = pass_text_store().lock() { p.clear(); }
        if let Ok(mut e) = error_store().lock() { e.clear(); }
        win_wallpaper::SLEEP_POWER_SAVE_ACTIVE.store(false, Ordering::SeqCst);
        let wall_raw = NATIVE_SLEEP_HWND.swap(0, Ordering::SeqCst);
        let ctrl_raw = NATIVE_CONTROLS_HWND.swap(0, Ordering::SeqCst);
        NATIVE_CONTROLS_ULW_OK.store(false, Ordering::SeqCst);

        sleep_log("[sleep] destroying native sleep wallpaper & controls hwnds");
        unsafe {
            if ctrl_raw != 0 && ctrl_raw != hwnd.0 as isize {
                let _ = DestroyWindow(HWND(ctrl_raw as *mut c_void));
            }
            if wall_raw != 0 && wall_raw != hwnd.0 as isize {
                let _ = DestroyWindow(HWND(wall_raw as *mut c_void));
            }
            let _ = DestroyWindow(hwnd);
        }

        if let Some(app) = SLEEP_APP_HANDLE.get() {
            let app_clone = app.clone();
            // Build WebView2 off run_on_main_thread to avoid WebView2 synchronous build deadlock
            tauri::async_runtime::spawn(async move {
                recreate_main_after_sleep(&app_clone, reset_to_login);
            });
        }
    }

    fn verify_and_unlock(hwnd: HWND) {
        if SLEEP_VERIFYING.swap(true, Ordering::SeqCst) {
            return;
        }
        let pw = pass_text_store().lock().map(|t| t.clone()).unwrap_or_default();
        if let Some(rec) = fast_unlock::load_verifier() {
            if let Ok(mut e) = error_store().lock() { e.clear(); }
            let target_raw = {
                let c = NATIVE_CONTROLS_HWND.load(Ordering::Relaxed);
                if c != 0 { c } else { hwnd.0 as isize }
            };
            unsafe {
                refresh_controls(HWND(target_raw as *mut c_void));
            }
            // Verify PBKDF2 off the Win32 UI thread so the Sleep Screen stays responsive with live Checking... feedback
            std::thread::spawn(move || {
                let ok = fast_unlock::verify_password(&pw, &rec);
                let target = HWND(target_raw as *mut c_void);
                unsafe {
                    let _ = PostMessageW(
                        Some(target),
                        WM_APP_SLEEP_VERIFY_RESULT,
                        WPARAM(if ok { 1 } else { 0 }),
                        LPARAM(0),
                    );
                }
            });
        } else {
            SLEEP_VERIFYING.store(false, Ordering::SeqCst);
            finish_unlock(hwnd, false);
        }
    }

    unsafe fn handle_move(hwnd: HWND, lx: i32, ly: i32) {
        if SLEEP_DRAGGING.load(Ordering::Relaxed) {
            let start_y = SLEEP_DRAG_START_Y.load(Ordering::Relaxed);
            let dy = (ly - start_y).clamp((-(140.0 * dpi_scale())) as i32, 0);
            SLEEP_DRAG_OFFSET_Y.store(dy, Ordering::SeqCst);
            refresh_controls(hwnd);
            return;
        }
        let hit = hit_test_local(lx, ly);
        let prev = SLEEP_HOVER_ID.swap(hit, Ordering::SeqCst);
        if hit != prev {
            refresh_controls(hwnd);
        }
        let cursor_id = if hit == HIT_PASS_BOX {
            IDC_IBEAM
        } else if hit != HIT_NONE {
            IDC_HAND
        } else {
            IDC_ARROW
        };
        if let Ok(cur) = LoadCursorW(None, cursor_id) {
            let _ = SetCursor(Some(cur));
        }
    }

    unsafe fn focus_sleep_password_box(hwnd: HWND) {
        SLEEP_PASSWORD_FOCUSED.store(true, Ordering::SeqCst);
        let _ = windows::Win32::UI::WindowsAndMessaging::SetForegroundWindow(hwnd);
        if let Ok(parent) = windows::Win32::UI::WindowsAndMessaging::GetParent(hwnd) {
            if !parent.is_invalid()
                && windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow() != hwnd
            {
                let _ = windows::Win32::UI::WindowsAndMessaging::SetForegroundWindow(parent);
            }
        }
        if windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow() != hwnd {
            let shell = windows::Win32::UI::WindowsAndMessaging::GetShellWindow();
            if !shell.is_invalid() {
                let _ = windows::Win32::UI::WindowsAndMessaging::SetForegroundWindow(shell);
            }
        }
        let _ = windows::Win32::UI::Input::KeyboardAndMouse::SetFocus(Some(hwnd));
    }

    unsafe fn handle_down(hwnd: HWND, lx: i32, ly: i32) {
        let hit = hit_test_local(lx, ly);
        if hit == HIT_NONE {
            SLEEP_PASSWORD_FOCUSED.store(false, Ordering::SeqCst);
            return;
        }
        eprintln!("[sleep] hit control id={hit} at ({lx},{ly})");
        SLEEP_PRESS_ID.store(hit, Ordering::SeqCst);
        if hit == HIT_PASS_BOX {
            focus_sleep_password_box(hwnd);
        } else if hit == HIT_START {
            SLEEP_DRAGGING.store(true, Ordering::SeqCst);
            SLEEP_DRAG_START_Y.store(ly, Ordering::SeqCst);
            SLEEP_DRAG_OFFSET_Y.store(0, Ordering::SeqCst);
        }
        refresh_controls(hwnd);
    }

    unsafe fn handle_up(hwnd: HWND, lx: i32, ly: i32) {
        let was_dragging = SLEEP_DRAGGING.swap(false, Ordering::SeqCst);
        let drag_dy = SLEEP_DRAG_OFFSET_Y.swap(0, Ordering::SeqCst);
        let pressed = SLEEP_PRESS_ID.swap(HIT_NONE, Ordering::SeqCst);
        let hit = hit_test_local(lx, ly);
        let swiped_up = was_dragging && drag_dy <= (-(50.0 * dpi_scale())) as i32;

        if pressed == HIT_ICONS && hit == HIT_ICONS {
            if let Some(app) = SLEEP_APP_HANDLE.get() {
                let cur = win_wallpaper::DESKTOP_ICONS_HIDDEN_FLAG.load(Ordering::Relaxed);
                let next_state = apply_desktop_icons_visibility(app, !cur);
                eprintln!("[sleep] toggled desktop icons hidden={}", next_state.enabled);
            }
        } else if pressed == HIT_PASS_EYE && hit == HIT_PASS_EYE {
            let prev = SLEEP_PASSWORD_VISIBLE.load(Ordering::Relaxed);
            SLEEP_PASSWORD_VISIBLE.store(!prev, Ordering::SeqCst);
        } else if pressed == HIT_PASS_BOX && hit == HIT_PASS_BOX {
            focus_sleep_password_box(hwnd);
        } else if (pressed == HIT_START && hit == HIT_START) || swiped_up {
            if fast_unlock::load_verifier().is_some() {
                SLEEP_PASSWORD_OPEN.store(true, Ordering::SeqCst);
                SLEEP_PASSWORD_VISIBLE.store(false, Ordering::SeqCst);
                SLEEP_FORGOT_CONFIRM.store(false, Ordering::SeqCst);
                if let Ok(mut p) = pass_text_store().lock() { p.clear(); }
                if let Ok(mut e) = error_store().lock() { e.clear(); }
                focus_sleep_password_box(hwnd);
            } else {
                finish_unlock(hwnd, false);
                return;
            }
        } else if pressed == HIT_PASS_CANCEL && hit == HIT_PASS_CANCEL {
            if SLEEP_VERIFYING.load(Ordering::Relaxed) {
                return;
            }
            SLEEP_PASSWORD_OPEN.store(false, Ordering::SeqCst);
            SLEEP_PASSWORD_FOCUSED.store(false, Ordering::SeqCst);
            SLEEP_PASSWORD_VISIBLE.store(false, Ordering::SeqCst);
            SLEEP_FORGOT_CONFIRM.store(false, Ordering::SeqCst);
            if let Ok(mut p) = pass_text_store().lock() { p.clear(); }
            if let Ok(mut e) = error_store().lock() { e.clear(); }
        } else if pressed == HIT_PASS_SUBMIT && hit == HIT_PASS_SUBMIT {
            verify_and_unlock(hwnd);
            return;
        } else if pressed == HIT_PASS_FORGOT && hit == HIT_PASS_FORGOT {
            SLEEP_FORGOT_CONFIRM.store(true, Ordering::SeqCst);
        } else if pressed == HIT_RESET_BACK && hit == HIT_RESET_BACK {
            SLEEP_FORGOT_CONFIRM.store(false, Ordering::SeqCst);
        } else if pressed == HIT_RESET_CONFIRM && hit == HIT_RESET_CONFIRM {
            SLEEP_APP_TIME_OPEN.store(false, Ordering::Relaxed);
            finish_unlock(hwnd, true);
            return;
        } else if pressed == HIT_APP_TIME && hit == HIT_APP_TIME {
            let prev = SLEEP_APP_TIME_OPEN.load(Ordering::Relaxed);
            SLEEP_APP_TIME_OPEN.store(!prev, Ordering::SeqCst);
                } else if pressed == HIT_CLOCK && hit == HIT_CLOCK {
            let cur = SLEEP_CLOCK_FORMAT_MODE.load(Ordering::Relaxed);
            let next = match cur {
                0 => if is_system_24h_clock() { 1 } else { 2 },
                1 => 2,
                _ => 1,
            };
            SLEEP_CLOCK_FORMAT_MODE.store(next, Ordering::SeqCst);
        }

        

        refresh_controls(hwnd);
    }

    fn unpack_pt(lparam: LPARAM) -> (i32, i32) {
        let sx = (lparam.0 as u32 & 0xFFFF) as i16 as i32;
        let sy = ((lparam.0 as u32 >> 16) & 0xFFFF) as i16 as i32;
        (sx, sy)
    }

    unsafe extern "system" fn sleep_wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        match msg {
            WM_TIMER => {
                if wparam.0 == 1 {
                    if win_wallpaper::SLEEP_POWER_SAVE_ACTIVE.load(Ordering::Relaxed) {
                        let elapsed = SLEEP_START_INSTANT
                            .get()
                            .and_then(|m| m.lock().ok().map(|i| i.elapsed().as_secs()))
                            .unwrap_or(0);
                        let next_at = SLEEP_NEXT_QUOTE_AT_SECS.load(Ordering::Relaxed);
                        if next_at > 0 && elapsed >= next_at {
                            pick_next_quote();
                            SLEEP_NEXT_QUOTE_AT_SECS.store(elapsed + next_quote_delay_secs(), Ordering::SeqCst);
                        }
                        let ctrl_raw = NATIVE_CONTROLS_HWND.load(Ordering::Relaxed);
                        if ctrl_raw != 0 {
                            let ch = HWND(ctrl_raw as *mut c_void);
                            let vis = windows::Win32::UI::WindowsAndMessaging::IsWindowVisible(ch).as_bool();
                            let iconic = windows::Win32::UI::WindowsAndMessaging::IsIconic(ch).as_bool();
                            static LAST_B_STATE: AtomicU8 = AtomicU8::new(0xFF);
                            let state = ((vis as u8) << 1) | (iconic as u8);
                            if LAST_B_STATE.swap(state, Ordering::Relaxed) != state {
                                sleep_log(&format!("[sleep] Window B state changed: vis={vis} iconic={iconic}"));
                            }
                            if vis && !iconic {
                                render_controls_layered(ch);
                            }
                        }
                    }
                } else if wparam.0 == 2 {
                    let fg = windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow();
                    let cls = {
                        let mut buf = [0u16; 64];
                        let len = windows::Win32::UI::WindowsAndMessaging::GetClassNameW(fg, &mut buf);
                        if len > 0 { String::from_utf16_lossy(&buf[..len as usize]) } else { String::new() }
                    };
                    let on_desktop = fg == hwnd
                        || matches!(cls.as_str(), "Progman" | "WorkerW" | "SHELLDLL_DefView" | "SysListView32");
                    if on_desktop {
                        let next = SLEEP_ANIM_PHASE.fetch_add(1, Ordering::Relaxed) + 1;
                        if next % 2 == 0 {
                            refresh_controls(hwnd);
                        }
                    }
                }
                LRESULT(0)
            }
            windows::Win32::UI::WindowsAndMessaging::WM_SYSCOMMAND => {
                // Ignore Show Desktop / Minimize attempts while Sleep Mode is active
                if (wparam.0 & 0xFFF0) == 0xF020 && win_wallpaper::SLEEP_POWER_SAVE_ACTIVE.load(Ordering::Relaxed) {
                    sleep_log("[sleep] blocked SC_MINIMIZE on sleep window");
                    return LRESULT(0);
                }
                DefWindowProcW(hwnd, msg, wparam, lparam)
            }
            0x0021 => LRESULT(3),

            WM_ERASEBKGND => {
                if NATIVE_SLEEP_HWND.load(Ordering::Relaxed) == (hwnd.0 as isize) {
                    let cnt = SLEEP_WP_ERASE_LOG_COUNT.fetch_add(1, Ordering::Relaxed);
                    if cnt < 5 {
                        sleep_log(&format!("[sleep-wp] WM_ERASEBKGND skipped #{cnt}"));
                    }
                }
                LRESULT(1)
            }
            WM_SETCURSOR => {
                let hit = SLEEP_HOVER_ID.load(Ordering::Relaxed);
                let cur_id = if hit == HIT_PASS_BOX {
                    IDC_IBEAM
                } else if hit != HIT_NONE {
                    IDC_HAND
                } else {
                    IDC_ARROW
                };
                if let Ok(cur) = LoadCursorW(None, cur_id) {
                    let _ = SetCursor(Some(cur));
                }
                LRESULT(1)
            }
            WM_PAINT => {
                paint_frame(hwnd);
                LRESULT(0)
            }
            WM_APP_SLEEP_MOVE => {
                let (sx, sy) = unpack_pt(lparam);
                handle_move(hwnd, sx - SLEEP_WIN_ORIGIN_X.load(Ordering::Relaxed), sy - SLEEP_WIN_ORIGIN_Y.load(Ordering::Relaxed));
                LRESULT(0)
            }
            WM_APP_SLEEP_DOWN => {
                let (sx, sy) = unpack_pt(lparam);
                handle_down(hwnd, sx - SLEEP_WIN_ORIGIN_X.load(Ordering::Relaxed), sy - SLEEP_WIN_ORIGIN_Y.load(Ordering::Relaxed));
                LRESULT(0)
            }
            WM_APP_SLEEP_UP => {
                let (sx, sy) = unpack_pt(lparam);
                handle_up(hwnd, sx - SLEEP_WIN_ORIGIN_X.load(Ordering::Relaxed), sy - SLEEP_WIN_ORIGIN_Y.load(Ordering::Relaxed));
                LRESULT(0)
            }
            WM_MOUSEMOVE => {
                let (lx, ly) = unpack_pt(lparam);
                handle_move(hwnd, lx, ly);
                LRESULT(0)
            }
            WM_LBUTTONDOWN => {
                let (lx, ly) = unpack_pt(lparam);
                handle_down(hwnd, lx, ly);
                LRESULT(0)
            }
            WM_LBUTTONUP => {
                let (lx, ly) = unpack_pt(lparam);
                handle_up(hwnd, lx, ly);
                LRESULT(0)
            }
            WM_APP_SLEEP_KEY => {
                let vk = wparam.0 as u32;
                if SLEEP_VERIFYING.load(Ordering::Relaxed) {
                    return LRESULT(0);
                }
                if vk == 0x08 {
                    if !SLEEP_FORGOT_CONFIRM.load(Ordering::Relaxed) {
                        if let Ok(mut p) = pass_text_store().lock() { p.pop(); }
                    }
                } else if vk == 0x0D {
                    if !SLEEP_FORGOT_CONFIRM.load(Ordering::Relaxed) {
                        verify_and_unlock(hwnd);
                    }
                    return LRESULT(0);
                } else if vk == 0x1B {
                    SLEEP_PASSWORD_OPEN.store(false, Ordering::SeqCst);
                    SLEEP_PASSWORD_VISIBLE.store(false, Ordering::SeqCst);
                    SLEEP_FORGOT_CONFIRM.store(false, Ordering::SeqCst);
                }
                refresh_controls(hwnd);
                LRESULT(0)
            }
            WM_APP_SLEEP_VERIFY_RESULT => {
                SLEEP_VERIFYING.store(false, Ordering::SeqCst);
                if wparam.0 != 0 {
                    finish_unlock(hwnd, false);
                } else {
                    if let Ok(mut e) = error_store().lock() {
                        *e = "Incorrect GrindBoard account password.".to_string();
                    }
                    if let Ok(mut p) = pass_text_store().lock() { p.clear(); }
                    SLEEP_PASSWORD_VISIBLE.store(false, Ordering::SeqCst);
                    refresh_controls(hwnd);
                }
                LRESULT(0)
            }
            WM_APP_SLEEP_CHAR => {
                if SLEEP_VERIFYING.load(Ordering::Relaxed) || SLEEP_FORGOT_CONFIRM.load(Ordering::Relaxed) {
                    return LRESULT(0);
                }
                if let Some(ch) = char::from_u32(wparam.0 as u32) {
                    if let Ok(mut p) = pass_text_store().lock() {
                        if p.chars().count() < 128 {
                            p.push(ch);
                        }
                    }
                    if let Ok(mut e) = error_store().lock() { e.clear(); }
                    refresh_controls(hwnd);
                }
                LRESULT(0)
            }
            WM_CLOSE => {
                let _ = KillTimer(Some(hwnd), 1);
                let _ = KillTimer(Some(hwnd), 2);
                let _ = DestroyWindow(hwnd);
                LRESULT(0)
            }
            WM_DESTROY => {
                let raw = hwnd.0 as isize;
                if NATIVE_SLEEP_HWND.load(Ordering::Relaxed) == raw {
                    free_bg_cache();
                    NATIVE_SLEEP_HWND.store(0, Ordering::SeqCst);
                }
                if NATIVE_CONTROLS_HWND.load(Ordering::Relaxed) == raw {
                    NATIVE_CONTROLS_HWND.store(0, Ordering::SeqCst);
                    if let Ok(mut g) = last_controls_rgn_store().lock() {
                        g.clear();
                    }
                }
                if NATIVE_SLEEP_HWND.load(Ordering::Relaxed) == 0
                    && NATIVE_CONTROLS_HWND.load(Ordering::Relaxed) == 0
                {
                    free_bg_cache();
                    SLEEP_WINDOW_OPENING.store(false, Ordering::SeqCst);
                    PostQuitMessage(0);
                }
                LRESULT(0)
            }
            _ => DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }

    unsafe fn desktop_host_hwnd() -> Option<HWND> {
        let def_host = find_desktop_icons_targets()
            .and_then(|(def_view, _)| {
                windows::Win32::UI::WindowsAndMessaging::GetParent(def_view).ok()
            })
            .filter(|h| !h.is_invalid());
        if def_host.is_some() {
            return def_host;
        }
        let s_win = windows::Win32::UI::WindowsAndMessaging::GetShellWindow();
        if !s_win.is_invalid() {
            return Some(s_win);
        }
        windows::Win32::UI::WindowsAndMessaging::FindWindowW(w!("Progman"), None)
            .ok()
            .filter(|h| !h.is_invalid())
    }

    pub fn open_window(app: &AppHandle) {
        let _ = SLEEP_APP_HANDLE.set(app.clone());
        let _ = error_store();
        let _ = pass_text_store();
        let _ = ui_rects_store();
        let start = SLEEP_START_INSTANT.get_or_init(|| Mutex::new(Instant::now()));
        if let Ok(mut g) = start.lock() {
            *g = Instant::now();
        }
        pick_next_quote();
        SLEEP_NEXT_QUOTE_AT_SECS.store(next_quote_delay_secs(), Ordering::SeqCst);
        
        if focus_if_open() {
            return;
        }
        // Prevent duplicate native sleep windows from React StrictMode / concurrent IPC calls
        if SLEEP_WINDOW_OPENING.swap(true, Ordering::SeqCst) {
            return;
        }
        let (mx, my, mw, mh) = get_primary_monitor_rect(app);
        SLEEP_WIN_ORIGIN_X.store(mx, Ordering::SeqCst);
        SLEEP_WIN_ORIGIN_Y.store(my, Ordering::SeqCst);
        SLEEP_WIN_W.store(mw, Ordering::SeqCst);
        SLEEP_WIN_H.store(mh, Ordering::SeqCst);

        let has_custom_wp = lock_wallpaper::active_wallpaper_path().is_some();
        SLEEP_SESSION_PIX_LOGGED.store(false, Ordering::Relaxed);

        std::thread::spawn(move || unsafe {
            let class_name = w!("GrindBoardNativeSleepWnd");
            let wc = WNDCLASSW {
                lpfnWndProc: Some(sleep_wnd_proc),
                lpszClassName: class_name,
                ..Default::default()
            };
            let _ = RegisterClassW(&wc);

            NATIVE_CONTROLS_ULW_OK.store(false, Ordering::SeqCst);

            let wall_hwnd_opt = if has_custom_wp {
                // Strictly desktop wallpaper layer: create HIDDEN first (no popup flash, no foreground hijack)
                let hwnd_res = CreateWindowExW(
                    windows::Win32::UI::WindowsAndMessaging::WS_EX_LAYERED
                        | WS_EX_TOOLWINDOW
                        | WS_EX_NOACTIVATE,
                    class_name,
                    w!("GrindBoard Sleep"),
                    WS_POPUP | WS_CLIPSIBLINGS | WS_CLIPCHILDREN,
                    mx,
                    my,
                    mw,
                    mh,
                    None,
                    None,
                    None,
                    None,
                );
                let Ok(hwnd) = hwnd_res else {
                    SLEEP_WINDOW_OPENING.store(false, Ordering::SeqCst);
                    sleep_log(&format!("[sleep] Window A CreateWindowExW FAILED err={:?} gle={:?}", hwnd_res, windows::Win32::Foundation::GetLastError()));
                    return;
                };
                sleep_log(&format!("[sleep] Window A CreateWindowExW OK hwnd={:?}", hwnd.0));

                let s = {
                    let hdc = GetDC(Some(hwnd));
                    let dpi = GetDeviceCaps(Some(hdc), LOGPIXELSX);
                    let _ = ReleaseDC(Some(hwnd), hdc);
                    ((dpi as f32) / 96.0).clamp(1.0, 2.5)
                };
                let ds = SLEEP_DPI_SCALE_BITS.get_or_init(|| Mutex::new(1.0));
                if let Ok(mut g) = ds.lock() { *g = s; }

                // Pre-decode & cache cover-fit wallpaper BEFORE showing so first paint is never black
                build_bg_cache(hwnd, mw, mh);

                // Attach strictly behind normal apps & icons using GrindBoard's existing WorkerW helper
                if let Some((progman, workerw)) = win_wallpaper::spawn_and_find_workerw() {
                    let style = WS_CHILD | WS_CLIPSIBLINGS | WS_CLIPCHILDREN;
                    let _ = SetWindowLongPtrW(hwnd, GWL_STYLE, style.0 as isize);
                    let sp_res = SetParent(hwnd, Some(workerw));
                    let mut w_rect = RECT::default();
                    let (lx, ly, tw, th) = if windows::Win32::UI::WindowsAndMessaging::GetWindowRect(workerw, &mut w_rect).is_ok() {
                        (mx - w_rect.left, my - w_rect.top, (w_rect.right - w_rect.left).max(mw), (w_rect.bottom - w_rect.top).max(mh))
                    } else {
                        (mx, my, mw, mh)
                    };
                    let swp_res = SetWindowPos(
                        hwnd,
                        Some(HWND_TOP),
                        lx,
                        ly,
                        tw,
                        th,
                        SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_FRAMECHANGED,
                    );
                    let sla_a = windows::Win32::UI::WindowsAndMessaging::SetLayeredWindowAttributes(
                        hwnd,
                        windows::Win32::Foundation::COLORREF(0),
                        255,
                        windows::Win32::UI::WindowsAndMessaging::LWA_ALPHA,
                    );
                    let vis_a = windows::Win32::UI::WindowsAndMessaging::IsWindowVisible(hwnd).as_bool();
                    let mut rc_a = RECT::default();
                    let _ = windows::Win32::UI::WindowsAndMessaging::GetWindowRect(hwnd, &mut rc_a);
                    sleep_log(&format!(
                        "[sleep] Window A WorkerW={:?} Progman={:?} SetParent={sp_res:?} SWP={swp_res:?} SLA={sla_a:?} vis={vis_a} rect=({},{},{},{}) ({tw}x{th})",
                        workerw.0, progman.0, rc_a.left, rc_a.top, rc_a.right, rc_a.bottom
                    ));
                } else {
                    let swp_res = SetWindowPos(
                        hwnd,
                        Some(HWND_BOTTOM),
                        mx,
                        my,
                        mw,
                        mh,
                        SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_FRAMECHANGED,
                    );
                    sleep_log(&format!("[sleep] WorkerW unavailable; Window A HWND_BOTTOM SWP={swp_res:?} gle={:?}", windows::Win32::Foundation::GetLastError()));
                }
                Some(hwnd)
            } else {
                build_pc_wallpaper_bg_cache(mw, mh);
                NATIVE_SLEEP_HWND.store(0, Ordering::SeqCst);
                let s = {
                    let hdc = GetDC(None);
                    let dpi = GetDeviceCaps(Some(hdc), LOGPIXELSX);
                    let _ = ReleaseDC(None, hdc);
                    ((dpi as f32) / 96.0).clamp(1.0, 2.5)
                };
                let ds = SLEEP_DPI_SCALE_BITS.get_or_init(|| Mutex::new(1.0));
                if let Ok(mut g) = ds.lock() { *g = s; }
                sleep_log("[sleep] PC wallpaper mode active; skipping Window A (using live desktop wallpaper cache for glass pills)");
                None
            };

            // Create Window B — region-clipped WS_CHILD inside Progman/SHELLDLL_DefView's host.
            // Uses plain BitBlt over the cached wallpaper slice (NO WS_EX_LAYERED / UpdateLayeredWindow),
            // so DWM renders 100% crisply AND Win+D minimize + restore work natively with zero flash.
            let shell_owner = desktop_host_hwnd();
            let ctrl_hwnd = CreateWindowExW(
                windows::Win32::UI::WindowsAndMessaging::WS_EX_LAYERED
                    | WS_EX_TOOLWINDOW
                    | WS_EX_NOACTIVATE,
                class_name,
                w!("GrindBoard Sleep Controls"),
                WS_POPUP | WS_CLIPSIBLINGS | WS_CLIPCHILDREN,
                mx,
                my,
                mw,
                mh,
                None,
                None,
                None,
                None,
            );
            let ctrl_ok = match ctrl_hwnd {
                Ok(ch) => {
                    NATIVE_CONTROLS_HWND.store(ch.0 as isize, Ordering::SeqCst);
                    let (sp_b, swp_b) = if let Some(host) = shell_owner {
                        let child_style = WS_CHILD | WS_CLIPSIBLINGS | WS_CLIPCHILDREN;
                        let _ = SetWindowLongPtrW(ch, GWL_STYLE, child_style.0 as isize);
                        let sp = SetParent(ch, Some(host));
                        let mut host_rect = RECT::default();
                        let (lx, ly) = if windows::Win32::UI::WindowsAndMessaging::GetWindowRect(host, &mut host_rect).is_ok() {
                            (mx - host_rect.left, my - host_rect.top)
                        } else {
                            (mx, my)
                        };
                        let swp = SetWindowPos(
                            ch,
                            Some(HWND_TOP),
                            lx,
                            ly,
                            mw,
                            mh,
                            SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_FRAMECHANGED,
                        );
                        (Some(sp), swp)
                    } else {
                        let swp = SetWindowPos(
                            ch,
                            Some(HWND_BOTTOM),
                            mx,
                            my,
                            mw,
                            mh,
                            SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_FRAMECHANGED,
                        );
                        (None, swp)
                    };
                    let sla_b = windows::Win32::UI::WindowsAndMessaging::SetLayeredWindowAttributes(
                        ch,
                        windows::Win32::Foundation::COLORREF(0),
                        255,
                        windows::Win32::UI::WindowsAndMessaging::LWA_ALPHA,
                    );
                    render_controls_layered(ch);
                    let show_b = ShowWindow(ch, windows::Win32::UI::WindowsAndMessaging::SW_SHOWNOACTIVATE);
                    let vis_b = windows::Win32::UI::WindowsAndMessaging::IsWindowVisible(ch).as_bool();
                    let mut rc_b = RECT::default();
                    let _ = windows::Win32::UI::WindowsAndMessaging::GetWindowRect(ch, &mut rc_b);
                    let ulw_ok = NATIVE_CONTROLS_ULW_OK.load(Ordering::Relaxed);
                    sleep_log(&format!(
                        "[sleep] Window B hwnd={:?} host={:?} SetParent={sp_b:?} SWP={swp_b:?} SLA={sla_b:?} show={show_b:?} vis={vis_b} blit_ok={ulw_ok} gle={:?} rect=({},{},{},{})",
                        ch.0, shell_owner.map(|h| h.0), windows::Win32::Foundation::GetLastError(), rc_b.left, rc_b.top, rc_b.right, rc_b.bottom
                    ));
                    if let Some(host) = shell_owner {
                        use windows::Win32::UI::WindowsAndMessaging::{
                            GetClassNameW, GetWindow, GetWindowLongPtrW, GetWindowRect, IsWindowVisible,
                            GWL_EXSTYLE, GW_CHILD, GW_HWNDNEXT,
                        };
                        let pm_st = GetWindowLongPtrW(host, GWL_STYLE);
                        let pm_ex = GetWindowLongPtrW(host, GWL_EXSTYLE);
                        sleep_log(&format!("[sleep-diag] host={:?} st=0x{:x} ex=0x{:x}", host.0, pm_st, pm_ex));
                        let mut cur = GetWindow(host, GW_CHILD).unwrap_or_default();
                        let mut idx = 0;
                        while !cur.is_invalid() && idx < 16 {
                            let mut buf = [0u16; 64];
                            let len = GetClassNameW(cur, &mut buf);
                            let cls = if len > 0 { String::from_utf16_lossy(&buf[..len as usize]) } else { String::new() };
                            let vis = IsWindowVisible(cur).as_bool();
                            let st = GetWindowLongPtrW(cur, GWL_STYLE);
                            let ex = GetWindowLongPtrW(cur, GWL_EXSTYLE);
                            let mut r = RECT::default();
                            let _ = GetWindowRect(cur, &mut r);
                            sleep_log(&format!(
                                "[sleep-diag]   child[{idx}]={:?} cls={cls} vis={vis} st=0x{:x} ex=0x{:x} rect=({},{},{},{})",
                                cur.0, st, ex, r.left, r.top, r.right, r.bottom
                            ));
                            cur = GetWindow(cur, GW_HWNDNEXT).unwrap_or_default();
                            idx += 1;
                        }
                    }
                    vis_b && ulw_ok
                }
                Err(err) => {
                    sleep_log(&format!("[sleep] Window B CreateWindowExW FAILED: {err:?} gle={:?}", windows::Win32::Foundation::GetLastError()));
                    false
                }
            };


            if let Some(hwnd) = wall_hwnd_opt {
                NATIVE_SLEEP_HWND.store(hwnd.0 as isize, Ordering::SeqCst);
                SLEEP_WINDOW_OPENING.store(false, Ordering::SeqCst);
                let show_a = ShowWindow(hwnd, windows::Win32::UI::WindowsAndMessaging::SW_SHOWNA);
                let _ = InvalidateRect(Some(hwnd), None, false);
                let _ = windows::Win32::Graphics::Gdi::UpdateWindow(hwnd);
                let vis_a_final = windows::Win32::UI::WindowsAndMessaging::IsWindowVisible(hwnd).as_bool();
                sleep_log(&format!("[sleep] Window A hwnd={:?} ready show={show_a:?} vis={vis_a_final} (controls_ok={ctrl_ok})", hwnd.0));
                let timer_target = if ctrl_ok {
                    HWND(NATIVE_CONTROLS_HWND.load(Ordering::Relaxed) as *mut c_void)
                } else {
                    hwnd
                };
                let _ = SetTimer(Some(timer_target), 1, 1000, None);
                let _ = SetTimer(Some(timer_target), 2, 45, None);
            } else {
                SLEEP_WINDOW_OPENING.store(false, Ordering::SeqCst);
                if ctrl_ok {
                    let timer_target = HWND(NATIVE_CONTROLS_HWND.load(Ordering::Relaxed) as *mut c_void);
                    let _ = SetTimer(Some(timer_target), 1, 1000, None);
                    let _ = SetTimer(Some(timer_target), 2, 45, None);
                } else {
                    return;
                }
            }

            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
                let _ = GdiplusShutdown;
            // keep GDI+ token alive for future sleep cycles
        });
    }
}

#[cfg(not(target_os = "windows"))]
mod native_sleep {
    use super::*;
    pub const WM_APP_SLEEP_MOVE: u32 = 0;
    pub const WM_APP_SLEEP_DOWN: u32 = 0;
    pub const WM_APP_SLEEP_UP: u32 = 0;
    pub const WM_APP_SLEEP_KEY: u32 = 0;
    pub const WM_APP_SLEEP_CHAR: u32 = 0;
    pub static NATIVE_SLEEP_HWND: AtomicIsize = AtomicIsize::new(0);
    pub static NATIVE_CONTROLS_HWND: AtomicIsize = AtomicIsize::new(0);
    pub static NATIVE_CONTROLS_ULW_OK: AtomicBool = AtomicBool::new(false);
    static SLEEP_WINDOW_OPENING: AtomicBool = AtomicBool::new(false);
    pub static SLEEP_PASSWORD_OPEN: AtomicBool = AtomicBool::new(false);
    pub static SLEEP_PASSWORD_FOCUSED: AtomicBool = AtomicBool::new(false);
    static SLEEP_PASSWORD_VISIBLE: AtomicBool = AtomicBool::new(false);
    pub static SLEEP_DRAGGING: AtomicBool = AtomicBool::new(false);
    pub fn point_in_any_control(_sx: i32, _sy: i32) -> bool { false }
    pub fn focus_if_open() -> bool { false }
    pub fn close_if_open() {}
    pub fn open_window(_app: &AppHandle) {}
    pub fn wp_diag_snapshot() -> (bool, i32, i32, u32, u32) { (false, 0, 0, 0, 0) }
}

fn recreate_main_after_sleep(app: &AppHandle, reset_to_login: bool) {
    let Ok(_guard) = sleep_transition_mutex().lock() else {
        return;
    };
    if let Some(existing) = app.get_webview_window("main") {
        let _ = existing.show();
        let _ = existing.set_focus();
        return;
    }
    let mut target_url = resolve_target_url_handle(app);
    if reset_to_login {
        if let Ok(mut parsed) = tauri::Url::parse(target_url.as_str()) {
            parsed.set_path("/");
            parsed.set_query(None);
            target_url = parsed;
        }
    }
    let data_dir = resolve_webview_data_dir_handle(app);
    let (mon_x, mon_y, mon_w, mon_h) = get_primary_monitor_rect(app);
    let init_script = if reset_to_login {
        format!(
            "{NO_CONTEXTMENU_SCRIPT}try{{localStorage.removeItem('dashboard_sync_token');localStorage.removeItem('token');localStorage.removeItem('dashboard_username');localStorage.removeItem('grindboard_fast_unlock_v1');sessionStorage.clear();window.__GB_SKIP_STARTUP_LOCK_ONCE=true;sessionStorage.setItem('gb_skip_startup_lock_once','1');}}catch(e){{}}"
        )
    } else {
        format!(
            "{NO_CONTEXTMENU_SCRIPT}try{{window.__GB_SKIP_STARTUP_LOCK_ONCE=true;sessionStorage.setItem('gb_skip_startup_lock_once','1');}}catch(e){{}}"
        )
    };

    let want_wallpaper_mode = app
        .state::<WallpaperModeState>()
        .attached
        .load(Ordering::Relaxed);

    match WebviewWindowBuilder::new(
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
    .data_directory(data_dir)
    .additional_browser_args(WEBVIEW_BROWSER_ARGS)
    .initialization_script(&init_script)
    .on_page_load(|window, payload| {
        if matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
            native_alarm_audio::stop_alarm_with_reason(window.app_handle(), "main_page_load");
        }
    })
    .build()
    {
        Ok(main_window) => {
            win_wallpaper::configure_webview_defaults(&main_window, false);
            let _ = main_window.set_position(PhysicalPosition::new(mon_x, mon_y));
            let _ = main_window.set_size(PhysicalSize::new(mon_w as u32, mon_h as u32));
            #[cfg(target_os = "windows")]
            if let Ok(raw_hwnd) = main_window.hwnd() {
                win_wallpaper::MAIN_HWND_RAW.store(raw_hwnd.0 as isize, Ordering::SeqCst);
            }
            if want_wallpaper_mode {
                if let Err(err) = win_wallpaper::attach_window_to_workerw(app, &main_window) {
                    sleep_log(&format!("[sleep] WorkerW reattach failed: {err}"));
                }
            }
            // Re-apply active Desktop Interactivity & Desktop Icons state after Sleep -> Unlock
            let interactive = app
                .state::<WallpaperModeState>()
                .interactive
                .load(Ordering::Relaxed);
            win_wallpaper::WALLPAPER_INTERACTIVE_FLAG.store(interactive, Ordering::SeqCst);
            let icons_enabled = app
                .try_state::<DesktopIconsManagerState>()
                .and_then(|s| s.disk.lock().ok().map(|g| g.enabled))
                .unwrap_or(false);
            if icons_enabled {
                let _ = apply_desktop_icons_visibility(app, true);
            }
            if !reset_to_login {
                let _ = reconcile_overlay_window(app, true);
            }
            sleep_log(&format!("[sleep] dashboard recreated (reset={reset_to_login}, wallpaper={want_wallpaper_mode})"));
        }
        Err(err) => {
            sleep_log(&format!("[sleep] dashboard recreate FAILED: {err}"));
        }
    }
}

/// Capped diagnostic logger for Tauri updater checks (`app_data_dir()/updater-debug.log`).
#[tauri::command]
fn log_updater_event(line: String) {
    eprintln!("{line}");
    let Some(dir) = grindboard_app_dir() else { return };
    let _ = std::fs::create_dir_all(&dir);
    let path = dir.join("updater-debug.log");
    let capped = if std::fs::metadata(&path).map(|m| m.len() > 64 * 1024).unwrap_or(false) {
        std::fs::OpenOptions::new().create(true).write(true).truncate(true).open(&path)
    } else {
        std::fs::OpenOptions::new().create(true).append(true).open(&path)
    };
    if let Ok(mut f) = capped {
        use std::io::Write;
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let _ = writeln!(f, "[{ts}] {line}");
    }
}

/// Capped diagnostic logger for release `.exe` sleep lifecycle visibility (`app_data_dir()/sleep-debug.log`).
fn sleep_log(line: &str) {
    eprintln!("{line}");
    let Some(dir) = grindboard_app_dir() else { return };
    let _ = std::fs::create_dir_all(&dir);
    let path = dir.join("sleep-debug.log");
    let capped = if std::fs::metadata(&path).map(|m| m.len() > 64 * 1024).unwrap_or(false) {
        std::fs::OpenOptions::new().create(true).write(true).truncate(true).open(&path)
    } else {
        std::fs::OpenOptions::new().create(true).append(true).open(&path)
    };
    if let Ok(mut f) = capped {
        use std::io::Write;
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let _ = writeln!(f, "[{ts}] {line}");
    }
}

mod app_icons {
    use super::*;

    fn icons_dir() -> Option<PathBuf> {
        let dir = grindboard_app_dir()?.join("app-icons");
        let _ = std::fs::create_dir_all(&dir);
        Some(dir)
    }

    fn fnv1a_hex(s: &str) -> String {
        let mut h: u64 = 0xcbf29ce484222325;
        for b in s.to_ascii_lowercase().bytes() {
            h ^= b as u64;
            h = h.wrapping_mul(0x100000001b3);
        }
        format!("{h:016x}")
    }

    pub fn cache_path_for(path: &str) -> Option<PathBuf> {
        Some(icons_dir()?.join(format!("{}.png", fnv1a_hex(path.trim()))))
    }

    pub(super) fn bytes_to_base64(input: &[u8]) -> String {
        const LUT: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut out = String::with_capacity(((input.len() + 2) / 3) * 4);
        let mut i = 0;
        while i < input.len() {
            let b0 = input[i] as u32;
            let b1 = if i + 1 < input.len() { input[i + 1] as u32 } else { 0 };
            let b2 = if i + 2 < input.len() { input[i + 2] as u32 } else { 0 };
            let triple = (b0 << 16) | (b1 << 8) | b2;
            out.push(LUT[((triple >> 18) & 0x3F) as usize] as char);
            out.push(LUT[((triple >> 12) & 0x3F) as usize] as char);
            out.push(if i + 1 < input.len() { LUT[((triple >> 6) & 0x3F) as usize] as char } else { '=' });
            out.push(if i + 2 < input.len() { LUT[(triple & 0x3F) as usize] as char } else { '=' });
            i += 3;
        }
        out
    }

    pub fn get_or_extract_data_uri(app_path: &str) -> Option<String> {
        let cache = cache_path_for(app_path)?;
        if cache.is_file() {
            if let Ok(bytes) = std::fs::read(&cache) {
                if !bytes.is_empty() {
                    return Some(format!("data:image/png;base64,{}", bytes_to_base64(&bytes)));
                }
            }
        }
        #[cfg(target_os = "windows")]
        {
            if let Ok(icon_img) = windows_icons::get_icon_by_path(app_path.trim()) {
                if icon_img.save(&cache).is_ok() {
                    if let Ok(png_bytes) = std::fs::read(&cache) {
                        if !png_bytes.is_empty() {
                            return Some(format!("data:image/png;base64,{}", bytes_to_base64(&png_bytes)));
                        }
                    }
                }
            }
        }
        None
    }

    pub fn delete_cached(app_path: &str) {
        if let Some(cache) = cache_path_for(app_path) {
            let _ = std::fs::remove_file(cache);
        }
    }
}

#[tauri::command]
async fn get_app_icon_cached(path: String) -> Option<String> {
    let trimmed = path.trim().to_string();
    if trimmed.is_empty() {
        return None;
    }
    tauri::async_runtime::spawn_blocking(move || app_icons::get_or_extract_data_uri(&trimmed))
        .await
        .ok()
        .flatten()
}

#[tauri::command]
fn delete_app_icon_cache(path: String) {
    app_icons::delete_cached(&path);
}

// ---------------------------------------------------------------------------
// Local App Time Tracker & Daily App Timer (Tauri Windows only, 100% local)
// ---------------------------------------------------------------------------
mod app_time_tracker {
    use super::*;
    use std::collections::BTreeMap;
    use std::sync::atomic::AtomicU32;
    use std::sync::OnceLock;
    use std::time::{Duration, Instant};

    const MAX_DAYS_RETENTION: i64 = 30;
    const FLUSH_INTERVAL: Duration = Duration::from_secs(60);
    const DISMISS_COOLDOWN: Duration = Duration::from_secs(60);

    #[derive(Clone, Debug, Serialize, Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct TrackedAppConfig {
        pub exe: String,
        #[serde(default)]
        pub display_name: String,
        #[serde(default)]
        pub daily_limit_minutes: Option<u32>,
        #[serde(default)]
        pub exempt_from_idle: bool,
        #[serde(default)]
        pub bonus_date: Option<String>,
        #[serde(default)]
        pub bonus_minutes_today: u32,
        #[serde(default)]
        pub ignore_limit_date: Option<String>,
    }

    #[derive(Clone, Debug, Default, Serialize, Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct DayBucket {
        #[serde(default)]
        pub apps: BTreeMap<String, u64>,
        #[serde(default)]
        pub sleep_seconds: u64,
        #[serde(default)]
        pub idle_seconds: u64,
        #[serde(default)]
        pub other_seconds: u64,
    }

    fn default_idle_timeout() -> u32 {
        15
    }
    fn default_true() -> bool {
        true
    }

    #[derive(Clone, Debug, Serialize, Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct AppTimeStore {
        #[serde(default)]
        pub enabled: bool,
        #[serde(default)]
        pub paused: bool,
        #[serde(default = "default_idle_timeout")]
        pub idle_timeout_minutes: u32,
        #[serde(default)]
        pub idle_timeout_customized: bool,
        #[serde(default = "default_true")]
        pub track_sleep_mode: bool,
        #[serde(default = "default_true")]
        pub track_idle: bool,
        #[serde(default = "default_true")]
        pub track_other: bool,
        #[serde(default)]
        pub track_idle_other: Option<bool>,
        #[serde(default)]
        pub tracked_apps: Vec<TrackedAppConfig>,
        #[serde(default)]
        pub days: BTreeMap<String, DayBucket>,
    }

    impl Default for AppTimeStore {
        fn default() -> Self {
            Self {
                enabled: false,
                paused: false,
                idle_timeout_minutes: 15,
                idle_timeout_customized: false,
                track_sleep_mode: true,
                track_idle: true,
                track_other: true,
                track_idle_other: None,
                tracked_apps: Vec::new(),
                days: BTreeMap::new(),
            }
        }
    }

    #[derive(Clone, Debug, Serialize, Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct TrackedAppView {
        pub exe: String,
        pub display_name: String,
        pub daily_limit_minutes: Option<u32>,
        pub exempt_from_idle: bool,
        pub bonus_date: Option<String>,
        pub bonus_minutes_today: u32,
        pub ignore_limit_date: Option<String>,
        pub icon_data_uri: Option<String>,
    }

    #[derive(Clone, Debug, Serialize, Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct AppTimeConfigView {
        pub enabled: bool,
        pub paused: bool,
        pub idle_timeout_minutes: u32,
        pub track_sleep_mode: bool,
        pub track_idle: bool,
        pub track_other: bool,
        pub tracked_apps: Vec<TrackedAppView>,
        pub recently_seen: Vec<TrackedAppView>,
        pub today_date: String,
    }

    #[derive(Clone, Debug, Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct AppTimeConfigInput {
        pub enabled: bool,
        pub paused: bool,
        pub idle_timeout_minutes: u32,
        pub track_sleep_mode: bool,
        pub track_idle: bool,
        pub track_other: bool,
        pub tracked_apps: Vec<TrackedAppConfig>,
    }

    #[derive(Clone, Debug, Serialize)]
    #[serde(rename_all = "camelCase")]
    pub struct RunningAppEntry {
        pub exe: String,
        pub display_name: String,
        pub exe_path: String,
        pub icon_data_uri: Option<String>,
    }

    #[derive(Clone, Debug, Serialize)]
    #[serde(rename_all = "camelCase")]
    pub struct AppTimeStatRow {
        pub exe: String,
        pub display_name: String,
        pub seconds: u64,
        pub daily_limit_minutes: Option<u32>,
        pub effective_limit_minutes: Option<u32>,
        pub icon_data_uri: Option<String>,
        pub is_tracked: bool,
    }

    #[derive(Clone, Debug, Serialize)]
    #[serde(rename_all = "camelCase")]
    pub struct AppTimeStatsResponse {
        pub range: String,
        pub start_date: String,
        pub end_date: String,
        pub total_focus_seconds: u64,
        pub sleep_seconds: u64,
        pub idle_seconds: u64,
        pub other_seconds: u64,
        pub apps: Vec<AppTimeStatRow>,
    }

    #[derive(Clone, Debug, Serialize)]
    #[serde(rename_all = "camelCase")]
    pub struct AppLimitPrompt {
        pub exe: String,
        pub display_name: String,
        pub used_seconds: u64,
        pub limit_minutes: u32,
        pub icon_data_uri: Option<String>,
    }

    #[derive(Clone, Debug, PartialEq, Eq)]
    enum SegmentKind {
        None,
        TrackedApp(String),
        Other,
        Idle,
        Sleep,
    }

    struct ActiveSegment {
        kind: SegmentKind,
        start_instant: Instant,
        start_date: String,
        start_secs_of_day: u32,
        target_hwnd: isize,
    }

    struct TrackerRuntime {
        store: AppTimeStore,
        active: Option<ActiveSegment>,
        dirty: bool,
        last_flush: Instant,
        session_locked: bool,
        system_suspended: bool,
        dismissed_until: BTreeMap<String, Instant>,
        active_prompt: Option<AppLimitPrompt>,
        prompt_hwnd: isize,
        hook_thread_running: bool,
        hook_thread_id: u32,
    }

    impl TrackerRuntime {
        fn new() -> Self {
            let mut store = load_store_from_disk();
            let today = local_date_info().0;
            prune_old_days(&mut store, &today);
            Self {
                store,
                active: None,
                dirty: false,
                last_flush: Instant::now(),
                session_locked: false,
                system_suspended: false,
                dismissed_until: BTreeMap::new(),
                active_prompt: None,
                prompt_hwnd: 0,
                hook_thread_running: false,
                hook_thread_id: 0,
            }
        }
    }

    static APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();
    static RUNTIME: OnceLock<Mutex<TrackerRuntime>> = OnceLock::new();
    static TRACKER_ENABLED: AtomicBool = AtomicBool::new(false);
    static TRACKER_HOOK_TID: AtomicU32 = AtomicU32::new(0);

    fn runtime() -> &'static Mutex<TrackerRuntime> {
        RUNTIME.get_or_init(|| Mutex::new(TrackerRuntime::new()))
    }

    fn store_path() -> Option<PathBuf> {
        Some(grindboard_app_dir()?.join("app-time.json"))
    }

    fn icons_dir() -> Option<PathBuf> {
        let dir = grindboard_app_dir()?.join("app-time-icons");
        let _ = std::fs::create_dir_all(&dir);
        Some(dir)
    }

    pub fn normalize_exe_name(raw: &str) -> String {
        let trimmed = raw.trim().to_ascii_lowercase();
        let file = trimmed
            .rsplit(['\\', '/'])
            .next()
            .unwrap_or(&trimmed)
            .to_string();
        let clean: String = file
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '.' || *c == '_' || *c == '-' || *c == ' ')
            .collect();
        let c = clean.trim().to_string();
        if c.is_empty() {
            return String::new();
        }
        if c.ends_with(".exe") {
            c
        } else {
            format!("{c}.exe")
        }
    }

    fn pretty_name_from_exe(exe: &str) -> String {
        let stem = exe.strip_suffix(".exe").unwrap_or(exe);
        let mut out = String::new();
        let mut cap = true;
        for ch in stem.chars() {
            if ch == '_' || ch == '-' || ch == '.' {
                out.push(' ');
                cap = true;
            } else if cap {
                out.push(ch.to_ascii_uppercase());
                cap = false;
            } else {
                out.push(ch);
            }
        }
        let s = out.trim().to_string();
        if s.is_empty() { exe.to_string() } else { s }
    }

    fn icon_cache_path(exe: &str) -> Option<PathBuf> {
        let norm = normalize_exe_name(exe);
        if norm.is_empty() {
            return None;
        }
        let safe_name = norm.replace(' ', "_");
        Some(icons_dir()?.join(format!("{safe_name}.png")))
    }

    fn read_cached_icon_uri(exe: &str) -> Option<String> {
        let path = icon_cache_path(exe)?;
        if !path.is_file() {
            return None;
        }
        let bytes = std::fs::read(&path).ok()?;
        if bytes.is_empty() {
            return None;
        }
        Some(format!("data:image/png;base64,{}", app_icons::bytes_to_base64(&bytes)))
    }

    pub fn cache_icon_from_path(exe: &str, source_path: &str) -> Option<String> {
        let norm = normalize_exe_name(exe);
        if norm.is_empty() {
            return None;
        }
        if let Some(existing) = read_cached_icon_uri(&norm) {
            return Some(existing);
        }
        let trimmed = source_path.trim();
        if trimmed.is_empty() {
            return None;
        }
        #[cfg(target_os = "windows")]
        {
            if let Some(dest) = icon_cache_path(&norm) {
                if let Ok(icon_img) = windows_icons::get_icon_by_path(trimmed) {
                    if icon_img.save(&dest).is_ok() {
                        if let Ok(bytes) = std::fs::read(&dest) {
                            if !bytes.is_empty() {
                                return Some(format!(
                                    "data:image/png;base64,{}",
                                    app_icons::bytes_to_base64(&bytes)
                                ));
                            }
                        }
                    }
                }
            }
        }
        None
    }

    static TRAY_PAUSE_ITEM: OnceLock<Mutex<Option<tauri::menu::MenuItem<tauri::Wry>>>> = OnceLock::new();

    pub fn register_tray_pause_item(item: tauri::menu::MenuItem<tauri::Wry>) {
        let store = TRAY_PAUSE_ITEM.get_or_init(|| Mutex::new(None));
        if let Ok(mut g) = store.lock() {
            *g = Some(item);
        }
        sync_tray_pause_item();
    }

    pub fn sync_tray_pause_item() {
        let (enabled, paused) = {
            let Ok(rt) = runtime().lock() else {
                return;
            };
            (rt.store.enabled, rt.store.paused)
        };
        if let Some(store) = TRAY_PAUSE_ITEM.get() {
            if let Ok(g) = store.lock() {
                if let Some(ref item) = *g {
                    let _ = item.set_enabled(enabled);
                    let _ = item.set_text(if !enabled {
                        "App Time Tracking (Off)"
                    } else if paused {
                        "Resume App Time Tracking"
                    } else {
                        "Pause App Time Tracking"
                    });
                }
            }
        }
    }

    fn load_store_from_disk() -> AppTimeStore {
        let migrate = |mut s: AppTimeStore| -> AppTimeStore {
            if !s.idle_timeout_customized && s.idle_timeout_minutes == 5 {
                s.idle_timeout_minutes = 15;
            }
            if let Some(legacy) = s.track_idle_other.take() {
                s.track_idle = legacy;
                s.track_other = legacy;
            }
            s
        };
        let Some(path) = store_path() else {
            return AppTimeStore::default();
        };
        if let Ok(raw) = std::fs::read_to_string(&path) {
            if let Ok(parsed) = serde_json::from_str::<AppTimeStore>(&raw) {
                return migrate(parsed);
            }
        }
        let bak = path.with_file_name("app-time.json.bak");
        if let Ok(raw) = std::fs::read_to_string(&bak) {
            if let Ok(parsed) = serde_json::from_str::<AppTimeStore>(&raw) {
                return migrate(parsed);
            }
        }
        AppTimeStore::default()
    }

    fn save_store_to_disk(store: &AppTimeStore) {
        let Some(path) = store_path() else {
            return;
        };
        if let Ok(json) = serde_json::to_vec_pretty(store) {
            let _ = atomic_write_bytes(&path, &json);
        }
    }

    // Pure civil calendar helpers (zero extra crates)
    fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
        let y = if m <= 2 { y - 1 } else { y };
        let era = if y >= 0 { y } else { y - 399 } / 400;
        let yoe = y - era * 400;
        let mp = m + if m > 2 { -3 } else { 9 };
        let doy = (153 * mp + 2) / 5 + d - 1;
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
        era * 146097 + doe - 719468
    }

    fn civil_from_days(z: i64) -> (i64, u32, u32) {
        let z = z + 719468;
        let era = if z >= 0 { z } else { z - 146096 } / 146097;
        let doe = z - era * 146097;
        let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
        let y = yoe + era * 400;
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        let mp = (5 * doy + 2) / 153;
        let d = doy - (153 * mp + 2) / 5 + 1;
        let m = mp + if mp < 10 { 3 } else { -9 };
        let y = y + if m <= 2 { 1 } else { 0 };
        (y, m as u32, d as u32)
    }

    fn parse_date_key_days(key: &str) -> Option<i64> {
        let mut parts = key.split('-');
        let y: i64 = parts.next()?.parse().ok()?;
        let m: i64 = parts.next()?.parse().ok()?;
        let d: i64 = parts.next()?.parse().ok()?;
        Some(days_from_civil(y, m, d))
    }

    fn format_date_from_days(days: i64) -> String {
        let (y, m, d) = civil_from_days(days);
        format!("{y:04}-{m:02}-{d:02}")
    }

    #[cfg(target_os = "windows")]
    #[repr(C)]
    struct LocalSysTime {
        w_year: u16,
        w_month: u16,
        w_day_of_week: u16,
        w_day: u16,
        w_hour: u16,
        w_minute: u16,
        w_second: u16,
        w_milliseconds: u16,
    }

    #[cfg(target_os = "windows")]
    #[link(name = "kernel32")]
    extern "system" {
        fn GetLocalTime(lp_system_time: *mut LocalSysTime);
        fn GetTickCount() -> u32;
    }

    fn local_date_info() -> (String, u32) {
        #[cfg(target_os = "windows")]
        unsafe {
            let mut st = LocalSysTime {
                w_year: 2026,
                w_month: 1,
                w_day_of_week: 0,
                w_day: 1,
                w_hour: 0,
                w_minute: 0,
                w_second: 0,
                w_milliseconds: 0,
            };
            GetLocalTime(&mut st);
            let key = format!("{:04}-{:02}-{:02}", st.w_year, st.w_month, st.w_day);
            let secs = (st.w_hour as u32) * 3600 + (st.w_minute as u32) * 60 + (st.w_second as u32);
            (key, secs)
        }
        #[cfg(not(target_os = "windows"))]
        {
            ("1970-01-01".to_string(), 0)
        }
    }

    fn prune_old_days(store: &mut AppTimeStore, today_key: &str) -> bool {
        let Some(today_days) = parse_date_key_days(today_key) else {
            return false;
        };
        let min_days = today_days - (MAX_DAYS_RETENTION - 1);
        let before = store.days.len();
        store.days.retain(|k, _| {
            parse_date_key_days(k)
                .map(|d| d >= min_days && d <= today_days + 1)
                .unwrap_or(false)
        });
        store.days.len() != before
    }

    fn credit_segment_elapsed(rt: &mut TrackerRuntime, kind: &SegmentKind, start_date: &str, start_secs: u32, elapsed_secs: u64) {
        if elapsed_secs == 0 || *kind == SegmentKind::None {
            return;
        }
        let Some(mut cur_day) = parse_date_key_days(start_date) else {
            return;
        };
        let mut remaining = elapsed_secs;
        let mut sec_in_day = start_secs.min(86_399) as u64;

        while remaining > 0 {
            let secs_left_today = 86_400u64.saturating_sub(sec_in_day);
            let slice = remaining.min(secs_left_today.max(1));
            let key = format_date_from_days(cur_day);
            let bucket = rt.store.days.entry(key).or_default();
            match kind {
                SegmentKind::TrackedApp(exe) => {
                    *bucket.apps.entry(exe.clone()).or_insert(0) += slice;
                }
                SegmentKind::Sleep => {
                    if rt.store.track_sleep_mode {
                        bucket.sleep_seconds += slice;
                    }
                }
                SegmentKind::Idle => {
                    if rt.store.track_idle {
                        bucket.idle_seconds += slice;
                    }
                }
                SegmentKind::Other => {
                    if rt.store.track_other {
                        bucket.other_seconds += slice;
                    }
                }
                SegmentKind::None => {}
            }
            rt.dirty = true;
            remaining = remaining.saturating_sub(slice);
            cur_day += 1;
            sec_in_day = 0;
        }
    }

    fn commit_active_segment(rt: &mut TrackerRuntime, keep_running_new_kind: Option<(SegmentKind, isize)>) {
        if let Some(seg) = rt.active.take() {
            let elapsed = seg.start_instant.elapsed().as_secs();
            if elapsed > 0 {
                credit_segment_elapsed(rt, &seg.kind, &seg.start_date, seg.start_secs_of_day, elapsed);
            }
        }
        let (today, secs_of_day) = local_date_info();
        if prune_old_days(&mut rt.store, &today) {
            rt.dirty = true;
        }
        if let Some((kind, hwnd)) = keep_running_new_kind {
            if kind != SegmentKind::None {
                rt.active = Some(ActiveSegment {
                    kind,
                    start_instant: Instant::now(),
                    start_date: today,
                    start_secs_of_day: secs_of_day,
                    target_hwnd: hwnd,
                });
            }
        }
    }

    fn flush_if_needed(rt: &mut TrackerRuntime, force: bool) {
        if !rt.dirty {
            return;
        }
        if force || rt.last_flush.elapsed() >= FLUSH_INTERVAL {
            save_store_to_disk(&rt.store);
            rt.dirty = false;
            rt.last_flush = Instant::now();
        }
    }

    fn effective_limit_minutes_for_app(app: &TrackedAppConfig, today: &str) -> Option<u32> {
        let base = app.daily_limit_minutes?;
        if base == 0 {
            return None;
        }
        if app.ignore_limit_date.as_deref() == Some(today) {
            return None;
        }
        let bonus = if app.bonus_date.as_deref() == Some(today) {
            app.bonus_minutes_today
        } else {
            0
        };
        Some(base.saturating_add(bonus))
    }

    fn used_seconds_today_for(rt: &TrackerRuntime, exe: &str, today: &str) -> u64 {
        let saved = rt
            .store
            .days
            .get(today)
            .and_then(|d| d.apps.get(exe))
            .copied()
            .unwrap_or(0);
        let live = match &rt.active {
            Some(seg) => {
                if let SegmentKind::TrackedApp(ref active_exe) = seg.kind {
                    if active_exe == exe {
                        seg.start_instant.elapsed().as_secs()
                    } else {
                        0
                    }
                } else {
                    0
                }
            }
            None => 0,
        };
        saved.saturating_add(live)
    }

    fn close_limit_window_async() {
        if let Some(app) = APP_HANDLE.get() {
            let app_clone = app.clone();
            let _ = app.run_on_main_thread(move || {
                if let Some(win) = app_clone.get_webview_window(APP_LIMIT_WINDOW_LABEL) {
                    let _ = win.destroy();
                }
            });
        }
    }

    fn open_limit_window_async(prompt: AppLimitPrompt) {
        if let Some(app) = APP_HANDLE.get() {
            let app_clone = app.clone();
            let _ = app.run_on_main_thread(move || {
                if win_wallpaper::SLEEP_POWER_SAVE_ACTIVE.load(Ordering::Relaxed) {
                    return;
                }
                if let Some(existing) = app_clone.get_webview_window(APP_LIMIT_WINDOW_LABEL) {
                    let _ = existing.show();
                    let _ = existing.unminimize();
                    let _ = existing.set_focus();
                    return;
                }
                let base_url = resolve_app_limit_url(&app_clone);
                let url = format!("{}?exe={}", base_url.as_str(), prompt.exe)
                    .parse::<tauri::Url>()
                    .unwrap_or(base_url);
                let data_dir = resolve_webview_data_dir_handle(&app_clone);
                if let Ok(win) = WebviewWindowBuilder::new(
                    &app_clone,
                    APP_LIMIT_WINDOW_LABEL,
                    WebviewUrl::External(url),
                )
                .title("App Limit Reached")
                .decorations(false)
                .transparent(true)
                .background_color(Color(0, 0, 0, 0))
                .always_on_top(true)
                .skip_taskbar(true)
                .shadow(false)
                .resizable(false)
                .inner_size(430.0, 390.0)
                .center()
                .focused(true)
                .visible(true)
                .data_directory(data_dir)
                .additional_browser_args(WEBVIEW_BROWSER_ARGS)
                .initialization_script(OVERLAY_INIT_SCRIPT)
                .build()
                {
                    win_wallpaper::configure_webview_defaults(&win, true);
                    let _ = win.set_focus();
                }
            });
        }
    }

    #[cfg(target_os = "windows")]
    mod win_hook {
        use super::*;
        use std::ffi::c_void;
        use windows::core::{BOOL, PCWSTR, PWSTR};
        use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
        use windows::Win32::System::Threading::{
            OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
            PROCESS_QUERY_LIMITED_INFORMATION,
        };
        use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
        use windows::Win32::UI::WindowsAndMessaging::{
            CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, EnumChildWindows,
            EnumWindows, GetClassNameW, GetForegroundWindow, GetWindowLongPtrW,
            GetWindowTextLengthW, GetWindowThreadProcessId, IsIconic,
            IsWindowVisible, KillTimer, PeekMessageW, PostQuitMessage, RegisterClassW, SetTimer,
            ShowWindow, TranslateMessage, GWL_EXSTYLE, HWND_MESSAGE, MSG, PM_REMOVE,
            SW_MINIMIZE, WM_DESTROY, WM_POWERBROADCAST, WM_TIMER, WNDCLASSW, WS_EX_TOOLWINDOW,
            WS_OVERLAPPED,
        };

        const EVENT_SYSTEM_FOREGROUND: u32 = 0x0003;
        const WINEVENT_OUTOFCONTEXT: u32 = 0x0000;
        const WM_WTSSESSION_CHANGE: u32 = 0x02B1;
        const WTS_SESSION_LOCK: usize = 7;
        const WTS_SESSION_UNLOCK: usize = 8;
        const NOTIFY_FOR_THIS_SESSION: u32 = 0;
        const PBT_APMSUSPEND: usize = 4;
        const PBT_APMRESUMESUSPEND: usize = 7;
        const PBT_APMRESUMEAUTOMATIC: usize = 18;
        const TIMER_ID_MAINTENANCE: usize = 0x4742_544D;

        type WinEventProc = unsafe extern "system" fn(
            h_win_event_hook: isize,
            event: u32,
            hwnd: HWND,
            id_object: i32,
            id_child: i32,
            id_event_thread: u32,
            dwms_event_time: u32,
        );

        #[link(name = "user32")]
        extern "system" {
            fn SetWinEventHook(
                event_min: u32,
                event_max: u32,
                hmod_win_event_proc: *mut c_void,
                pfn_win_event_proc: WinEventProc,
                id_process: u32,
                id_thread: u32,
                dw_flags: u32,
            ) -> isize;
            fn UnhookWinEvent(h_win_event_hook: isize) -> i32;
            fn GetMessageW(lp_msg: *mut MSG, hwnd: HWND, min: u32, max: u32) -> i32;
            fn PostThreadMessageW(id_thread: u32, msg: u32, wparam: WPARAM, lparam: LPARAM) -> i32;
        }

        #[link(name = "wtsapi32")]
        extern "system" {
            fn WTSRegisterSessionNotification(hwnd: HWND, dw_flags: u32) -> i32;
            fn WTSUnRegisterSessionNotification(hwnd: HWND) -> i32;
        }

        #[link(name = "kernel32")]
        extern "system" {
            fn GetCurrentThreadId() -> u32;
            fn GetCurrentProcessId() -> u32;
            fn GetModuleHandleW(lp_module_name: *const u16) -> *mut c_void;
            fn CloseHandle(h_object: *mut c_void) -> i32;
        }

        fn to_wide(s: &str) -> Vec<u16> {
            s.encode_utf16().chain(std::iter::once(0)).collect()
        }

        fn get_class_name(hwnd: HWND) -> String {
            let mut buf = [0u16; 128];
            let len = unsafe { GetClassNameW(hwnd, &mut buf) };
            if len > 0 {
                String::from_utf16_lossy(&buf[..len as usize])
            } else {
                String::new()
            }
        }

        fn is_ignored_shell_class(cls: &str) -> bool {
            matches!(
                cls,
                "Progman"
                    | "WorkerW"
                    | "Shell_TrayWnd"
                    | "Shell_SecondaryTrayWnd"
                    | "#32768"
                    | "PopupHost"
                    | "Xaml_WindowedPopupClass"
                    | "tooltips_class32"
            )
        }

        fn query_pid_exe_path(pid: u32) -> Option<String> {
            if pid == 0 {
                return None;
            }
            unsafe {
                let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
                let mut buf = vec![0u16; 1024];
                let mut size = buf.len() as u32;
                let ok = QueryFullProcessImageNameW(
                    handle,
                    PROCESS_NAME_WIN32,
                    PWSTR(buf.as_mut_ptr()),
                    &mut size,
                )
                .is_ok();
                let _ = CloseHandle(handle.0);
                if !ok || size == 0 {
                    return None;
                }
                Some(String::from_utf16_lossy(&buf[..size as usize]))
            }
        }

        struct ChildPidLookup {
            frame_pid: u32,
            found_pid: u32,
        }

        unsafe extern "system" fn enum_child_uwp_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
            let state = &mut *(lparam.0 as *mut ChildPidLookup);
            let mut child_pid = 0u32;
            GetWindowThreadProcessId(hwnd, Some(&mut child_pid));
            if child_pid != 0 && child_pid != state.frame_pid {
                state.found_pid = child_pid;
                return BOOL(0);
            }
            BOOL(1)
        }

        fn is_ignored_system_exe(exe: &str) -> bool {
            matches!(exe, "lockapp.exe" | "shellexperiencehost.exe")
        }

        fn resolve_hwnd_exe(hwnd: HWND) -> Option<(String, String, u32)> {
            if hwnd.is_invalid() || !unsafe { IsWindowVisible(hwnd).as_bool() } || unsafe { IsIconic(hwnd).as_bool() } {
                return None;
            }
            let cls = get_class_name(hwnd);
            if is_ignored_shell_class(&cls) {
                return None;
            }
            let mut pid = 0u32;
            unsafe {
                GetWindowThreadProcessId(hwnd, Some(&mut pid));
            }
            if pid == 0 {
                return None;
            }
            let my_pid = unsafe { GetCurrentProcessId() };
            if pid == my_pid {
                return None;
            }
            let mut path = query_pid_exe_path(pid)?;
            let mut exe = normalize_exe_name(&path);
            if exe == "applicationframehost.exe" {
                let mut lookup = ChildPidLookup {
                    frame_pid: pid,
                    found_pid: 0,
                };
                unsafe {
                    let _ = EnumChildWindows(
                        Some(hwnd),
                        Some(enum_child_uwp_proc),
                        LPARAM(&mut lookup as *mut _ as isize),
                    );
                }
                if lookup.found_pid != 0 && lookup.found_pid != my_pid {
                    if let Some(child_path) = query_pid_exe_path(lookup.found_pid) {
                        let child_exe = normalize_exe_name(&child_path);
                        if !child_exe.is_empty() && child_exe != "applicationframehost.exe" {
                            exe = child_exe;
                            path = child_path;
                            pid = lookup.found_pid;
                        }
                    }
                }
            }
            if exe.is_empty() || is_ignored_system_exe(&exe) {
                return None;
            }
            Some((exe, path, pid))
        }

        fn is_user_idle(timeout_mins: u32) -> bool {
            let safe_mins = timeout_mins.clamp(1, 240);
            let timeout_ms = (safe_mins as u64) * 60_000;
            unsafe {
                let mut info = LASTINPUTINFO {
                    cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
                    dwTime: 0,
                };
                if !GetLastInputInfo(&mut info).as_bool() {
                    return false;
                }
                let now_tick = GetTickCount();
                // Guard 32-bit GetTickCount wraparound (~49.7 days) with wrapping_sub + non-monotonic jump guard
                let elapsed_ms = now_tick.wrapping_sub(info.dwTime) as u64;
                if elapsed_ms > 30u64 * 24 * 60 * 60 * 1000 {
                    return false;
                }
                elapsed_ms >= timeout_ms
            }
        }

        fn is_self_hwnd(hwnd: HWND) -> bool {
            if hwnd.is_invalid() {
                return false;
            }
            let mut pid = 0u32;
            unsafe {
                GetWindowThreadProcessId(hwnd, Some(&mut pid));
                pid == GetCurrentProcessId()
            }
        }

        fn evaluate_current_state(fg_override: Option<HWND>) {
            let (should_open, should_close) = {
                let Ok(mut rt) = runtime().lock() else {
                    return;
                };
                if !rt.store.enabled {
                    commit_active_segment(&mut rt, None);
                    flush_if_needed(&mut rt, true);
                    (None, rt.active_prompt.take().is_some())
                } else {
                    let sleeping = win_wallpaper::SLEEP_POWER_SAVE_ACTIVE.load(Ordering::Relaxed);
                    let fg = fg_override.unwrap_or_else(|| unsafe { GetForegroundWindow() });
                    let fg_is_self = is_self_hwnd(fg);
                    let prev_prompt_open = rt.active_prompt.is_some();
                    let mut open_prompt: Option<AppLimitPrompt> = None;
                    let mut close_prompt = false;

                    if rt.session_locked || rt.system_suspended {
                        commit_active_segment(&mut rt, None);
                        flush_if_needed(&mut rt, true);
                        if prev_prompt_open {
                            rt.active_prompt = None;
                            close_prompt = true;
                        }
                    } else if sleeping {
                        let next_kind = if rt.store.track_sleep_mode {
                            SegmentKind::Sleep
                        } else {
                            SegmentKind::None
                        };
                        let need_switch = rt
                            .active
                            .as_ref()
                            .map(|a| a.kind != next_kind)
                            .unwrap_or(true);
                        if need_switch {
                            commit_active_segment(&mut rt, Some((next_kind, 0)));
                        }
                        flush_if_needed(&mut rt, false);
                        if prev_prompt_open {
                            rt.active_prompt = None;
                            close_prompt = true;
                        }
                    } else if rt.store.paused {
                        commit_active_segment(&mut rt, None);
                        flush_if_needed(&mut rt, true);
                        if prev_prompt_open {
                            rt.active_prompt = None;
                            close_prompt = true;
                        }
                    } else if fg_is_self {
                        // Never count time spent on GrindBoard's own limit modal or windows toward an app timer
                        commit_active_segment(&mut rt, None);
                        flush_if_needed(&mut rt, false);
                    } else {
                        // Resolve focused normal window (windowed, snapped, maximized, or fullscreen)
                        let resolved = resolve_hwnd_exe(fg);
                        let matched_tracked_cfg = resolved.as_ref().and_then(|(exe, _, _)| {
                            rt.store
                                .tracked_apps
                                .iter()
                                .find(|a| normalize_exe_name(&a.exe) == *exe)
                                .cloned()
                        });
                        let exempt_idle = matched_tracked_cfg
                            .as_ref()
                            .map(|a| a.exempt_from_idle)
                            .unwrap_or(false);

                        // Strict precedence: Locked/Suspended > Sleep > Idle (unless exemptFromIdle) > Focus App > Other
                        let (next_kind, next_hwnd) = if !exempt_idle && is_user_idle(rt.store.idle_timeout_minutes) {
                            (
                                if rt.store.track_idle {
                                    SegmentKind::Idle
                                } else {
                                    SegmentKind::None
                                },
                                0,
                            )
                        } else if let Some(app_cfg) = matched_tracked_cfg {
                            (SegmentKind::TrackedApp(normalize_exe_name(&app_cfg.exe)), fg.0 as isize)
                        } else if resolved.is_some() {
                            // Immediately discard non-tracked executable name for strict privacy
                            (
                                if rt.store.track_other {
                                    SegmentKind::Other
                                } else {
                                    SegmentKind::None
                                },
                                0,
                            )
                        } else {
                            (SegmentKind::None, 0)
                        };

                        let prev_kind_differs = rt
                            .active
                            .as_ref()
                            .map(|a| a.kind != next_kind)
                            .unwrap_or(true);
                        if prev_kind_differs {
                            commit_active_segment(&mut rt, Some((next_kind.clone(), next_hwnd)));
                            flush_if_needed(&mut rt, false);
                        } else if let Some(ref mut seg) = rt.active {
                            seg.target_hwnd = next_hwnd;
                            // Split active segment at local midnight
                            let (today, _) = local_date_info();
                            if seg.start_date != today {
                                commit_active_segment(&mut rt, Some((next_kind.clone(), next_hwnd)));
                                flush_if_needed(&mut rt, true);
                            } else {
                                flush_if_needed(&mut rt, false);
                            }
                        }

                        // Close popup if user switched away from the limited app
                        if let Some(ref current_prompt) = rt.active_prompt {
                            let still_on_app = matches!(&next_kind, SegmentKind::TrackedApp(e) if e == &current_prompt.exe);
                            if !still_on_app {
                                rt.active_prompt = None;
                                close_prompt = true;
                            }
                        }

                        // Check daily limit for focused tracked app
                        if let SegmentKind::TrackedApp(ref exe) = next_kind {
                            let (today, _) = local_date_info();
                            let cooled_down = rt
                                .dismissed_until
                                .get(exe)
                                .map(|until| Instant::now() < *until)
                                .unwrap_or(false);
                            if !cooled_down {
                                if let Some(app_cfg) = rt
                                    .store
                                    .tracked_apps
                                    .iter()
                                    .find(|a| normalize_exe_name(&a.exe) == *exe)
                                    .cloned()
                                {
                                    if let Some(limit_mins) = effective_limit_minutes_for_app(&app_cfg, &today) {
                                        let used = used_seconds_today_for(&rt, exe, &today);
                                        if used >= (limit_mins as u64) * 60 {
                                            if rt.active_prompt.as_ref().map(|p| &p.exe) != Some(exe) {
                                                let prompt = AppLimitPrompt {
                                                    exe: exe.clone(),
                                                    display_name: if app_cfg.display_name.trim().is_empty() {
                                                        pretty_name_from_exe(exe)
                                                    } else {
                                                        app_cfg.display_name.clone()
                                                    },
                                                    used_seconds: used,
                                                    limit_minutes: limit_mins,
                                                    icon_data_uri: read_cached_icon_uri(exe),
                                                };
                                                rt.active_prompt = Some(prompt.clone());
                                                rt.prompt_hwnd = next_hwnd;
                                                open_prompt = Some(prompt);
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }

                    (open_prompt, close_prompt)
                }
            };

            if should_close {
                close_limit_window_async();
            }
            if let Some(prompt) = should_open {
                open_limit_window_async(prompt);
            }
        }

        unsafe extern "system" fn fg_event_proc(
            _hook: isize,
            event: u32,
            hwnd: HWND,
            _id_object: i32,
            _id_child: i32,
            _id_event_thread: u32,
            _time: u32,
        ) {
            if event == EVENT_SYSTEM_FOREGROUND && TRACKER_ENABLED.load(Ordering::Relaxed) {
                evaluate_current_state(Some(hwnd));
            }
        }

        unsafe extern "system" fn tracker_wnd_proc(
            hwnd: HWND,
            msg: u32,
            wparam: WPARAM,
            lparam: LPARAM,
        ) -> LRESULT {
            match msg {
                WM_TIMER if wparam.0 == TIMER_ID_MAINTENANCE => {
                    if TRACKER_ENABLED.load(Ordering::Relaxed) {
                        evaluate_current_state(None);
                    }
                    LRESULT(0)
                }
                WM_WTSSESSION_CHANGE => {
                    if let Ok(mut rt) = runtime().lock() {
                        if wparam.0 == WTS_SESSION_LOCK {
                            rt.session_locked = true;
                            commit_active_segment(&mut rt, None);
                            flush_if_needed(&mut rt, true);
                        } else if wparam.0 == WTS_SESSION_UNLOCK {
                            // Reset active segment cleanly so locked duration adds zero phantom seconds
                            rt.active = None;
                            rt.session_locked = false;
                        }
                    }
                    if wparam.0 == WTS_SESSION_UNLOCK && TRACKER_ENABLED.load(Ordering::Relaxed) {
                        evaluate_current_state(None);
                    } else if wparam.0 == WTS_SESSION_LOCK {
                        close_limit_window_async();
                    }
                    LRESULT(0)
                }
                WM_POWERBROADCAST => {
                    if wparam.0 == PBT_APMSUSPEND {
                        if let Ok(mut rt) = runtime().lock() {
                            rt.system_suspended = true;
                            commit_active_segment(&mut rt, None);
                            flush_if_needed(&mut rt, true);
                        }
                        close_limit_window_async();
                    } else if wparam.0 == PBT_APMRESUMESUSPEND || wparam.0 == PBT_APMRESUMEAUTOMATIC {
                        if let Ok(mut rt) = runtime().lock() {
                            // Reset monotonic segment cleanly so suspend/hibernate adds zero phantom hours
                            rt.active = None;
                            rt.system_suspended = false;
                        }
                        if TRACKER_ENABLED.load(Ordering::Relaxed) {
                            evaluate_current_state(None);
                        }
                    }
                    LRESULT(1)
                }
                WM_DESTROY => {
                    let _ = KillTimer(Some(hwnd), TIMER_ID_MAINTENANCE);
                    PostQuitMessage(0);
                    LRESULT(0)
                }
                _ => DefWindowProcW(hwnd, msg, wparam, lparam),
            }
        }

        pub fn start_thread_if_needed() {
            let Ok(mut rt) = runtime().lock() else {
                return;
            };
            if rt.hook_thread_running {
                return;
            }
            rt.hook_thread_running = true;
            drop(rt);

            std::thread::spawn(move || unsafe {
                let tid = GetCurrentThreadId();
                TRACKER_HOOK_TID.store(tid, Ordering::SeqCst);
                if let Ok(mut rt) = runtime().lock() {
                    rt.hook_thread_id = tid;
                }

                let class_name = to_wide("GrindBoardAppTimeHookClass");
                let hinst = GetModuleHandleW(std::ptr::null());
                let wc = WNDCLASSW {
                    lpfnWndProc: Some(tracker_wnd_proc),
                    hInstance: windows::Win32::Foundation::HINSTANCE(hinst),
                    lpszClassName: PCWSTR(class_name.as_ptr()),
                    ..Default::default()
                };
                let _ = RegisterClassW(&wc);

                let hwnd = match CreateWindowExW(
                    WS_EX_TOOLWINDOW,
                    PCWSTR(class_name.as_ptr()),
                    PCWSTR(class_name.as_ptr()),
                    WS_OVERLAPPED,
                    0,
                    0,
                    0,
                    0,
                    Some(HWND_MESSAGE),
                    None,
                    None,
                    None,
                ) {
                    Ok(h) => h,
                    Err(_) => {
                        TRACKER_HOOK_TID.store(0, Ordering::SeqCst);
                        if let Ok(mut rt) = runtime().lock() {
                            rt.hook_thread_running = false;
                            rt.hook_thread_id = 0;
                        }
                        return;
                    }
                };

                let _ = WTSRegisterSessionNotification(hwnd, NOTIFY_FOR_THIS_SESSION);
                // Low-frequency 20s maintenance check (idle threshold + daily limits + midnight split + 60s flush)
                let _ = SetTimer(Some(hwnd), TIMER_ID_MAINTENANCE, 20_000, None);
                let hook = SetWinEventHook(
                    EVENT_SYSTEM_FOREGROUND,
                    EVENT_SYSTEM_FOREGROUND,
                    std::ptr::null_mut(),
                    fg_event_proc,
                    0,
                    0,
                    WINEVENT_OUTOFCONTEXT,
                );

                // Seed initial state immediately
                if TRACKER_ENABLED.load(Ordering::Relaxed) {
                    evaluate_current_state(None);
                }

                let mut msg = MSG::default();
                while GetMessageW(&mut msg, HWND(std::ptr::null_mut()), 0, 0) > 0 {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }

                if hook != 0 {
                    let _ = UnhookWinEvent(hook);
                }
                let _ = WTSUnRegisterSessionNotification(hwnd);
                let _ = DestroyWindow(hwnd);
                // Drain remaining messages
                while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {}

                TRACKER_HOOK_TID.store(0, Ordering::SeqCst);
                if let Ok(mut rt) = runtime().lock() {
                    rt.hook_thread_running = false;
                    rt.hook_thread_id = 0;
                }
            });
        }

        pub fn stop_thread() {
            let tid = TRACKER_HOOK_TID.load(Ordering::SeqCst);
            if tid != 0 {
                unsafe {
                    let _ = PostThreadMessageW(tid, 0x0012 /* WM_QUIT */, WPARAM(0), LPARAM(0));
                }
            }
            close_limit_window_async();
        }

        pub fn minimize_hwnd(raw: isize) {
            if raw == 0 {
                return;
            }
            unsafe {
                let _ = ShowWindow(HWND(raw as *mut c_void), SW_MINIMIZE);
            }
        }

        struct EnumRunningCtx {
            my_pid: u32,
            seen: std::collections::HashSet<String>,
            out: Vec<RunningAppEntry>,
        }

        unsafe extern "system" fn enum_running_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
            if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
                return BOOL(1);
            }
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
            if (ex & WS_EX_TOOLWINDOW.0) != 0 {
                return BOOL(1);
            }
            let text_len = GetWindowTextLengthW(hwnd);
            if text_len <= 0 {
                return BOOL(1);
            }
            let ctx = &mut *(lparam.0 as *mut EnumRunningCtx);
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid == 0 || pid == ctx.my_pid {
                return BOOL(1);
            }
            if let Some((exe, exe_path, _)) = resolve_hwnd_exe(hwnd) {
                if !ctx.seen.insert(exe.clone()) {
                    return BOOL(1);
                }
                let display_name = pretty_name_from_exe(&exe);
                let icon_data_uri = cache_icon_from_path(&exe, &exe_path);
                ctx.out.push(RunningAppEntry {
                    exe,
                    display_name,
                    exe_path,
                    icon_data_uri,
                });
            }
            BOOL(1)
        }

        pub fn list_running_apps() -> Vec<RunningAppEntry> {
            let mut ctx = EnumRunningCtx {
                my_pid: unsafe { GetCurrentProcessId() },
                seen: std::collections::HashSet::new(),
                out: Vec::new(),
            };
            unsafe {
                let _ = EnumWindows(Some(enum_running_proc), LPARAM(&mut ctx as *mut _ as isize));
            }
            ctx.out.sort_by(|a, b| a.display_name.to_ascii_lowercase().cmp(&b.display_name.to_ascii_lowercase()));
            ctx.out
        }
    }

    pub fn init(app: &AppHandle) {
        let _ = APP_HANDLE.set(app.clone());
        let should_run = {
            let Ok(rt) = runtime().lock() else {
                return;
            };
            rt.store.enabled
        };
        TRACKER_ENABLED.store(should_run, Ordering::SeqCst);
        #[cfg(target_os = "windows")]
        if should_run {
            win_hook::start_thread_if_needed();
        }
    }

    pub fn flush_on_exit() {
        TRACKER_ENABLED.store(false, Ordering::SeqCst);
        if let Ok(mut rt) = runtime().lock() {
            commit_active_segment(&mut rt, None);
            flush_if_needed(&mut rt, true);
        }
        #[cfg(target_os = "windows")]
        win_hook::stop_thread();
    }

    pub fn notify_sleep_transition(entering_sleep: bool) {
        if !TRACKER_ENABLED.load(Ordering::Relaxed) {
            return;
        }
        if let Ok(mut rt) = runtime().lock() {
            if entering_sleep {
                let next_kind = if rt.store.track_sleep_mode {
                    SegmentKind::Sleep
                } else {
                    SegmentKind::None
                };
                commit_active_segment(&mut rt, Some((next_kind, 0)));
                flush_if_needed(&mut rt, true);
                if rt.active_prompt.take().is_some() {
                    close_limit_window_async();
                }
            } else {
                commit_active_segment(&mut rt, None);
                flush_if_needed(&mut rt, true);
            }
        }
    }

    pub fn is_enabled() -> bool {
        TRACKER_ENABLED.load(Ordering::Relaxed)
    }

    pub fn toggle_pause_from_tray() {
        let should_close_popup = {
            let Ok(mut rt) = runtime().lock() else {
                return;
            };
            if !rt.store.enabled {
                return;
            }
            commit_active_segment(&mut rt, None);
            rt.store.paused = !rt.store.paused;
            rt.dirty = true;
            flush_if_needed(&mut rt, true);
            if rt.store.paused {
                rt.active_prompt.take().is_some()
            } else {
                false
            }
        };
        if should_close_popup {
            close_limit_window_async();
        }
        sync_tray_pause_item();
        if let Some(app) = APP_HANDLE.get() {
            let _ = app.emit("grindboard-app-time-updated", ());
        }
    }

    pub fn get_config_view() -> AppTimeConfigView {
        let today = local_date_info().0;
        let Ok(rt) = runtime().lock() else {
            return AppTimeConfigView {
                enabled: false,
                paused: false,
                idle_timeout_minutes: 15,
                track_sleep_mode: true,
                track_idle: true,
                track_other: true,
                tracked_apps: Vec::new(),
                recently_seen: Vec::new(),
                today_date: today,
            };
        };
        let tracked_apps: Vec<TrackedAppView> = rt
            .store
            .tracked_apps
            .iter()
            .map(|a| TrackedAppView {
                exe: a.exe.clone(),
                display_name: if a.display_name.trim().is_empty() {
                    pretty_name_from_exe(&a.exe)
                } else {
                    a.display_name.clone()
                },
                daily_limit_minutes: a.daily_limit_minutes,
                exempt_from_idle: a.exempt_from_idle,
                bonus_date: a.bonus_date.clone(),
                bonus_minutes_today: if a.bonus_date.as_deref() == Some(today.as_str()) {
                    a.bonus_minutes_today
                } else {
                    0
                },
                ignore_limit_date: a.ignore_limit_date.clone(),
                icon_data_uri: read_cached_icon_uri(&a.exe),
            })
            .collect();

        // Privacy-safe Recently Seen: ONLY apps that already exist in saved tracked-app history (never unselected apps)
        let active_set: std::collections::HashSet<String> =
            tracked_apps.iter().map(|t| t.exe.clone()).collect();
        let mut recent_exes: BTreeMap<String, String> = BTreeMap::new();
        for (day_key, bucket) in &rt.store.days {
            for exe in bucket.apps.keys() {
                if !active_set.contains(exe) {
                    recent_exes
                        .entry(exe.clone())
                        .and_modify(|prev| {
                            if day_key > prev {
                                *prev = day_key.clone();
                            }
                        })
                        .or_insert_with(|| day_key.clone());
                }
            }
        }
        let mut recent_vec: Vec<(String, String)> = recent_exes.into_iter().collect();
        recent_vec.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        let recently_seen = recent_vec
            .into_iter()
            .take(12)
            .map(|(exe, _)| TrackedAppView {
                display_name: pretty_name_from_exe(&exe),
                icon_data_uri: read_cached_icon_uri(&exe),
                daily_limit_minutes: None,
                exempt_from_idle: false,
                bonus_date: None,
                bonus_minutes_today: 0,
                ignore_limit_date: None,
                exe,
            })
            .collect();

        AppTimeConfigView {
            enabled: rt.store.enabled,
            paused: rt.store.paused,
            idle_timeout_minutes: rt.store.idle_timeout_minutes.clamp(1, 240),
            track_sleep_mode: rt.store.track_sleep_mode,
            track_idle: rt.store.track_idle,
            track_other: rt.store.track_other,
            tracked_apps,
            recently_seen,
            today_date: today,
        }
    }

    pub fn set_config(input: AppTimeConfigInput) -> AppTimeConfigView {
        let today = local_date_info().0;
        let now_enabled = input.enabled;
        if let Ok(mut rt) = runtime().lock() {
            commit_active_segment(&mut rt, None);

            let mut dedup = Vec::new();
            let mut seen = std::collections::HashSet::new();
            for mut app in input.tracked_apps {
                let norm = normalize_exe_name(&app.exe);
                if norm.is_empty() || !seen.insert(norm.clone()) {
                    continue;
                }
                app.exe = norm.clone();
                if app.display_name.trim().is_empty() {
                    app.display_name = pretty_name_from_exe(&norm);
                }
                // Preserve existing bonus/ignore date metadata if caller didn't clear it
                if let Some(prev) = rt.store.tracked_apps.iter().find(|p| p.exe == norm) {
                    if app.bonus_date.is_none() && prev.bonus_date.as_deref() == Some(today.as_str()) {
                        app.bonus_date = prev.bonus_date.clone();
                        app.bonus_minutes_today = prev.bonus_minutes_today;
                    }
                    if app.ignore_limit_date.is_none() && prev.ignore_limit_date.as_deref() == Some(today.as_str()) {
                        app.ignore_limit_date = prev.ignore_limit_date.clone();
                    }
                }
                dedup.push(app);
            }

            let clamped_idle = input.idle_timeout_minutes.clamp(1, 240);
            if clamped_idle != rt.store.idle_timeout_minutes {
                rt.store.idle_timeout_customized = true;
            }
            rt.store.enabled = input.enabled;
            rt.store.paused = input.paused;
            rt.store.idle_timeout_minutes = clamped_idle;
            rt.store.track_sleep_mode = input.track_sleep_mode;
            rt.store.track_idle = input.track_idle;
            rt.store.track_other = input.track_other;
            rt.store.track_idle_other = None;
            rt.store.tracked_apps = dedup;
            prune_old_days(&mut rt.store, &today);
            rt.dirty = true;
            flush_if_needed(&mut rt, true);
        }

        TRACKER_ENABLED.store(now_enabled, Ordering::SeqCst);
        sync_tray_pause_item();
        #[cfg(target_os = "windows")]
        if now_enabled {
            win_hook::start_thread_if_needed();
        } else {
            win_hook::stop_thread();
        }

        get_config_view()
    }

    pub fn get_running_apps() -> Vec<RunningAppEntry> {
        #[cfg(target_os = "windows")]
        {
            win_hook::list_running_apps()
        }
        #[cfg(not(target_os = "windows"))]
        {
            Vec::new()
        }
    }

    pub fn get_stats(range: &str) -> AppTimeStatsResponse {
        let today = local_date_info().0;
        let today_days = parse_date_key_days(&today).unwrap_or(0);
        let span_days: i64 = match range {
            "7d" => 7,
            "30d" => 30,
            _ => 1,
        };
        let norm_range = match range {
            "7d" => "7d",
            "30d" => "30d",
            _ => "today",
        };
        let start_days = today_days - (span_days - 1);
        let start_date = format_date_from_days(start_days);

        let Ok(mut rt) = runtime().lock() else {
            return AppTimeStatsResponse {
                range: norm_range.to_string(),
                start_date,
                end_date: today,
                total_focus_seconds: 0,
                sleep_seconds: 0,
                idle_seconds: 0,
                other_seconds: 0,
                apps: Vec::new(),
            };
        };
        if prune_old_days(&mut rt.store, &today) {
            rt.dirty = true;
        }

        let mut app_totals: BTreeMap<String, u64> = BTreeMap::new();
        let mut sleep_seconds = 0u64;
        let mut idle_seconds = 0u64;
        let mut other_seconds = 0u64;

        for (day_key, bucket) in &rt.store.days {
            if let Some(d) = parse_date_key_days(day_key) {
                if d >= start_days && d <= today_days {
                    sleep_seconds += bucket.sleep_seconds;
                    idle_seconds += bucket.idle_seconds;
                    other_seconds += bucket.other_seconds;
                    for (exe, secs) in &bucket.apps {
                        *app_totals.entry(exe.clone()).or_insert(0) += *secs;
                    }
                }
            }
        }

        // Fold active unsaved segment seconds in-memory (no extra disk write)
        if let Some(ref seg) = rt.active {
            let live = seg.start_instant.elapsed().as_secs();
            if live > 0 {
                match &seg.kind {
                    SegmentKind::TrackedApp(exe) => *app_totals.entry(exe.clone()).or_insert(0) += live,
                    SegmentKind::Sleep => {
                        if rt.store.track_sleep_mode {
                            sleep_seconds += live;
                        }
                    }
                    SegmentKind::Idle => {
                        if rt.store.track_idle {
                            idle_seconds += live;
                        }
                    }
                    SegmentKind::Other => {
                        if rt.store.track_other {
                            other_seconds += live;
                        }
                    }
                    SegmentKind::None => {}
                }
            }
        }

        // Ensure tracked apps appear even at 0s on Today view
        if norm_range == "today" {
            for t in &rt.store.tracked_apps {
                app_totals.entry(t.exe.clone()).or_insert(0);
            }
        }

        let mut rows: Vec<AppTimeStatRow> = app_totals
            .into_iter()
            .map(|(exe, seconds)| {
                let tracked_cfg = rt.store.tracked_apps.iter().find(|t| t.exe == exe);
                AppTimeStatRow {
                    display_name: tracked_cfg
                        .map(|t| {
                            if t.display_name.trim().is_empty() {
                                pretty_name_from_exe(&exe)
                            } else {
                                t.display_name.clone()
                            }
                        })
                        .unwrap_or_else(|| pretty_name_from_exe(&exe)),
                    seconds,
                    daily_limit_minutes: tracked_cfg.and_then(|t| t.daily_limit_minutes),
                    effective_limit_minutes: tracked_cfg.and_then(|t| effective_limit_minutes_for_app(t, &today)),
                    icon_data_uri: read_cached_icon_uri(&exe),
                    is_tracked: tracked_cfg.is_some(),
                    exe,
                }
            })
            .collect();
        rows.sort_by(|a, b| b.seconds.cmp(&a.seconds).then_with(|| a.display_name.cmp(&b.display_name)));
        let total_focus_seconds: u64 = rows.iter().map(|r| r.seconds).sum();

        AppTimeStatsResponse {
            range: norm_range.to_string(),
            start_date,
            end_date: today,
            total_focus_seconds,
            sleep_seconds,
            idle_seconds,
            other_seconds,
            apps: rows,
        }
    }

    pub fn clear_history() {
        if let Ok(mut rt) = runtime().lock() {
            rt.active = None;
            rt.store.days.clear();
            rt.dismissed_until.clear();
            for app in &mut rt.store.tracked_apps {
                app.bonus_date = None;
                app.bonus_minutes_today = 0;
                app.ignore_limit_date = None;
            }
            rt.active_prompt = None;
            rt.dirty = true;
            flush_if_needed(&mut rt, true);
        }
        close_limit_window_async();
    }

    pub fn get_active_prompt() -> Option<AppLimitPrompt> {
        runtime().lock().ok()?.active_prompt.clone()
    }

    pub fn grant_extension(exe: &str, action: &str, minutes: Option<u32>) -> Result<(), String> {
        let norm = normalize_exe_name(exe);
        if norm.is_empty() {
            return Err("Invalid executable name".to_string());
        }
        let today = local_date_info().0;
        let mut hwnd_to_minimize: isize = 0;

        {
            let mut rt = runtime().lock().map_err(|e| e.to_string())?;
            match action {
                "add_minutes" => {
                    let add = minutes.unwrap_or(5).clamp(1, 1440);
                    if let Some(app) = rt.store.tracked_apps.iter_mut().find(|a| normalize_exe_name(&a.exe) == norm) {
                        if app.bonus_date.as_deref() == Some(today.as_str()) {
                            app.bonus_minutes_today = app.bonus_minutes_today.saturating_add(add);
                        } else {
                            app.bonus_date = Some(today);
                            app.bonus_minutes_today = add;
                        }
                        rt.dirty = true;
                        flush_if_needed(&mut rt, true);
                    }
                    rt.dismissed_until.remove(&norm);
                }
                "ignore_today" => {
                    if let Some(app) = rt.store.tracked_apps.iter_mut().find(|a| normalize_exe_name(&a.exe) == norm) {
                        app.ignore_limit_date = Some(today);
                        rt.dirty = true;
                        flush_if_needed(&mut rt, true);
                    }
                    rt.dismissed_until.remove(&norm);
                }
                "dismiss" => {
                    rt.dismissed_until.insert(norm.clone(), Instant::now() + DISMISS_COOLDOWN);
                }
                "minimize" => {
                    hwnd_to_minimize = rt.prompt_hwnd;
                    rt.dismissed_until.insert(norm.clone(), Instant::now() + DISMISS_COOLDOWN);
                }
                _ => return Err(format!("Unsupported action: {action}")),
            }
            if rt.active_prompt.as_ref().map(|p| &p.exe) == Some(&norm) {
                rt.active_prompt = None;
            }
        }

        if action == "minimize" {
            #[cfg(target_os = "windows")]
            win_hook::minimize_hwnd(hwnd_to_minimize);
        }
        close_limit_window_async();
        Ok(())
    }
}

#[tauri::command]
fn get_app_time_config() -> app_time_tracker::AppTimeConfigView {
    app_time_tracker::get_config_view()
}

#[tauri::command]
fn set_app_time_config(config: app_time_tracker::AppTimeConfigInput) -> app_time_tracker::AppTimeConfigView {
    app_time_tracker::set_config(config)
}

#[tauri::command]
async fn get_running_apps_for_tracking() -> Vec<app_time_tracker::RunningAppEntry> {
    tauri::async_runtime::spawn_blocking(app_time_tracker::get_running_apps)
        .await
        .unwrap_or_default()
}

#[tauri::command]
fn get_app_time_stats(range: String) -> app_time_tracker::AppTimeStatsResponse {
    app_time_tracker::get_stats(&range)
}

#[tauri::command]
fn clear_app_time_history() {
    app_time_tracker::clear_history();
}

#[tauri::command]
async fn cache_app_time_icon(exe: String, source_path: String) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || app_time_tracker::cache_icon_from_path(&exe, &source_path))
        .await
        .ok()
        .flatten()
}

#[tauri::command]
fn get_active_app_limit_prompt() -> Option<app_time_tracker::AppLimitPrompt> {
    app_time_tracker::get_active_prompt()
}

#[tauri::command]
async fn resolve_shortcut_exe(path: String) -> Option<String> {
    let trimmed = path.trim().to_string();
    if trimmed.is_empty() {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.ends_with(".exe") {
        let exe = app_time_tracker::normalize_exe_name(&trimmed);
        return if exe.is_empty() { None } else { Some(exe) };
    }
    #[cfg(target_os = "windows")]
    if lower.ends_with(".lnk") {
        return tauri::async_runtime::spawn_blocking(move || {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            let escaped = trimmed.replace('\'', "''");
            let ps_script = format!(
                "$ws = New-Object -ComObject WScript.Shell; $sc = $ws.CreateShortcut('{escaped}'); \
                 $t = $sc.TargetPath; $a = $sc.Arguments; \
                 if ($t) {{ Write-Output \"$t|||$a\" }}"
            );
            let output = std::process::Command::new("powershell")
                .args(["-NoProfile", "-Command", &ps_script])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .ok()?;
            if !output.status.success() {
                return None;
            }
            let raw = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if raw.is_empty() {
                return None;
            }
            let (target, args) = raw.split_once("|||").unwrap_or((raw.as_str(), ""));
            let mut exe = app_time_tracker::normalize_exe_name(target);
            // Handle Squirrel / launcher shortcuts (e.g. Discord/Slack/Teams: Update.exe --processStart Discord.exe)
            if exe == "update.exe" || exe == "cmd.exe" || exe == "powershell.exe" {
                let lower_args = args.to_ascii_lowercase();
                if let Some(idx) = lower_args.find("--processstart") {
                    let rest = args[idx + "--processstart".len()..].trim();
                    let candidate = rest
                        .trim_start_matches(['=', ' '])
                        .trim_matches('"')
                        .split_whitespace()
                        .next()
                        .unwrap_or("");
                    let resolved = app_time_tracker::normalize_exe_name(candidate);
                    if !resolved.is_empty() {
                        exe = resolved;
                    }
                } else if let Some(tok) = args
                    .split_whitespace()
                    .find(|tok| tok.to_ascii_lowercase().trim_matches('"').ends_with(".exe"))
                {
                    let resolved = app_time_tracker::normalize_exe_name(tok.trim_matches('"'));
                    if !resolved.is_empty() {
                        exe = resolved;
                    }
                }
            }
            if exe.is_empty() || exe == "explorer.exe" {
                None
            } else {
                Some(exe)
            }
        })
        .await
        .ok()
        .flatten();
    }
    None
}

#[tauri::command]
fn grant_app_time_extension(exe: String, action: String, minutes: Option<u32>) -> Result<(), String> {
    app_time_tracker::grant_extension(&exe, &action, minutes)
}

#[tauri::command]
fn set_sleep_power_save(app: AppHandle, active: bool) -> Result<(), String> {
    let _guard = sleep_transition_mutex().lock().map_err(|e| e.to_string())?;
    let was_active = win_wallpaper::SLEEP_POWER_SAVE_ACTIVE.load(Ordering::Relaxed);
    if active && was_active && native_sleep::NATIVE_CONTROLS_HWND.load(Ordering::Relaxed) != 0 {
        return Ok(());
    }
    sleep_log(&format!("[sleep] enter active={active}"));
    win_wallpaper::SLEEP_POWER_SAVE_ACTIVE.store(active, Ordering::SeqCst);
    app_time_tracker::notify_sleep_transition(active);
    if let Some(wm_state) = app.try_state::<WallpaperModeState>() {
        if let Ok(guard) = wm_state.wallpaper_tray_item.lock() {
            if let Some(item) = guard.as_ref() {
                let _ = item.set_text(if active { "Wake GrindBoard" } else { "Sleep Mode" });
            }
        }
    }
    sleep_log(&format!("[sleep] flag set SLEEP_POWER_SAVE_ACTIVE={active}"));
    if active {
        native_alarm_audio::stop_alarm(&app);
        win_wallpaper::DASHBOARD_READY.store(false, Ordering::SeqCst);
        win_wallpaper::OVERLAY_HAS_OPEN_MODALS.store(false, Ordering::SeqCst);
        // Create & show BOTH Window A (WorkerW wallpaper) and Window B (layered controls)
        // BEFORE destroying any WebView2 window so the process never becomes headless.
        let want_custom_wp = lock_wallpaper::active_wallpaper_path().is_some();
        native_sleep::open_window(&app);
        let app_clone = app.clone();
        std::thread::spawn(move || {
            let mut both_ready = false;
            for _ in 0..35 {
                std::thread::sleep(Duration::from_millis(60));
                if (!want_custom_wp || native_sleep::NATIVE_SLEEP_HWND.load(Ordering::Relaxed) != 0)
                    && native_sleep::NATIVE_CONTROLS_HWND.load(Ordering::Relaxed) != 0
                    && native_sleep::NATIVE_CONTROLS_ULW_OK.load(Ordering::Relaxed)
                {
                    both_ready = true;
                    break;
                }
            }
            if !both_ready {
                sleep_log("[sleep] abort: native sleep window(s) failed to become ready; keeping dashboard alive");
                win_wallpaper::SLEEP_POWER_SAVE_ACTIVE.store(false, Ordering::SeqCst);
                let _ = reconcile_overlay_window(&app_clone, true);
                return;
            }
            if let Ok(_g) = sleep_transition_mutex().lock() {
                if win_wallpaper::SLEEP_POWER_SAVE_ACTIVE.load(Ordering::Relaxed) {
                    if let Some(ov_win) = app_clone.get_webview_window(OVERLAY_WINDOW_LABEL) {
                        win_wallpaper::set_overlay_visible(&ov_win, false);
                        let _ = ov_win.destroy();
                    }
                    if let Some(idle_win) = app_clone.get_webview_window(IDLE_OVERLAY_WINDOW_LABEL) {
                        let _ = idle_win.hide();
                        let _ = idle_win.destroy();
                    }
                    if let Some(notes_win) = app_clone.get_webview_window(NOTES_WINDOW_LABEL) {
                        let _ = notes_win.destroy();
                    }
                    win_wallpaper::clear_overlay_tracking();
                    win_wallpaper::clear_idle_overlay_tracking();
                    if let Some(main_win) = app_clone.get_webview_window("main") {
                        let _ = main_win.destroy();
                    }
                    sleep_log("[sleep] webviews closed");
                    // Post-teardown Window A probe (+0ms, +300ms, +1000ms) — only when custom wallpaper Window A exists
                    #[cfg(target_os = "windows")]
                    if want_custom_wp {
                        std::thread::spawn(|| {
                        use windows::Win32::Foundation::{GetLastError, HWND, RECT};
                        use windows::Win32::Graphics::Gdi::InvalidateRect;
                        use windows::Win32::UI::WindowsAndMessaging::{
                            GetClassNameW, GetParent, GetWindow, GetWindowRect, IsWindowVisible,
                            SetWindowPos, GW_HWNDPREV, HWND_TOP, SWP_NOACTIVATE, SWP_NOMOVE,
                            SWP_NOSIZE, SWP_SHOWWINDOW,
                        };
                        for (label, wait_ms) in [("0ms", 0u64), ("300ms", 300u64), ("1000ms", 700u64)] {
                            if wait_ms > 0 {
                                std::thread::sleep(Duration::from_millis(wait_ms));
                            }
                            if !win_wallpaper::SLEEP_POWER_SAVE_ACTIVE.load(Ordering::Relaxed) {
                                break;
                            }
                            let wall_raw = native_sleep::NATIVE_SLEEP_HWND.load(Ordering::Relaxed);
                            if wall_raw == 0 {
                                sleep_log(&format!("[sleep-wp] +{label} hwnd=0"));
                                break;
                            }
                            let wh = HWND(wall_raw as *mut std::ffi::c_void);
                            let (has_bg, w, h, paint_cnt, erase_cnt) = native_sleep::wp_diag_snapshot();
                            unsafe {
                                let vis = IsWindowVisible(wh).as_bool();
                                let mut rc = RECT::default();
                                let _ = GetWindowRect(wh, &mut rc);
                                let parent = GetParent(wh).ok();
                                let sib = GetWindow(wh, GW_HWNDPREV).ok().filter(|s| !s.is_invalid());
                                let (sib_vis, sib_cls) = if let Some(s) = sib {
                                    let mut buf = [0u16; 64];
                                    let n = GetClassNameW(s, &mut buf);
                                    let cls = if n > 0 { String::from_utf16_lossy(&buf[..n as usize]) } else { String::new() };
                                    (IsWindowVisible(s).as_bool(), cls)
                                } else {
                                    (false, String::new())
                                };
                                let gle = GetLastError();
                                sleep_log(&format!(
                                    "[sleep-wp] +{label} vis={vis} rect=({},{},{},{}) parent={:?} sib_above={:?}(vis={sib_vis},cls={sib_cls}) hbmp={has_bg} {w}x{h} paints={paint_cnt} erases={erase_cnt} gle={gle:?}",
                                    rc.left, rc.top, rc.right, rc.bottom,
                                    parent.map(|p| p.0),
                                    sib.map(|s| s.0)
                                ));
                                // Re-apply non-topmost WorkerW child Z-order only if hidden or covered by a sibling
                                if !vis || (sib.is_some() && sib_vis) {
                                    let _ = SetWindowPos(
                                        wh,
                                        Some(HWND_TOP),
                                        0,
                                        0,
                                        0,
                                        0,
                                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                                    );
                                    let _ = InvalidateRect(Some(wh), None, false);
                                    sleep_log(&format!("[sleep-wp] +{label} re-raised Window A inside WorkerW + invalidated"));
                                }
                            }
                        }
                        });
                    }
                }
            }
        });
    } else {
        native_sleep::close_if_open();
        let app_clone = app.clone();
        tauri::async_runtime::spawn(async move {
            recreate_main_after_sleep(&app_clone, false);
        });
    }
    Ok(())
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    let allowed = trimmed.starts_with("https://")
        || trimmed.starts_with("http://localhost:")
        || trimmed.starts_with("vscode://")
        || trimmed.starts_with("whatsapp://")
        || trimmed.starts_with("tg://");
    if !allowed {
        return Err(format!("Disallowed URL scheme: {trimmed}"));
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
            return Err(format!("Failed opening external URL ({}): code {}", trimmed, res.0 as isize));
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
    let res = reconcile_overlay_window(&app, false);
    // Pre-warm hidden /idle-overlay once dashboard is ready so timer-complete / idle modals appear instantly.
    let app_warm = app.clone();
    tauri::async_runtime::spawn(async move {
        std::thread::sleep(Duration::from_millis(1200));
        if win_wallpaper::DASHBOARD_READY.load(Ordering::Relaxed)
            && !win_wallpaper::SLEEP_POWER_SAVE_ACTIVE.load(Ordering::Relaxed)
        {
            let _ = ensure_idle_overlay_window(&app_warm, false);
        }
    });
    res
}

#[tauri::command]
async fn set_overlay_modals_open(app: AppHandle, open: bool) -> Result<(), String> {
    win_wallpaper::OVERLAY_HAS_OPEN_MODALS.store(open, Ordering::SeqCst);
    let _ = reconcile_overlay_window(&app, false);
    // Keep "overlay" permanently as an unowned static HWND_TOPMOST toolwindow so Focus Pill,
    // Companion, NotesModal, and RoadmapNotesModal stay consistently topmost.
    if let Some(ov_win) = app.get_webview_window(OVERLAY_WINDOW_LABEL) {
        win_wallpaper::set_overlay_appwindow_style(&ov_win, false);
    }
    Ok(())
}

#[tauri::command]
async fn open_notes_window(app: AppHandle) -> Result<(), String> {
    let (wx, wy, ww, wh) = get_primary_work_area(&app);
    if let Some(existing) = app.get_webview_window(NOTES_WINDOW_LABEL) {
        let _ = existing.set_skip_taskbar(true);
        // Clamp bounds to visible monitor work area so Notes never stays off-screen
        if let (Ok(pos), Ok(size)) = (existing.outer_position(), existing.outer_size()) {
            let max_x = wx + (ww - size.width as i32).max(0);
            let max_y = wy + (wh - size.height as i32).max(0);
            let nx = pos.x.clamp(wx, max_x);
            let ny = pos.y.clamp(wy, max_y);
            if nx != pos.x || ny != pos.y {
                let _ = existing.set_position(PhysicalPosition::new(nx, ny));
            }
        }
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }
    let url = resolve_notes_url(&app);
    let data_dir = resolve_webview_data_dir_handle(&app);
    let w = (ww as f64 * 0.68).clamp(480.0, 960.0);
    let h = (wh as f64 * 0.78).clamp(380.0, 720.0);
    let win = WebviewWindowBuilder::new(&app, NOTES_WINDOW_LABEL, WebviewUrl::External(url))
        .title("GrindBoard Notes")
        .decorations(false)
        .transparent(true)
        .background_color(Color(0, 0, 0, 0))
        .always_on_top(false)
        .skip_taskbar(true) // Dropped Alt+Tab standalone mode — clean minimize-to-side-bubble only
        .resizable(true)
        .center()
        .inner_size(w, h)
        .data_directory(data_dir)
        .additional_browser_args(WEBVIEW_BROWSER_ARGS)
        .initialization_script(OVERLAY_INIT_SCRIPT)
        .build()
        .map_err(|e| format!("Failed creating notes window: {e}"))?;
    win_wallpaper::configure_webview_defaults(&win, true);
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{
            GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE, SWP_FRAMECHANGED,
            SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WS_EX_APPWINDOW, WS_EX_TOOLWINDOW,
        };
        if let Ok(raw) = win.hwnd() {
            let hwnd = HWND(raw.0 as _);
            unsafe {
                let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
                let next_ex = (ex & !(WS_EX_APPWINDOW.0 as isize)) | (WS_EX_TOOLWINDOW.0 as isize);
                let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next_ex);
                let _ = SetWindowPos(hwnd, None, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
            }
        }
    }
    let _ = win.set_skip_taskbar(true);
    let _ = win.set_focus();
    Ok(())
}

#[tauri::command]
async fn close_notes_window(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(NOTES_WINDOW_LABEL) {
        let _ = win.close();
    }
    Ok(())
}

#[tauri::command]
fn set_overlay_notes_minimized(app: AppHandle, _minimized: bool) -> Result<(), String> {
    // Keep Notes excluded from Alt+Tab & taskbar at all times (no SW_HIDE / WS_EX_APPWINDOW juggling)
    if let Some(win) = app.get_webview_window(NOTES_WINDOW_LABEL) {
        let _ = win.set_skip_taskbar(true);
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
fn set_alarm_volume(app: AppHandle, volume: f32) {
    native_alarm_audio::set_alarm_volume(&app, volume);
}

#[tauri::command]
fn stop_alarm_sound(app: AppHandle, reason: Option<String>) {
    native_alarm_audio::stop_alarm_with_reason(
        &app,
        reason.as_deref().unwrap_or("ipc"),
    );
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            eprintln!("[SingleInstance] Secondary launch blocked; focusing existing instance.");
            // Serialize against sleep teardown so WM_COPYDATA never races WebviewWindow::destroy()
            if win_wallpaper::SLEEP_POWER_SAVE_ACTIVE.load(Ordering::Relaxed)
                || app.get_webview_window("main").is_none()
            {
                wake_from_sleep_to_dashboard(app);
                return;
            }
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
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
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
            set_alarm_volume,
            stop_alarm_sound,
            show_idle_overlay,
            reveal_idle_overlay,
            hide_idle_overlay,
            open_admin_window,
            close_admin_window,
            open_external_url,
            set_sleep_power_save,
            get_hide_desktop_icons,
            set_hide_desktop_icons,
            set_desktop_widget_rects,
            sync_fast_unlock_verifier,
            sync_lock_screen_prefs,
            get_lock_screen_wallpaper,
            pick_and_save_lock_wallpaper,
            clear_lock_screen_wallpaper,
            list_installed_apps,
            pick_local_app_file,
            launch_local_app,
            get_app_icon_cached,
            delete_app_icon_cache,
            get_app_time_config,
            set_app_time_config,
            get_running_apps_for_tracking,
            get_app_time_stats,
            clear_app_time_history,
            cache_app_time_icon,
            resolve_shortcut_exe,
            get_active_app_limit_prompt,
            grant_app_time_extension,
            open_notes_window,
            close_notes_window,
            set_overlay_notes_minimized,
            log_updater_event,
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
            .on_page_load(|window, payload| {
                if matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
                    // Kill any lingering native rodio alarm thread immediately on main reload/navigation
                    // so a refresh can never leave a ghost alarm looping with no Stop button.
                    native_alarm_audio::stop_alarm_with_reason(window.app_handle(), "main_page_load");
                }
            })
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
                "toggle_sleep_mode",
                if win_wallpaper::SLEEP_POWER_SAVE_ACTIVE.load(Ordering::Relaxed) {
                    "Wake GrindBoard"
                } else {
                    "Sleep Mode"
                },
            )
            .build(app)?;

            let initial_attached = app
                .state::<WallpaperModeState>()
                .attached
                .load(Ordering::Relaxed);
            let wallpaper_mode_item = MenuItemBuilder::with_id(
                "toggle_wallpaper_mode_tray",
                if initial_attached {
                    "Switch to App Mode"
                } else {
                    "Switch to Wallpaper Mode"
                },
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

            // Explicitly apply default-ON Desktop Interactivity state at startup (not only on toggle)
            win_wallpaper::WALLPAPER_INTERACTIVE_FLAG.store(true, Ordering::SeqCst);
            let initial_hide_icons = load_desktop_icons_state();
            win_wallpaper::DESKTOP_ICONS_HIDDEN_FLAG.store(initial_hide_icons.enabled, Ordering::SeqCst);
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

            let initial_app_time_cfg = app_time_tracker::get_config_view();
            let app_time_pause_item = MenuItemBuilder::with_id(
                "toggle_app_time_pause",
                if !initial_app_time_cfg.enabled {
                    "App Time Tracking (Off)"
                } else if initial_app_time_cfg.paused {
                    "Resume App Time Tracking"
                } else {
                    "Pause App Time Tracking"
                },
            )
            .enabled(initial_app_time_cfg.enabled)
            .build(app)?;
            app_time_tracker::register_tray_pause_item(app_time_pause_item.clone());

            let reload_item = MenuItemBuilder::with_id("reload", "Reload Wallpaper").build(app)?;
            let quit_item = MenuItemBuilder::with_id("quit", "Quit").build(app)?;

            let tray_menu = MenuBuilder::new(app)
                .item(&wallpaper_run_item)
                .item(&wallpaper_mode_item)
                .separator()
                .item(&open_settings_item)
                .item(&companion_visibility_item)
                .item(&floating_widgets_item)
                .item(&hide_icons_item)
                .item(&interactive_item)
                .item(&app_time_pause_item)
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
            let sleep_item_handle = wallpaper_run_item.clone();
            let mode_item_handle = wallpaper_mode_item.clone();

            if !TRAY_CREATED.swap(true, Ordering::SeqCst) {
            let _tray = TrayIconBuilder::with_id("grindboard-tray")
                .icon(tray_icon)
                .tooltip("GrindBoard Wallpaper")
                .menu(&tray_menu)
                .show_menu_on_left_click(false)
                .on_menu_event(move |app, event| match event.id().as_ref() {
                    "toggle_sleep_mode" | "toggle_wallpaper_run" => {
                        let sleeping = win_wallpaper::SLEEP_POWER_SAVE_ACTIVE.load(Ordering::Relaxed)
                            || app.get_webview_window("main").is_none();
                        if sleeping {
                            let _ = sleep_item_handle.set_text("Sleep Mode");
                            wake_from_sleep_to_dashboard(app);
                        } else {
                            let _ = sleep_item_handle.set_text("Wake GrindBoard");
                            let _ = set_sleep_power_save(app.clone(), true);
                        }
                    }
                    "toggle_wallpaper_mode_tray" => {
                        if win_wallpaper::SLEEP_POWER_SAVE_ACTIVE.load(Ordering::Relaxed)
                            || app.get_webview_window("main").is_none()
                        {
                            wake_from_sleep_to_dashboard(app);
                            return;
                        }
                        let attached = app
                            .state::<WallpaperModeState>()
                            .attached
                            .load(Ordering::SeqCst);
                        if let Ok(now_attached) = apply_wallpaper_mode(app, !attached) {
                            let _ = mode_item_handle.set_text(if now_attached {
                                "Switch to App Mode"
                            } else {
                                "Switch to Wallpaper Mode"
                            });
                        }
                    }
                    "toggle_app_time_pause" => {
                        app_time_tracker::toggle_pause_from_tray();
                    }
                    "open_settings" => {
                        if win_wallpaper::SLEEP_POWER_SAVE_ACTIVE.load(Ordering::Relaxed)
                            || app.get_webview_window("main").is_none()
                        {
                            wake_from_sleep_to_dashboard(app);
                            return;
                        }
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
                        if win_wallpaper::SLEEP_POWER_SAVE_ACTIVE.load(Ordering::Relaxed)
                            || app.get_webview_window("main").is_none()
                        {
                            wake_from_sleep_to_dashboard(app);
                            return;
                        }
                        let _ = set_wallpaper_running(app, true);
                        let app_owned = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let _ = reload_grindboard(app_owned).await;
                        });
                    }
                    "quit" => {
                        APP_QUITTING.store(true, Ordering::SeqCst);
                        app_time_tracker::flush_on_exit();
                        win_wallpaper::SLEEP_POWER_SAVE_ACTIVE.store(false, Ordering::SeqCst);
                        native_sleep::close_if_open();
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

            app_time_tracker::init(app_handle);

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building GrindBoard Wallpaper application");

    app.run(|app_handle, event| {
        match event {
            RunEvent::ExitRequested { api, .. } => {
                // Keep process alive during true zero-WebView Sleep / Lock mode (never block explicit Quit)
                if !APP_QUITTING.load(Ordering::Relaxed)
                    && win_wallpaper::SLEEP_POWER_SAVE_ACTIVE.load(Ordering::Relaxed)
                {
                    sleep_log("[sleep] exit_requested prevented");
                    api.prevent_exit();
                }
            }
            RunEvent::Exit => {
                app_time_tracker::flush_on_exit();
                native_sleep::close_if_open();
                restore_desktop_icons_on_exit(app_handle);
                native_alarm_audio::stop_alarm(app_handle);
                close_all_overlay_windows(app_handle);
            }
            _ => {}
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
