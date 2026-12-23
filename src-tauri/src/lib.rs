use serde::Serialize;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use url::Url;

const GITHUB_OWNER: &str = "EhspGithub";
const GITHUB_REPO: &str = "Sakhteman_AIS";
const GITHUB_LATEST_RELEASE_URL: &str =
    "https://api.github.com/repos/EhspGithub/Sakhteman_AIS/releases/latest";
const ALLOWED_DOWNLOAD_HOSTS: &[&str] = &[
    "github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
    "github-releases.githubusercontent.com",
];
const MAX_DB_BYTES: usize = 50 * 1024 * 1024;
const MAX_INSTALLER_BYTES: u64 = 250 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    version: String,
    platform: String,
    arch: String,
    is_packaged: bool,
    is_portable: bool,
    runtime: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateProgressEvent {
    phase: String,
    percent: u8,
    downloaded_bytes: u64,
    total_bytes: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CheckUpdateResponse {
    ok: bool,
    current_version: String,
    release: Option<serde_json::Value>,
    error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct InstallUpdateResponse {
    ok: bool,
    file_name: Option<String>,
    error: Option<String>,
}

fn resolve_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("خطا در یافتن مسیر ذخیره‌سازی داده: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("خطا در ایجاد پوشه داده برنامه: {e}"))?;
    Ok(dir)
}

fn atomic_write_json(path: &Path, serialized_json: &str) -> Result<(), String> {
    if serialized_json.len() > MAX_DB_BYTES {
        return Err("حجم فایل داده بیش از حد مجاز است.".to_string());
    }
    serde_json::from_str::<serde_json::Value>(serialized_json)
        .map_err(|_| "ساختار JSON داده معتبر نیست.".to_string())?;

    let tmp_path = path.with_extension("json.tmp");
    {
        let mut file = File::create(&tmp_path)
            .map_err(|e| format!("خطا در ایجاد فایل موقت ذخیره‌سازی: {e}"))?;
        file.write_all(serialized_json.as_bytes())
            .map_err(|e| format!("خطا در نوشتن داده روی دیسک: {e}"))?;
        file.sync_all()
            .map_err(|e| format!("خطا در همگام‌سازی فایل روی دیسک: {e}"))?;
    }
    fs::rename(&tmp_path, path).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("خطا در جایگزینی فایل داده: {e}")
    })
}

