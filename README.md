<img src="src-tauri/icons/128x128@2x.png" width="96" alt="Luca logo">

# Luca

A minimal Markdown writing app for Mac, Windows and Linux. Plain files, focus mode, no database.

## Download

Get it from [Releases](https://github.com/brunoabpinto/luca/releases). Luca isn't signed, so your system may warn you the first time:

- **Mac:** System Settings → Privacy & Security → Open Anyway.
- **Windows:** More info → Run anyway.

## Features

- **Plain files.** Open any folder and write. Your documents stay ordinary `.md` files on disk.
- **Focus mode.** Everything fades except the paragraph you're writing.
- **Autosave.** If a file also changes outside Luca, both versions are kept.
- **Preview.** Switch between writing and the formatted page.
- **Images.** Paste one and it's saved beside your document.
- **Folders.** Nest them, and drag to rearrange.
- **Word and character count.**
- **Light and dark.**

## Shortcuts

On Windows and Linux, use Ctrl for ⌘.

| Keys | Action |
| --- | --- |
| ⌘N | New document |
| ⇧⌘N | New folder |
| ⌘O | Open folder |
| ⌘D | Focus mode |
| ⌘E | Preview |
| ⌘B / ⌘I | Bold / italic |
| ⌘F | Find |
| ⇧⌘R | Rename |
| ⌘\ | Show or hide the sidebar |
| ⇧⌘L | Switch light and dark |

## Build

You need [Node.js](https://nodejs.org), [Rust](https://rustup.rs) and [Tauri's system dependencies](https://tauri.app/start/prerequisites/).

```sh
npm install
npm run tauri build
```

The app ends up in `src-tauri/target/release/bundle`. To work on Luca itself, run `npm run tauri dev`.

Built with [Tauri](https://tauri.app) and [CodeMirror](https://codemirror.net).
