<img src="src-tauri/icons/128x128@2x.png" width="96" alt="Luca logo">

# Luca

A minimal Markdown writing app for Mac. Plain files, focus mode, no database.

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

You need [Node.js](https://nodejs.org), [Rust](https://rustup.rs) and Apple's Command Line Tools (`xcode-select --install`).

```sh
npm install
npm run tauri build
open src-tauri/target/release/bundle/macos/Luca.app
```

To work on Luca itself, run `npm run tauri dev`.

Built with [Tauri](https://tauri.app) and [CodeMirror](https://codemirror.net).
