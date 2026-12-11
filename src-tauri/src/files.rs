//! Plain-file operations. Every path from the UI is relative to the open folder.
use serde::Serialize;
use std::fs;
use std::io::{ErrorKind, Write};
use std::path::{Component, Path, PathBuf};

pub type Res<T> = Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

pub fn resolve(root: &Path, rel: &str) -> Res<PathBuf> {
    let p = Path::new(rel);
    if rel.is_empty() || !p.components().all(|c| matches!(c, Component::Normal(_))) {
        return Err(format!("Invalid path: {rel}"));
    }
    // Rebuilt piece by piece: Windows wants its own separators.
    Ok(p.components().fold(root.to_path_buf(), |path, part| path.join(part)))
}

fn is_md(p: &Path) -> bool {
    p.extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("md") || e.eq_ignore_ascii_case("markdown"))
}

#[derive(Serialize)]
pub struct Entry {
    pub path: String,
    /// Milliseconds since 1970; 0 for folders or when unknown.
    pub created: u64,
    pub modified: u64,
}

fn millis(t: std::io::Result<std::time::SystemTime>) -> u64 {
    t.ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis() as u64)
}

/// Markdown files, and folders with a trailing "/".
pub fn list(root: &Path) -> Res<Vec<Entry>> {
    fn walk(root: &Path, dir: &Path, out: &mut Vec<Entry>) -> std::io::Result<()> {
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            if entry.file_name().to_string_lossy().starts_with('.') {
                continue;
            }
            let path = entry.path();
            if entry.file_type()?.is_dir() {
                out.push(Entry { path: format!("{}/", rel(root, &path)), created: 0, modified: 0 });
                // An unreadable subfolder must not hide the rest.
                let _ = walk(root, &path, out);
            } else if is_md(&path) && path.is_file() {
                if path.to_str().is_some() {
                    let meta = fs::metadata(&path)?;
                    out.push(Entry {
                        path: rel(root, &path),
                        created: millis(meta.created()),
                        modified: millis(meta.modified()),
                    });
                }
            }
        }
        Ok(())
    }
    let mut out = Vec::new();
    walk(root, root, &mut out).map_err(err)?;
    Ok(out)
}

/// `None` means the file does not exist.
pub fn read(path: &Path) -> Res<Option<String>> {
    match fs::read_to_string(path) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(err(e)),
    }
}

/// Write to a hidden sibling, then rename, so a crash never leaves a half-written file.
fn write_atomic(path: &Path, content: &str) -> Res<()> {
    let path = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let dir = path.parent().ok_or("No parent folder")?;
    fs::create_dir_all(dir).map_err(err)?;
    let name = path.file_name().ok_or("No file name")?.to_string_lossy();
    let tmp = dir.join(format!(".{name}.luca-tmp"));
    let result = (|| {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(content.as_bytes())?;
        f.sync_all()?;
        if let Ok(meta) = fs::metadata(&path) {
            fs::set_permissions(&tmp, meta.permissions())?;
            // The new file stands in for the old one, so it keeps its creation date.
            #[cfg(any(target_os = "macos", windows))]
            if let Ok(created) = meta.created() {
                #[cfg(target_os = "macos")]
                use std::os::macos::fs::FileTimesExt;
                #[cfg(windows)]
                use std::os::windows::fs::FileTimesExt;
                f.set_times(fs::FileTimes::new().set_created(created))?;
            }
        }
        drop(f);
        fs::rename(&tmp, &path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result.map_err(err)
}

fn create_unique(dir: &Path, stem: &str, content: &str) -> Res<PathBuf> {
    for n in 1..10_000 {
        let name = if n == 1 { format!("{stem}.md") } else { format!("{stem} {n}.md") };
        let path = dir.join(name);
        match fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut f) => {
                f.write_all(content.as_bytes()).map_err(err)?;
                return Ok(path);
            }
            Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(err(e)),
        }
    }
    Err("Could not find a free file name".into())
}

fn rel(root: &Path, path: &Path) -> String {
    let path = path.strip_prefix(root).unwrap_or(path).to_string_lossy();
    // The UI always uses "/".
    if cfg!(windows) { path.replace('\\', "/") } else { path.into_owned() }
}

pub fn create(root: &Path, dir: &str) -> Res<String> {
    let dir = if dir.is_empty() { root.to_path_buf() } else { resolve(root, dir)? };
    Ok(rel(root, &create_unique(&dir, "Untitled", "")?))
}

const IMAGES: [&str; 11] =
    ["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "heic", "tiff", "tif", "bmp"];

fn is_image(ext: &str) -> bool {
    IMAGES.iter().any(|i| i.eq_ignore_ascii_case(ext))
}

/// Saves beside the document and returns the file name.
pub fn save_image(root: &Path, dir: &str, stem: &str, ext: &str, bytes: &[u8]) -> Res<String> {
    let dir = if dir.is_empty() { root.to_path_buf() } else { resolve(root, dir)? };
    if !is_image(ext) {
        return Err(format!("Unsupported image type: {ext}"));
    }
    for n in 1..10_000 {
        let name = if n == 1 { format!("{stem}.{ext}") } else { format!("{stem}-{n}.{ext}") };
        // Also keeps `stem` from naming another folder.
        let path = resolve(&dir, &name)?;
        match fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut f) => {
                f.write_all(bytes).map_err(err)?;
                return Ok(name);
            }
            Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(err(e)),
        }
    }
    Err("Could not find a free file name".into())
}

