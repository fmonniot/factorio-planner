//! The app's self-update: two commands the planner calls, over Tauri's updater plugin.
//!
//! The page can only ask the app to look for an update and to install the one it found. It names no URL and no version, and the
//! capability grants nothing from the plugin itself, so it cannot point the updater anywhere else.

use std::path::Path;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::{Error, Update, Updater, UpdaterExt};
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;

/// The environment variable that replaces the update endpoint in a debug build. A release build ignores it, so a player's
/// environment can never redirect the updater.
#[cfg(debug_assertions)]
const ENDPOINT_OVERRIDE: &str = "FACTORIO_PLANNER_UPDATE_URL";

/// What the app knows about an update it found, as the planner shows it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UpdateInfo {
    version: String,
    /// The release's notes, as the manifest carries them.
    notes: Option<String>,
    /// When the release was published, RFC 3339.
    date: Option<String>,
}

impl UpdateInfo {
    fn new(version: &str, notes: Option<&str>, date: Option<OffsetDateTime>) -> Self {
        Self {
            version: version.to_owned(),
            notes: notes.map(str::to_owned),
            date: date.and_then(|date| date.format(&Rfc3339).ok()),
        }
    }

    fn of(update: &Update) -> Self {
        Self::new(&update.version, update.body.as_deref(), update.date)
    }
}

/// Why a check or an install did not work: a sentence ready to show the player, and the technical cause for a details line.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub(crate) struct Failure {
    message: String,
    detail: Option<String>,
}

impl Failure {
    fn new(message: &str, detail: Option<String>) -> Self {
        Self {
            message: message.to_owned(),
            detail,
        }
    }
}

/// The answer to a check. A failed check is a value and not an error, so the page decides how loud to be: quiet for the
/// automatic check, a sentence for one the player asked for.
#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum Checked {
    UpToDate,
    Available(UpdateInfo),
    Failed(Failure),
}

impl Checked {
    /// `result` is the check's outcome with the update already reduced to what the page sees; the cause of a failure is the text
    /// of the updater's error.
    fn from_result(result: Result<Option<UpdateInfo>, String>) -> Self {
        match result {
            Ok(Some(info)) => Self::Available(info),
            Ok(None) => Self::UpToDate,
            Err(cause) => Self::Failed(Failure::new("Could not check for updates.", Some(cause))),
        }
    }
}

/// How far a download has come. `total` is missing when the server does not say how big the file is.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub(crate) struct Progress {
    downloaded: u64,
    total: Option<u64>,
}

/// What the last check found, and whether an install is under way. Managed state, so `install_update` can only install what
/// `check_for_update` found.
#[derive(Default)]
pub(crate) struct Updates {
    found: Mutex<Option<Update>>,
    installing: AtomicBool,
}

/// Holds the "installing" flag for as long as it lives, so a second install cannot start and a failed one lets the next try.
struct InstallLock<'a>(&'a AtomicBool);

impl<'a> InstallLock<'a> {
    fn take(flag: &'a AtomicBool) -> Option<Self> {
        flag.compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .ok()
            .map(|_| Self(flag))
    }
}

impl Drop for InstallLock<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

/// The endpoint a debug build was told to use, if any. `Ok(None)` when the variable is unset or empty.
#[cfg(debug_assertions)]
fn endpoint_override(value: Option<&str>) -> Result<Option<tauri::Url>, String> {
    match value.map(str::trim).filter(|value| !value.is_empty()) {
        None => Ok(None),
        Some(text) => tauri::Url::parse(text)
            .map(Some)
            .map_err(|e| format!("{ENDPOINT_OVERRIDE} is not a URL: {e}")),
    }
}

/// The updater for this check. A debug build asks nothing of the real endpoint, since its version is not a release's and it
/// would offer to replace a development binary: it checks only against `FACTORIO_PLANNER_UPDATE_URL`, and says "up to date"
/// without it.
fn build_updater(app: &AppHandle) -> Result<Option<Updater>, String> {
    let builder = app.updater_builder();
    #[cfg(debug_assertions)]
    let builder = match endpoint_override(std::env::var(ENDPOINT_OVERRIDE).ok().as_deref())? {
        Some(url) => builder.endpoints(vec![url]).map_err(|e| e.to_string())?,
        None => return Ok(None),
    };
    builder.build().map(Some).map_err(|e| e.to_string())
}

