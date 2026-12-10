mod update;

use std::sync::Mutex;
use std::thread::{self, JoinHandle};

use bridge_lib::cli::Config;
use bridge_lib::server::{BindError, Server, ShutdownHandle};
use tauri::{Manager, RunEvent, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;

/// The in-game viewer's bridge running inside this process, so the planner needs no separate download.
pub(crate) struct BridgeHost {
    shutdown: ShutdownHandle,
    /// The port the bridge bound, which tests rebind to prove `stop` freed it.
    #[cfg(test)]
    port: u16,
    thread: Mutex<Option<JoinHandle<()>>>,
}

impl BridgeHost {
    /// Stops the bridge and waits until its ports are free.
    #[cfg(test)]
    fn port(&self) -> u16 {
        self.port
    }

    fn stop(&self) {
        self.shutdown.shutdown();
        let thread = self.thread.lock().ok().and_then(|mut slot| slot.take());
        if let Some(thread) = thread {
            let _ = thread.join();
        }
    }
}

/// What starting the bridge came to. A failure is never fatal: the planner still opens and says why the viewer is unavailable.
pub(crate) enum Bridge {
    Running(BridgeHost),
    Failed(String),
}

/// Binds the bridge's ports and serves on a thread named `bridge`.
fn start_bridge(config: &Config) -> Bridge {
    let server = match Server::bind(config) {
        Ok(server) => server,
        Err(err) => return Bridge::Failed(failure_text(&err)),
    };
    let shutdown = server.shutdown_handle();
    #[cfg(test)]
    let port = server.port();
    let spawned = thread::Builder::new().name("bridge".into()).spawn(move || {
        if let Err(err) = server.run() {
            eprintln!("the in-game viewer's bridge stopped: {err}");
        }
    });
    match spawned {
        Ok(thread) => Bridge::Running(BridgeHost {
            shutdown,
            #[cfg(test)]
            port,
            thread: Mutex::new(Some(thread)),
        }),
        Err(err) => Bridge::Failed(format!(
            "The bridge's thread could not start: {err}. Restart the app."
        )),
    }
}

/// The text the planner shows when the bridge could not start, with advice that fits the cause. The library's own advice names
/// a command-line flag that the app does not have.
fn failure_text(err: &BindError) -> String {
    if err.port_in_use() {
        format!(
            "Port {} is already in use, probably by a standalone bridge or another program. Close whatever uses it, then restart the app.",
            err.port()
        )
    } else {
        format!(
            "The bridge {} Restart the app once that is fixed.",
            err.reason()
        )
    }
}

/// The script run in the page before any of its own: a plain global the planner reads to know it is in the app. It is a JSON
/// literal, so no text of the error can end the script.
fn init_script(bridge: &Bridge) -> String {
    let value = match bridge {
        Bridge::Running(_) => serde_json::json!({ "bridge": "running" }),
        Bridge::Failed(error) => serde_json::json!({ "bridge": { "error": error } }),
    };
    format!("window.__FACTORIO_PLANNER_DESKTOP__ = {value};")
}

fn handle_exit(app: &tauri::AppHandle, event: RunEvent) {
    if let RunEvent::Exit = event
        && let Some(host) = app.try_state::<BridgeHost>()
    {
        host.stop();
    }
}

/// Writes the export; the error names the file and the cause, ready to show the player.
fn write_plan(path: &std::path::Path, contents: &str) -> Result<(), String> {
    std::fs::write(path, contents).map_err(|e| format!("Could not write {}: {e}", path.display()))
}

/// The path with `.json` appended when it has no extension at all (GTK and portal dialogs do not add the filter's);
/// an extension of any kind is left alone.
fn with_json_extension(mut path: std::path::PathBuf) -> std::path::PathBuf {
    if path.extension().is_none() {
        path.set_extension("json");
    }
    path
}

/// Asks where to save the export (native "Save as", suggesting `file_name` in the downloads folder, .json filter), then writes it.
/// `Ok(None)` when the player cancels. Async because the blocking dialog must not run on the main thread (a sync command would
/// deadlock).
#[tauri::command]
async fn save_plan_file(
    window: WebviewWindow,
    file_name: String,
    contents: String,
) -> Result<Option<String>, String> {
    let mut dialog = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Export plan")
        .set_file_name(file_name)
        .add_filter("Factorio plan (JSON)", &["json"]);
    if let Ok(dir) = window.path().download_dir() {
        dialog = dialog.set_directory(dir);
    }
    let Some(chosen) = dialog.blocking_save_file() else {
        return Ok(None);
    };
    let path = with_json_extension(chosen.into_path().map_err(|e| e.to_string())?);
    write_plan(&path, &contents)?;
    Ok(Some(path.display().to_string()))
}

/// Starts the desktop app: the window declared in tauri.conf.json, showing the planner built into `dist-desktop/`, and the
/// in-game viewer's bridge on its default ports for as long as the app is open.
///
/// The window is created here rather than from the configuration so that it can carry the bridge's state before the page
/// loads. The planner's Export plan calls `save_plan_file`, which shows the native "Save as" dialog, and its update menu calls
/// `check_for_update` and `install_update` (see the `update` module).
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(update::Updates::default())
        .invoke_handler(tauri::generate_handler![
            save_plan_file,
            update::check_for_update,
            update::install_update
        ])
        .setup(|app| {
            let bridge = start_bridge(&Config::default());
            if let Bridge::Failed(error) = &bridge {
                eprintln!("the in-game viewer's bridge did not start: {error}");
            }
            let announcement = init_script(&bridge);
            if let Bridge::Running(host) = bridge {
                // Managed first, so that a failed window still reaches the exit handler and stops the bridge.
                app.manage(host);
            }
            let window = app
                .config()
                .app
                .windows
                .first()
                .cloned()
                .ok_or("tauri.conf.json declares no window")?;
            WebviewWindowBuilder::from_config(app.handle(), &window)?
                .initialization_script(announcement)
                .build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building the Factorio Planner")
        .run(handle_exit);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config(bridge_port: u16) -> Config {
        Config {
            bridge_port,
            ..Config::default()
        }
    }

    #[test]
    fn json_is_appended_only_to_a_path_without_an_extension() {
        use std::path::PathBuf;
        assert_eq!(
            with_json_extension(PathBuf::from("/a/plan")),
            PathBuf::from("/a/plan.json")
        );
        assert_eq!(
            with_json_extension(PathBuf::from("/a/plan.json")),
            PathBuf::from("/a/plan.json")
        );
        assert_eq!(
            with_json_extension(PathBuf::from("/a/plan.txt")),
            PathBuf::from("/a/plan.txt")
        );
    }

    #[test]
    fn a_free_port_starts_the_bridge_and_stopping_frees_it() {
        let Bridge::Running(host) = start_bridge(&config(0)) else {
            panic!("expected Running")
        };
        let port = host.port();
        assert_ne!(port, 0);
        host.stop();
        // Stopping twice is harmless.
        host.stop();
        Server::bind(&config(port)).expect("the port is free again after stop()");
    }

    #[test]
    fn advice_fits_the_cause_and_never_names_a_flag() {
        let held = Server::bind(&config(0)).expect("bind");
        let busy = Server::bind(&config(held.port())).err().expect("in use");
        let text = failure_text(&busy);
        assert!(text.contains("Close whatever uses it"), "{text}");
        let other = failure_text(&BindError::new(
            "TCP",
            80,
            std::io::ErrorKind::PermissionDenied.into(),
        ));
        assert!(other.contains("80"), "{other}");
        assert!(
            !other.contains("Close whatever") && !other.contains("--bridge-port"),
            "{other}"
        );
    }

    #[test]
    fn a_taken_port_fails_with_the_apps_own_text() {
        let held = Server::bind(&config(0)).expect("bind");
        let port = held.port();
        let Bridge::Failed(text) = start_bridge(&config(port)) else {
            panic!("expected Failed")
        };
        assert!(text.contains(&port.to_string()), "{text}");
        assert!(text.contains("in use"), "{text}");
        assert!(!text.contains("--bridge-port"), "{text}");
    }

    #[test]
    fn the_script_is_a_json_literal_whatever_the_error_says() {
        let error = "quote \" newline \n </script>";
        let script = init_script(&Bridge::Failed(error.to_owned()));
        let prefix = "window.__FACTORIO_PLANNER_DESKTOP__ = ";
        let literal = script
            .strip_prefix(prefix)
            .and_then(|rest| rest.strip_suffix(';'))
            .expect("prefix and semicolon");
        let value: serde_json::Value = serde_json::from_str(literal).expect("JSON");
        assert_eq!(value["bridge"]["error"], error);
    }

    #[test]
    fn a_running_bridge_is_announced() {
        let bridge = start_bridge(&config(0));
        let script = init_script(&bridge);
        assert!(script.contains(r#""bridge":"running""#), "{script}");
        if let Bridge::Running(host) = bridge {
            host.stop();
        }
    }

    #[test]
    fn write_plan_writes_the_exact_contents() {
        let path = std::env::temp_dir().join(format!("fp-write-plan-{}.json", std::process::id()));
        write_plan(&path, "{\"a\": 1}\n").expect("write");
        let read = std::fs::read_to_string(&path).expect("read back");
        let _ = std::fs::remove_file(&path);
        assert_eq!(read, "{\"a\": 1}\n");
    }

    #[test]
    fn write_plan_into_a_missing_directory_names_the_path() {
        let path = std::env::temp_dir()
            .join(format!("fp-missing-dir-{}", std::process::id()))
            .join("plan.json");
        let err = write_plan(&path, "x").expect_err("directory is missing");
        assert!(err.contains(&path.display().to_string()), "{err}");
    }

    /// Tauri's own drag-and-drop handler takes the webview's drag events to report file drops, and the page's HTML5 drag and
    /// drop (reordering tabs, products, rows and served-order lines) then never sees a drop.
    #[test]
    fn the_window_leaves_drag_and_drop_to_the_page() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json"))
            .expect("tauri.conf.json parses");
        assert_eq!(
            conf["app"]["windows"][0]["dragDropEnabled"],
            serde_json::Value::Bool(false)
        );
    }
}
