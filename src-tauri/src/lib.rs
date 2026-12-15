mod files;

use base64::Engine;
use files::{Res, Saved};
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::menu::{MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::{AppHandle, Emitter, State};

#[derive(Default)]
struct Open {
    root: Option<PathBuf>,
    _watcher: Option<RecommendedWatcher>,
}

type Folder<'a> = State<'a, Mutex<Open>>;

fn root(f: &Folder) -> Res<PathBuf> {
    f.lock().unwrap().root.clone().ok_or_else(|| "No folder open".into())
}

#[tauri::command(async)]
fn open_folder(app: AppHandle, folder: Folder, path: String) -> Res<()> {
    // Canonical, so that watcher events and listings agree on the path.
    let root = std::fs::canonicalize(&path).map_err(|e| format!("{path}: {e}"))?;
    let mut watcher = notify::recommended_watcher(move |ev: notify::Result<notify::Event>| {
        if !matches!(ev, Ok(ref e) if matches!(e.kind, EventKind::Access(_))) {
            let _ = app.emit("fs-change", ());
        }
    })
    .map_err(|e| e.to_string())?;
    watcher.watch(&root, RecursiveMode::Recursive).map_err(|e| e.to_string())?;
    *folder.lock().unwrap() = Open { root: Some(root), _watcher: Some(watcher) };
    Ok(())
}

#[tauri::command(async)]
fn list_files(folder: Folder) -> Res<Vec<files::Entry>> {
    files::list(&root(&folder)?)
}

#[tauri::command(async)]
fn read_file(folder: Folder, path: String) -> Res<Option<String>> {
    files::read(&files::resolve(&root(&folder)?, &path)?)
}

#[tauri::command(async)]
fn save_file(folder: Folder, path: String, content: String, base: String) -> Res<Saved> {
    files::save(&root(&folder)?, &path, &content, &base)
}

#[tauri::command(async)]
fn create_file(folder: Folder, dir: String) -> Res<String> {
    files::create(&root(&folder)?, &dir)
}

/// `data` is base64.
#[tauri::command(async)]
fn save_image(folder: Folder, dir: String, stem: String, ext: String, data: String) -> Res<String> {
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|e| e.to_string())?;
    files::save_image(&root(&folder)?, &dir, &stem, &ext, &bytes)
}

#[tauri::command(async)]
fn read_image(folder: Folder, path: String) -> Res<tauri::ipc::Response> {
    let bytes = files::read_image(&files::resolve(&root(&folder)?, &path)?)?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command(async)]
fn create_folder(folder: Folder, dir: String) -> Res<String> {
    files::create_folder(&root(&folder)?, &dir)
}

#[tauri::command(async)]
fn rename_file(folder: Folder, from: String, to: String) -> Res<()> {
    files::rename(&root(&folder)?, &from, &to)
}

#[tauri::command(async)]
fn trash_file(folder: Folder, path: String) -> Res<()> {
    files::trash(&files::resolve(&root(&folder)?, &path)?)
}

#[tauri::command]
fn quit(app: AppHandle) {
    app.exit(0);
}

fn build_menu(app: &tauri::App) -> tauri::Result<()> {
    let item = |id: &str, label: &str, key: &str| {
        let b = MenuItemBuilder::with_id(id, label);
        if key.is_empty() { b.build(app) } else { b.accelerator(key).build(app) }
    };
    let luca = SubmenuBuilder::new(app, "Luca")
        .about(None)
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        // Not the native Quit, so that the UI can save first.
        .item(&item("quit", "Quit Luca", "CmdOrCtrl+Q")?)
        .build()?;
    let file = SubmenuBuilder::new(app, "File")
        .item(&item("new", "New", "CmdOrCtrl+N")?)
        .item(&item("new-folder", "New Folder", "CmdOrCtrl+Shift+N")?)
        .item(&item("open", "Open Folder…", "CmdOrCtrl+O")?)
        .separator()
        .item(&item("rename", "Rename…", "CmdOrCtrl+Shift+R")?)
        .item(&item("trash", "Move to Trash", "")?)
        .separator()
        .close_window()
        .build()?;
    let edit = SubmenuBuilder::new(app, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;
    let view = SubmenuBuilder::new(app, "View")
        .item(&item("focus", "Focus Mode", "CmdOrCtrl+D")?)
        .separator()
        .item(&item("preview", "Preview", "CmdOrCtrl+E")?)
        .item(&item("sidebar", "Show / Hide Sidebar", "CmdOrCtrl+\\")?)
        .item(&item("theme", "Switch Light / Dark", "CmdOrCtrl+Shift+L")?)
        .separator()
        .fullscreen()
        .build()?;
    let window = SubmenuBuilder::new(app, "Window").minimize().build()?;
    app.set_menu(MenuBuilder::new(app).items(&[&luca, &file, &edit, &view, &window]).build()?)?;
    app.on_menu_event(|app, ev| {
        let _ = app.emit("menu", ev.id().0.as_str());
    });
    Ok(())
}

/// WebKit leaves spellcheck off on the Mac. A registered default keeps the writer's own choice.
#[cfg(target_os = "macos")]
fn enable_spellcheck() {
    use objc2_foundation::{NSDictionary, NSNumber, NSUserDefaults, ns_string};
    let on = NSNumber::new_bool(true);
    let key = ns_string!("WebContinuousSpellCheckingEnabled");
    unsafe {
        NSUserDefaults::standardUserDefaults().registerDefaults(&NSDictionary::from_slices(&[key], &[on.as_ref()]));
    }
}

/// WebKitGTK leaves spellcheck off too, and needs its languages named.
#[cfg(target_os = "linux")]
fn enable_spellcheck(app: &tauri::App) -> tauri::Result<()> {
    use tauri::Manager;
    use webkit2gtk::{WebContextExt, WebViewExt};
    for window in app.webview_windows().values() {
        window.with_webview(|webview| {
            if let Some(context) = webview.inner().context() {
                context.set_spell_checking_languages(&["en_US", "pt_PT"]);
                context.set_spell_checking_enabled(true);
            }
        })?;
    }
    Ok(())
}

pub fn run() {
    #[cfg(target_os = "macos")]
    enable_spellcheck();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Mutex::new(Open::default()))
        .setup(|app| {
            #[cfg(target_os = "linux")]
            enable_spellcheck(app)?;
            Ok(build_menu(app)?)
        })
        .invoke_handler(tauri::generate_handler![
            open_folder, list_files, read_file, save_file, create_file, save_image, read_image, create_folder, rename_file, trash_file, quit
        ])
        .run(tauri::generate_context!())
        .expect("error while running Luca");
}