/// Asks the update endpoint whether a newer version exists and, if so, remembers it for `install_update`. Any failure (offline,
/// no manifest yet, a bad one) comes back as `Failed` and a line on stderr.
#[tauri::command]
pub(crate) async fn check_for_update(app: AppHandle) -> Checked {
    let found = async {
        let Some(updater) = build_updater(&app)? else {
            return Ok(None);
        };
        updater.check().await.map_err(|e| e.to_string())
    }
    .await;
    let updates = app.state::<Updates>();
    // The slot holds what the latest check found, so a failed check empties it: `install_update` never installs an update
    // that the page was last told nothing about. While an install runs the slot is left alone, since the page is showing it.
    let (reduced, stored) = match found {
        Ok(found) => (Ok(found.as_ref().map(UpdateInfo::of)), found),
        Err(cause) => (Err(cause), None),
    };
    if !updates.installing.load(Ordering::Acquire)
        && let Ok(mut slot) = updates.found.lock()
    {
        *slot = stored;
    }
    if let Err(cause) = &reduced {
        eprintln!("the update check failed: {cause}");
    }
    Checked::from_result(reduced)
}

/// Downloads, verifies and installs the update the last check found, streaming its progress, then restarts the app. It takes
/// no URL and no version. On Windows the installer ends the process itself. It returns only when something went wrong.
#[tauri::command]
pub(crate) async fn install_update(
    app: AppHandle,
    on_progress: Channel<Progress>,
) -> Result<(), Failure> {
    let updates = app.state::<Updates>();
    let Some(_lock) = InstallLock::take(&updates.installing) else {
        return Err(Failure::new("An update is already being installed.", None));
    };
    let found = updates.found.lock().ok().and_then(|slot| slot.clone());
    let Some(update) = found else {
        return Err(Failure::new(
            "There is no update to install. Check for updates first.",
            None,
        ));
    };
    let mut downloaded = 0u64;
    let result = update
        .download_and_install(
            |chunk, total| {
                downloaded += chunk as u64;
                // The page may have gone away; the install carries on without it.
                let _ = on_progress.send(Progress { downloaded, total });
            },
            || {},
        )
        .await;
    match result {
        Ok(()) => app.restart(),
        Err(err) => {
            eprintln!("the update could not be installed: {err}");
            Err(install_failure(
                &err,
                std::env::current_exe().ok().as_deref(),
            ))
        }
    }
}

/// Where the app runs from makes an update impossible: a mounted disk image, or the read-only copy macOS makes of an app opened
/// from Downloads (translocation).
fn runs_from_read_only_place(exe: &Path) -> bool {
    exe.starts_with("/Volumes")
        || exe
            .components()
            .any(|part| part.as_os_str() == "AppTranslocation")
}

/// The sentence for an app that cannot replace itself where it is.
const MOVE_APP: &str = if cfg!(target_os = "macos") {
    "Factorio Planner cannot update itself from here. Move it to the Applications folder, then open it again."
} else {
    "Factorio Planner cannot update itself from here. Move it to a folder you can write to, then open it again."
};

