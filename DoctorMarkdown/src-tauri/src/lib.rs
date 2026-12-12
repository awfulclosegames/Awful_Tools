use std::sync::atomic::{AtomicUsize, Ordering};

use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

/// Counter used to generate unique labels for document windows.
struct DocCounter(AtomicUsize);

/// Read a UTF-8 text file from disk.
#[tauri::command]
fn read_file(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| format!("Could not read {}: {e}", display_path(&path)))
}

/// Write UTF-8 text content to a file on disk.
#[tauri::command]
fn write_file(path: String, content: String) -> Result<(), String> {
    std::fs::write(&path, content).map_err(|e| format!("Could not save {}: {e}", display_path(&path)))
}

/// Open an existing file in a brand-new document window.
///
/// Must be `async`: sync commands run on the main thread, and creating a window
/// from there executes inline inside the event loop (tauri-runtime-wry), where
/// wry's nested WebView2 init message pump deadlocks the whole app — leaving a
/// blank, unresponsive window. Async commands run on a worker thread and post
/// the creation to the event loop through the supported path.
#[tauri::command]
async fn open_document(app: tauri::AppHandle, path: String) -> Result<String, String> {
    let init = serde_json::json!({ "path": path });
    spawn_doc_window(&app, &init).map_err(|e| e.to_string())
}

/// Open an in-memory document (dropped file without a resolvable path, or a blank doc)
/// in a brand-new window. Saving will prompt for a location.
/// (Must be `async` for the same reason as `open_document`.)
#[tauri::command]
async fn open_unsaved_document(
    app: tauri::AppHandle,
    name: String,
    content: String,
) -> Result<String, String> {
    let init = serde_json::json!({ "name": name, "content": content });
    spawn_doc_window(&app, &init).map_err(|e| e.to_string())
}

/// Create a new document window. The initial document state is injected into the
/// webview via an initialization script (`window.__DOC__`), so no IPC round-trip
/// is needed before first paint.
fn spawn_doc_window(app: &tauri::AppHandle, init: &serde_json::Value) -> tauri::Result<String> {
    let counter = app.state::<DocCounter>();
    let n = counter.0.fetch_add(1, Ordering::SeqCst) + 1;
    let label = format!("doc-{n}");

    let script = format!("window.__DOC__ = {};", init.to_string());
    let title = init
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("Document")
        .to_string();

    let window = WebviewWindowBuilder::new(app, &label, WebviewUrl::App("index.html".into()))
        .title(&title)
        .inner_size(1240.0, 800.0)
        .min_inner_size(680.0, 480.0)
        .center()
        .initialization_script(&script)
        .build()?;

    // A freshly built window is shown but not necessarily activated: when the
    // app is in the background (bare relaunch, opening a file while another
    // app has focus), Windows' foreground lock rejects the activation and the
    // new window lands behind whatever had focus. set_focus() falls back to a
    // synthetic Alt press that steals foreground permission, so the document
    // reliably comes to the front. It is a no-op when the window is already
    // foreground — the common case when the app itself has focus.
    window.set_focus()?;

    // Close the welcome window once a document has been opened.
    if let Some(home) = app.get_webview_window("main") {
        home.close()?;
    }

    Ok(label)
}

fn display_path(path: &str) -> String {
    path.to_string()
}

/// Open any real files passed on the command line in new document windows.
/// Windows hands us the file path this way when the user double-clicks a .md
/// file associated with DoctorMarkdown (args[0] is the binary itself).
/// Returns the number of file arguments found, regardless of whether each
/// window actually spawned.
fn open_files_from_args(app: &tauri::AppHandle, args: &[String]) -> usize {
    let mut found = 0;
    for arg in args.iter().skip(1) {
        if std::path::Path::new(arg).is_file() {
            found += 1;
            let init = serde_json::json!({ "path": arg });
            if let Err(e) = spawn_doc_window(app, &init) {
                eprintln!("could not open {arg}: {e}");
            }
        }
    }
    found
}

const SAMPLE_MD: &str = r#"# DoctorMarkdown

A **fast**, *high-tech* markdown editor built with [Tauri](https://tauri.app) + Rust.

## Features

- Split view: raw source on the left, live preview on the right
- Both panes are editable — edits in the preview flow back to the source
- Drag & drop `.md` files anywhere to open them in a new window
- Light and dark themes

```rust
fn main() {
    println!("Hello, markdown!");
}
```

> Tip: press **Ctrl+S** to save. Unsaved changes are warned about before closing.

| Tool | Shortcut |
| ---- | -------- |
| Bold | Ctrl+B |
| Italic | Ctrl+I |

- [x] Build with Tauri + Rust
- [ ] Take over the world
"#;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(DocCounter(AtomicUsize::new(0)))
        .plugin(tauri_plugin_dialog::init())
        // If the app is already running and the user launches it again —
        // another .md file, or just double-clicking the exe — Windows starts
        // a second instance that immediately exits; this plugin forwards its
        // arguments to the running instance instead.
        .plugin(tauri_plugin_single_instance::init(|app, args, _extra| {
            let app = app.clone();
            // Window creation must not run inline on the main thread (see the
            // note on `open_document`), so hop to the async runtime first.
            tauri::async_runtime::spawn(async move {
                let files = open_files_from_args(&app, &args);
                if files == 0 {
                    // Bare relaunch (no file requested): open a blank
                    // document, exactly like the toolbar's "New document"
                    // button (which invokes open_unsaved_document).
                    let init = serde_json::json!({ "name": "Untitled.md", "content": "" });
                    if let Err(e) = spawn_doc_window(&app, &init) {
                        eprintln!("could not open a new document: {e}");
                    }
                }
            });
        }))
        .invoke_handler(tauri::generate_handler![
            read_file,
            write_file,
            open_document,
            open_unsaved_document
        ])
        .setup(|app| {
            // Launched by the OS via file association (double-clicked .md file)?
            let args: Vec<String> = std::env::args().collect();
            open_files_from_args(app.handle(), &args);

            // Verification hook: DM_SELFTEST=1 opens a sample document window on startup.
            if std::env::var("DM_SELFTEST").is_ok() {
                let init = serde_json::json!({ "name": "Sample.md", "content": SAMPLE_MD });
                spawn_doc_window(app.handle(), &init)?;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running DoctorMarkdown");
}