pub fn read_image(path: &Path) -> Res<Vec<u8>> {
    if !path.extension().and_then(|e| e.to_str()).is_some_and(is_image) {
        return Err("Not an image".into());
    }
    fs::read(path).map_err(err)
}

pub fn create_folder(root: &Path, dir: &str) -> Res<String> {
    let dir = if dir.is_empty() { root.to_path_buf() } else { resolve(root, dir)? };
    for n in 1..10_000 {
        let path = dir.join(if n == 1 { "New Folder".into() } else { format!("New Folder {n}") });
        match fs::create_dir(&path) {
            Ok(()) => return Ok(rel(root, &path)),
            Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(err(e)),
        }
    }
    Err("Could not find a free folder name".into())
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Saved {
    /// Set when the file changed on disk: our text went here and the original was left alone.
    pub conflict: Option<String>,
}

/// `base` is the text the editor last saw on disk.
pub fn save(root: &Path, rel_path: &str, content: &str, base: &str) -> Res<Saved> {
    let path = resolve(root, rel_path)?;
    match read(&path)? {
        Some(disk) if disk != base && disk != content => {
            let stem = path.file_stem().unwrap_or_default().to_string_lossy();
            let dir = path.parent().unwrap_or(root);
            let copy = create_unique(dir, &format!("{stem} (conflict)"), content)?;
            Ok(Saved { conflict: Some(rel(root, &copy)) })
        }
        _ => {
            write_atomic(&path, content)?;
            Ok(Saved { conflict: None })
        }
    }
}

pub fn rename(root: &Path, from: &str, to: &str) -> Res<()> {
    let (a, b) = (resolve(root, from)?, resolve(root, to)?);
    // On a case-insensitive disk, a case-only rename finds itself.
    let case_only = !cfg!(target_os = "linux") && from.to_lowercase() == to.to_lowercase();
    if b.exists() && !case_only {
        return Err(format!("“{to}” already exists"));
    }
    fs::rename(a, b).map_err(err)
}

pub fn trash(path: &Path) -> Res<()> {
    #[cfg_attr(not(target_os = "macos"), allow(unused_mut))]
    let mut ctx = trash::TrashContext::default();
    #[cfg(target_os = "macos")]
    {
        use trash::macos::{DeleteMethod, TrashContextExtMacos};
        // The default method scripts Finder, which asks for a permission.
        ctx.set_delete_method(DeleteMethod::NsFileManager);
    }
    ctx.delete(path).map_err(err)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_paths_outside_the_folder() {
        let root = Path::new("/x");
        for bad in ["", "../a.md", "/etc/a.md", "a/../../b.md"] {
            assert!(resolve(root, bad).is_err(), "{bad}");
        }
        assert!(resolve(root, "a/b.md").is_ok());
    }

    #[test]
    fn lists_only_visible_markdown() {
        let d = tempfile::tempdir().unwrap();
        fs::create_dir_all(d.path().join("sub")).unwrap();
        fs::create_dir_all(d.path().join(".obsidian")).unwrap();
        for f in ["a.md", "sub/b.MD", "c.txt", ".obsidian/d.md", ".e.md"] {
            fs::write(d.path().join(f), "").unwrap();
        }
        let mut l: Vec<_> = list(d.path()).unwrap().into_iter().map(|e| e.path).collect();
        l.sort();
        assert_eq!(l, ["a.md", "sub/", "sub/b.MD"]);
    }

    #[test]
    fn saves_and_leaves_no_temp_files() {
        let d = tempfile::tempdir().unwrap();
        fs::write(d.path().join("a.md"), "one").unwrap();
        assert_eq!(save(d.path(), "a.md", "two", "one").unwrap().conflict, None);
        assert_eq!(fs::read_to_string(d.path().join("a.md")).unwrap(), "two");
        assert_eq!(fs::read_dir(d.path()).unwrap().count(), 1);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn saving_changes_the_modified_date_but_not_the_created_one() {
        let d = tempfile::tempdir().unwrap();
        fs::write(d.path().join("a.md"), "one").unwrap();
        let before = list(d.path()).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(50));
        save(d.path(), "a.md", "two", "one").unwrap();
        let after = list(d.path()).unwrap();
        assert_eq!(after[0].created, before[0].created);
        assert!(after[0].modified > before[0].modified);
    }

    #[test]
    fn a_conflicting_save_keeps_both_versions() {
        let d = tempfile::tempdir().unwrap();
        fs::write(d.path().join("a.md"), "theirs").unwrap();
        let s = save(d.path(), "a.md", "mine", "base").unwrap();
        assert_eq!(s.conflict.as_deref(), Some("a (conflict).md"));
        assert_eq!(fs::read_to_string(d.path().join("a.md")).unwrap(), "theirs");
        assert_eq!(fs::read_to_string(d.path().join("a (conflict).md")).unwrap(), "mine");
    }

    #[test]
    fn folders_are_listed_empty_and_files_move_into_them() {
        let d = tempfile::tempdir().unwrap();
        assert_eq!(create_folder(d.path(), "").unwrap(), "New Folder");
        assert_eq!(create_folder(d.path(), "").unwrap(), "New Folder 2");
        assert_eq!(list(d.path()).unwrap().len(), 2);
        create(d.path(), "").unwrap();
        rename(d.path(), "Untitled.md", "New Folder/Untitled.md").unwrap();
        assert!(d.path().join("New Folder/Untitled.md").exists());
        create(d.path(), "").unwrap();
        assert!(rename(d.path(), "Untitled.md", "New Folder/Untitled.md").is_err());
    }

    #[test]
    fn images_are_saved_beside_the_document_and_never_overwrite() {
        let d = tempfile::tempdir().unwrap();
        fs::create_dir(d.path().join("sub")).unwrap();
        assert_eq!(save_image(d.path(), "sub", "image-1", "png", b"one").unwrap(), "image-1.png");
        assert_eq!(save_image(d.path(), "sub", "image-1", "png", b"two").unwrap(), "image-1-2.png");
        assert_eq!(read_image(&d.path().join("sub/image-1.png")).unwrap(), b"one");
        assert!(save_image(d.path(), "", "x", "sh", b"").is_err());
        assert!(save_image(d.path(), "sub", "../x", "png", b"").is_err());
        assert!(read_image(&d.path().join("a.md")).is_err());
    }

    #[test]
    fn create_and_rename_never_overwrite() {
        let d = tempfile::tempdir().unwrap();
        assert_eq!(create(d.path(), "").unwrap(), "Untitled.md");
        assert_eq!(create(d.path(), "").unwrap(), "Untitled 2.md");
        assert!(rename(d.path(), "Untitled.md", "Untitled 2.md").is_err());
        rename(d.path(), "Untitled.md", "untitled.md").unwrap();
    }
}