/// The sentence and the details for an update that failed, `exe` being the running app's path when it is known.
fn install_failure(err: &Error, exe: Option<&Path>) -> Failure {
    let cause = Some(err.to_string());
    // A download that failed says so wherever the app runs from; the location explains only a failed replacement.
    if matches!(err, Error::Network(_) | Error::Reqwest(_)) {
        return Failure::new(
            "The update could not be downloaded. Check your connection, then try again.",
            cause,
        );
    }
    let read_only =
        matches!(err, Error::Io(io) if io.kind() == std::io::ErrorKind::ReadOnlyFilesystem);
    if read_only || exe.is_some_and(runs_from_read_only_place) {
        Failure::new(MOVE_APP, cause)
    } else {
        Failure::new("The update could not be installed.", cause)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Error as IoError, ErrorKind};
    use std::path::PathBuf;

    fn date(text: &str) -> OffsetDateTime {
        OffsetDateTime::parse(text, &Rfc3339).expect("a date")
    }

    #[test]
    fn a_found_update_is_reduced_to_what_the_page_shows() {
        let info = UpdateInfo::new("0.22.0", Some("Notes"), Some(date("2026-12-01T10:00:00Z")));
        assert_eq!(info.version, "0.22.0");
        assert_eq!(info.notes.as_deref(), Some("Notes"));
        assert_eq!(info.date.as_deref(), Some("2026-12-01T10:00:00Z"));
        let bare = UpdateInfo::new("0.22.0", None, None);
        assert_eq!((bare.notes, bare.date), (None, None));
    }

    #[test]
    fn a_check_comes_back_as_available_up_to_date_or_failed() {
        let info = UpdateInfo::new("0.22.0", None, None);
        assert_eq!(
            Checked::from_result(Ok(Some(info.clone()))),
            Checked::Available(info)
        );
        assert_eq!(Checked::from_result(Ok(None)), Checked::UpToDate);
        let Checked::Failed(failure) = Checked::from_result(Err("404".into())) else {
            panic!("expected Failed")
        };
        assert_eq!(failure.message, "Could not check for updates.");
        assert_eq!(failure.detail.as_deref(), Some("404"));
    }

    #[test]
    fn the_page_reads_a_check_as_a_tagged_object() {
        let json = |checked: &Checked| serde_json::to_value(checked).expect("JSON");
        assert_eq!(
            json(&Checked::UpToDate),
            serde_json::json!({ "kind": "upToDate" })
        );
        assert_eq!(
            json(&Checked::Available(UpdateInfo::new(
                "0.22.0",
                Some("n"),
                None
            ))),
            serde_json::json!({ "kind": "available", "version": "0.22.0", "notes": "n", "date": null })
        );
        assert_eq!(
            json(&Checked::Failed(Failure::new("No.", Some("why".into())))),
            serde_json::json!({ "kind": "failed", "message": "No.", "detail": "why" })
        );
        assert_eq!(
            serde_json::to_value(Progress {
                downloaded: 5,
                total: None
            })
            .expect("JSON"),
            serde_json::json!({ "downloaded": 5, "total": null })
        );
    }

    #[test]
    fn only_one_install_runs_at_a_time_and_a_finished_one_frees_the_next() {
        let flag = AtomicBool::new(false);
        let first = InstallLock::take(&flag).expect("free");
        assert!(InstallLock::take(&flag).is_none());
        drop(first);
        assert!(InstallLock::take(&flag).is_some());
    }

    #[test]
    fn a_mounted_disk_image_and_a_translocated_app_are_read_only_places() {
        let from = |path: &str| runs_from_read_only_place(&PathBuf::from(path));
        assert!(from(
            "/Volumes/Factorio Planner/Factorio Planner.app/Contents/MacOS/app"
        ));
        assert!(from(
            "/private/var/folders/x/AppTranslocation/ABC/d/Factorio Planner.app/Contents/MacOS/app"
        ));
        assert!(!from(
            "/Applications/Factorio Planner.app/Contents/MacOS/app"
        ));
        assert!(!from(
            "/Users/me/Applications/Factorio Planner.app/Contents/MacOS/app"
        ));
        assert!(!from("/home/me/Downloads/Volumes.AppImage"));
    }

    #[test]
    fn a_read_only_place_gets_the_sentence_that_names_the_fix() {
        let read_only = Error::Io(IoError::from(ErrorKind::ReadOnlyFilesystem));
        let failure = install_failure(&read_only, None);
        assert_eq!(failure.message, MOVE_APP);
        assert!(failure.detail.is_some());
        // The location alone is enough, whatever the error was.
        let other = Error::Io(IoError::from(ErrorKind::PermissionDenied));
        let from_dmg =
            PathBuf::from("/Volumes/Factorio Planner/Factorio Planner.app/Contents/MacOS/app");
        assert_eq!(install_failure(&other, Some(&from_dmg)).message, MOVE_APP);
        // A dropped connection is not about where the app is.
        let dropped = Error::Network("connection reset".into());
        assert!(
            install_failure(&dropped, Some(&from_dmg))
                .message
                .contains("downloaded")
        );
    }

    #[test]
    fn other_failures_say_what_failed_and_keep_the_cause() {
        let in_applications =
            PathBuf::from("/Applications/Factorio Planner.app/Contents/MacOS/app");
        let network = install_failure(&Error::Network("status 502".into()), Some(&in_applications));
        assert!(
            network.message.contains("downloaded"),
            "{}",
            network.message
        );
        assert!(network.detail.as_deref().is_some_and(|d| d.contains("502")));
        let other = install_failure(
            &Error::Io(IoError::from(ErrorKind::PermissionDenied)),
            Some(&in_applications),
        );
        assert_eq!(other.message, "The update could not be installed.");
        assert!(other.detail.is_some());
        assert!(
            !network.message.contains("Minisign") && !other.message.contains("denied"),
            "the sentence stays plain"
        );
    }

    #[cfg(debug_assertions)]
    #[test]
    fn the_debug_endpoint_is_a_url_or_nothing() {
        assert_eq!(endpoint_override(None), Ok(None));
        assert_eq!(endpoint_override(Some("  ")), Ok(None));
        let url = endpoint_override(Some("http://127.0.0.1:8765/latest.json"))
            .expect("a URL")
            .expect("set");
        assert_eq!(url.as_str(), "http://127.0.0.1:8765/latest.json");
        let err = endpoint_override(Some("not a url")).expect_err("not a URL");
        assert!(err.contains(ENDPOINT_OVERRIDE), "{err}");
    }
}