#[cfg(target_os = "windows")]
fn find_legacy_electron_db_path() -> Option<PathBuf> {
    let appdata = std::env::var_os("APPDATA")?;
    let base = PathBuf::from(appdata);
    for folder in ["HesabSakhteman", "hesab-sakhteman"] {
        let candidate = base.join(folder).join("hesab-sakhteman.json");
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

#[cfg(not(target_os = "windows"))]
fn find_legacy_electron_db_path() -> Option<PathBuf> {
    None
}

fn detect_is_portable() -> bool {
    if cfg!(debug_assertions) {
        return false;
    }
    let Ok(exe_path) = std::env::current_exe() else {
        return false;
    };
    if let Some(exe_dir) = exe_path.parent() {
        if exe_dir.join("uninstall.exe").exists() {
            return false;
        }
    }
    let lower = exe_path.to_string_lossy().to_ascii_lowercase();
    if lower.contains("\\program files") || lower.contains("\\appdata\\local\\hesabsakhteman") {
        return false;
    }
    true
}

fn validate_download_url(raw_url: &str) -> Result<Url, String> {
    let parsed = Url::parse(raw_url.trim()).map_err(|_| "نشانی فایل بروزرسانی معتبر نیست.".to_string())?;
    if parsed.scheme() != "https" {
        return Err("فقط دریافت امن از طریق HTTPS مجاز است.".to_string());
    }
    if parsed.host_str().map(|h| h.to_ascii_lowercase()).as_deref() != Some("github.com") {
        return Err("نشانی دانلود باید متعلق به GitHub رسمی پروژه باشد.".to_string());
    }
    let expected_prefix = format!("/{GITHUB_OWNER}/{GITHUB_REPO}/releases/download/");
    let path = parsed.path();
    if !path.starts_with(&expected_prefix) || path.contains("..") {
        return Err("مسیر فایل دانلود خارج از انتشار رسمی مخزن است.".to_string());
    }
    let lower_path = path.to_ascii_lowercase();
    if !lower_path.ends_with(".exe") && !lower_path.ends_with(".msi") {
        return Err("فقط فایل‌های نصبی ویندوز (.exe یا .msi) قابل اجرا هستند.".to_string());
    }
    Ok(parsed)
}

fn validate_installer_filename(raw_name: &str) -> Result<String, String> {
    let clean = raw_name.trim();
    if clean.is_empty() || clean.len() > 160 {
        return Err("نام فایل بروزرسانی معتبر نیست.".to_string());
    }
    if clean.contains("..") || clean.contains('/') || clean.contains('\\') {
        return Err("نام فایل بروزرسانی شامل کاراکتر غیرمجاز است.".to_string());
    }
    if !clean
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_')
    {
        return Err("نام فایل بروزرسانی فقط می‌تواند شامل حروف لاتین، عدد، خط تیره و نقطه باشد.".to_string());
    }
    let lower = clean.to_ascii_lowercase();
    if !lower.starts_with("hesabsakhteman-") || (!lower.ends_with(".exe") && !lower.ends_with(".msi")) {
        return Err("نام فایل بروزرسانی با الگوی رسمی برنامه مطابقت ندارد.".to_string());
    }
    Ok(clean.to_string())
}

fn validate_external_release_url(raw_url: &str) -> Result<Url, String> {
    let parsed = Url::parse(raw_url.trim()).map_err(|_| "نشانی صفحه انتشار معتبر نیست.".to_string())?;
    if parsed.scheme() != "https" {
        return Err("فقط باز کردن نشانی‌های HTTPS مجاز است.".to_string());
    }
    if parsed.host_str().map(|h| h.to_ascii_lowercase()).as_deref() != Some("github.com") {
        return Err("فقط باز کردن صفحه رسمی GitHub پروژه مجاز است.".to_string());
    }
    let expected_prefix = format!("/{GITHUB_OWNER}/{GITHUB_REPO}/releases");
    if !parsed.path().starts_with(&expected_prefix) {
        return Err("مسیر نشانی خارج از صفحه انتشارهای پروژه است.".to_string());
    }
    Ok(parsed)
}

#[tauri::command]
fn load_database(app: AppHandle) -> Result<Option<String>, String> {
    let dir = resolve_data_dir(&app)?;
    let db_path = dir.join("hesab-sakhteman.json");

    if db_path.is_file() {
        let content = fs::read_to_string(&db_path)
            .map_err(|e| format!("خطا در خواندن فایل پایگاه داده: {e}"))?;
        return Ok(Some(content));
    }

    // Seamless one-time migration from legacy Electron %APPDATA%\HesabSakhteman\hesab-sakhteman.json
    if let Some(legacy_path) = find_legacy_electron_db_path() {
        if let Ok(content) = fs::read_to_string(&legacy_path) {
            if serde_json::from_str::<serde_json::Value>(&content).is_ok() {
                let _ = atomic_write_json(&db_path, &content);
                return Ok(Some(content));
            }
        }
    }

    Ok(None)
}

#[tauri::command]
fn save_database(app: AppHandle, serialized_json: String) -> Result<bool, String> {
    let dir = resolve_data_dir(&app)?;
    let db_path = dir.join("hesab-sakhteman.json");
    atomic_write_json(&db_path, &serialized_json)?;
    Ok(true)
}

#[tauri::command]
fn save_emergency_snapshot(app: AppHandle, serialized_json: String) -> Result<bool, String> {
    let dir = resolve_data_dir(&app)?;
    let snap_path = dir.join("emergency-pre-restore.json");
    atomic_write_json(&snap_path, &serialized_json)?;
    Ok(true)
}

#[tauri::command]
fn load_emergency_snapshot(app: AppHandle) -> Result<Option<String>, String> {
    let dir = resolve_data_dir(&app)?;
    let snap_path = dir.join("emergency-pre-restore.json");
    if !snap_path.is_file() {
        return Ok(None);
    }
    let content = fs::read_to_string(&snap_path)
        .map_err(|e| format!("خطا در خواندن نسخه پشتیبان اضطراری: {e}"))?;
    Ok(Some(content))
}

#[tauri::command]
fn get_app_info(app: AppHandle) -> AppInfo {
    AppInfo {
        version: app.package_info().version.to_string(),
        platform: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        is_packaged: !cfg!(debug_assertions),
        is_portable: detect_is_portable(),
        runtime: "tauri".to_string(),
    }
}

#[tauri::command]
async fn check_for_updates(app: AppHandle) -> CheckUpdateResponse {
    let current_version = app.package_info().version.to_string();
    let ver_for_ua = current_version.clone();

    let result = tauri::async_runtime::spawn_blocking(move || -> Result<serde_json::Value, String> {
        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(20))
            .build()
            .map_err(|e| format!("خطا در ایجاد اتصال شبکه: {e}"))?;

        let resp = client
            .get(GITHUB_LATEST_RELEASE_URL)
            .header("User-Agent", format!("HesabSakhteman-Tauri/{ver_for_ua}"))
            .header("Accept", "application/vnd.github+json")
            .send()
            .map_err(|_| "اتصال به سرور GitHub برقرار نشد. لطفاً اتصال اینترنت خود را بررسی کنید.".to_string())?;

        let status = resp.status();
        if !status.is_success() {
            return Err(match status.as_u16() {
                404 => "هنوز نسخه منتشرشده‌ای در مخزن یافت نشد.".to_string(),
                403 => "محدودیت موقت درخواست به GitHub رخ داده است؛ چند دقیقه بعد دوباره تلاش کنید.".to_string(),
                code => format!("خطا در دریافت اطلاعات نسخه جدید (کد {code})."),
            });
        }

        resp.json::<serde_json::Value>()
            .map_err(|_| "پاسخ دریافتی از سرور انتشار قابل خواندن نبود.".to_string())
    })
    .await;

    match result {
        Ok(Ok(release)) => CheckUpdateResponse {
            ok: true,
            current_version,
            release: Some(release),
            error: None,
        },
        Ok(Err(err)) => CheckUpdateResponse {
            ok: false,
            current_version,
            release: None,
            error: Some(err),
        },
        Err(_) => CheckUpdateResponse {
            ok: false,
            current_version,
            release: None,
            error: Some("خطای داخلی در بررسی بروزرسانی رخ داد.".to_string()),
        },
    }
}

#[tauri::command]
async fn download_and_install_update(
    app: AppHandle,
    download_url: String,
    file_name: String,
    expected_size: u64,
) -> InstallUpdateResponse {
    if !cfg!(target_os = "windows") {
        return InstallUpdateResponse {
            ok: false,
            file_name: None,
            error: Some("نصب مستقیم بروزرسانی فقط در نسخه دسکتاپ ویندوز پشتیبانی می‌شود.".to_string()),
        };
    }

    let validated_url = match validate_download_url(&download_url) {
        Ok(u) => u,
        Err(err) => {
            return InstallUpdateResponse {
                ok: false,
                file_name: None,
                error: Some(err),
            }
        }
    };

    let safe_name = match validate_installer_filename(&file_name) {
        Ok(n) => n,
        Err(err) => {
            return InstallUpdateResponse {
                ok: false,
                file_name: None,
                error: Some(err),
            }
        }
    };

    let app_clone = app.clone();
    let version = app.package_info().version.to_string();
    let safe_name_clone = safe_name.clone();

    let task = tauri::async_runtime::spawn_blocking(move || -> Result<PathBuf, String> {
        let redirect_policy = reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 5 {
                return attempt.error("تعداد ریدایرکت‌های دانلود بیش از حد مجاز است.");
            }
            let next_url = attempt.url();
            let scheme_ok = next_url.scheme() == "https";
            let host_ok = next_url
                .host_str()
                .map(|h| ALLOWED_DOWNLOAD_HOSTS.contains(&h.to_ascii_lowercase().as_str()))
                .unwrap_or(false);
            if scheme_ok && host_ok {
                attempt.follow()
            } else {
                attempt.error("مقصد دانلود خارج از دامنه‌های مجاز GitHub است.")
            }
        });

        let client = reqwest::blocking::Client::builder()
            .connect_timeout(Duration::from_secs(20))
            .timeout(Duration::from_secs(600))
            .redirect(redirect_policy)
            .build()
            .map_err(|e| format!("خطا در آماده‌سازی دریافت فایل: {e}"))?;

        let mut response = client
            .get(validated_url)
            .header("User-Agent", format!("HesabSakhteman-Tauri/{version}"))
            .send()
            .map_err(|_| "دریافت فایل بروزرسانی با خطای شبکه مواجه شد.".to_string())?;

        if !response.status().is_success() {
            return Err(format!(
                "دریافت فایل بروزرسانی ناموفق بود (کد {}).",
                response.status().as_u16()
            ));
        }

        let updates_dir = std::env::temp_dir().join("hesab-sakhteman-updates");
        fs::create_dir_all(&updates_dir)
            .map_err(|e| format!("خطا در ایجاد پوشه موقت بروزرسانی: {e}"))?;

        let part_path = updates_dir.join(format!("{safe_name_clone}.part"));
        let final_path = updates_dir.join(&safe_name_clone);

        if part_path.exists() {
            let _ = fs::remove_file(&part_path);
        }

        let total_bytes = response.content_length().unwrap_or(expected_size);
        let mut downloaded_bytes: u64 = 0;
        let mut last_emit = Instant::now();
        let mut buf = [0u8; 65536];

        let download_result: Result<(), String> = (|| {
            let mut out_file = File::create(&part_path)
                .map_err(|e| format!("خطا در ایجاد فایل موقت دانلود: {e}"))?;

            loop {
                let n = response
                    .read(&mut buf)
                    .map_err(|e| format!("خطا هنگام دریافت فایل بروزرسانی: {e}"))?;
                if n == 0 {
                    break;
                }
                downloaded_bytes = downloaded_bytes.saturating_add(n as u64);
                if downloaded_bytes > MAX_INSTALLER_BYTES {
                    return Err("حجم فایل دریافتی بیش از سقف مجاز است.".to_string());
                }
                out_file
                    .write_all(&buf[..n])
                    .map_err(|e| format!("خطا در ذخیره فایل بروزرسانی روی دیسک: {e}"))?;

                if last_emit.elapsed() >= Duration::from_millis(100) {
                    last_emit = Instant::now();
                    let percent = if total_bytes > 0 {
                        ((downloaded_bytes.saturating_mul(100)) / total_bytes).min(99) as u8
                    } else {
                        0
                    };
                    let _ = app_clone.emit(
                        "hesab:update-progress",
                        UpdateProgressEvent {
                            phase: "downloading".to_string(),
                            percent,
                            downloaded_bytes,
                            total_bytes,
                        },
                    );
                }
            }

            out_file
                .flush()
                .map_err(|e| format!("خطا در تکمیل ذخیره فایل بروزرسانی: {e}"))?;
            Ok(())
        })();

        if let Err(err) = download_result {
            let _ = fs::remove_file(&part_path);
            return Err(err);
        }

        let _ = app_clone.emit(
            "hesab:update-progress",
            UpdateProgressEvent {
                phase: "verifying".to_string(),
                percent: 99,
                downloaded_bytes,
                total_bytes: if total_bytes > 0 { total_bytes } else { downloaded_bytes },
            },
        );

        if downloaded_bytes == 0 {
            let _ = fs::remove_file(&part_path);
            return Err("فایل دریافت‌شده خالی است.".to_string());
        }

        if expected_size > 0 && downloaded_bytes != expected_size {
            let _ = fs::remove_file(&part_path);
            return Err(
                "حجم فایل دریافت‌شده با مقدار رسمی انتشار مطابقت ندارد؛ لطفاً دوباره تلاش کنید."
                    .to_string(),
            );
        }

        if final_path.exists() {
            let _ = fs::remove_file(&final_path);
        }
        fs::rename(&part_path, &final_path).map_err(|e| {
            let _ = fs::remove_file(&part_path);
            format!("خطا در آماده‌سازی فایل نصبی: {e}")
        })?;

        let _ = app_clone.emit(
            "hesab:update-progress",
            UpdateProgressEvent {
                phase: "launching".to_string(),
                percent: 100,
                downloaded_bytes,
                total_bytes: downloaded_bytes,
            },
        );

        let spawn_result = if safe_name_clone.to_ascii_lowercase().ends_with(".msi") {
            Command::new("msiexec.exe").arg("/i").arg(&final_path).spawn()
        } else {
            Command::new(&final_path).spawn()
        };

        spawn_result.map_err(|e| format!("خطا در اجرای فایل نصب بروزرسانی: {e}"))?;

        let app_for_exit = app_clone.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(450));
            app_for_exit.exit(0);
        });

        Ok(final_path)
    })
    .await;

    match task {
        Ok(Ok(_)) => InstallUpdateResponse {
            ok: true,
            file_name: Some(safe_name),
            error: None,
        },
        Ok(Err(err)) => InstallUpdateResponse {
            ok: false,
            file_name: None,
            error: Some(err),
        },
        Err(_) => InstallUpdateResponse {
            ok: false,
            file_name: None,
            error: Some("خطای داخلی هنگام اجرای بروزرسانی رخ داد.".to_string()),
        },
    }
}

#[tauri::command]
fn open_external_url(url: String) -> Result<bool, String> {
    let parsed = validate_external_release_url(&url)?;
    let url_str = parsed.as_str();

    #[cfg(target_os = "windows")]
    let spawn_res = Command::new("rundll32.exe")
        .args(["url.dll,FileProtocolHandler", url_str])
        .spawn();

    #[cfg(target_os = "macos")]
    let spawn_res = Command::new("open").arg(url_str).spawn();

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    let spawn_res = Command::new("xdg-open").arg(url_str).spawn();

    spawn_res
        .map(|_| true)
        .map_err(|e| format!("خطا در باز کردن نشانی در مرورگر: {e}"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            load_database,
            save_database,
            save_emergency_snapshot,
            load_emergency_snapshot,
            get_app_info,
            check_for_updates,
            download_and_install_update,
            open_external_url
        ])
        .run(tauri::generate_context!())
        .expect("error while running Hesab Sakhteman desktop application");
}
