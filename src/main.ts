import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Menu } from "@tauri-apps/api/menu";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as pickPath } from "@tauri-apps/plugin-dialog";
import { Editor } from "./editor";
import { editIcon, focusIcon, previewIcon, svg, themeIcon } from "./icons";
import { Preview } from "./preview";
import { Sidebar, baseName, dirName, type Entry, type Sort } from "./sidebar";

const $ = (id: string) => document.getElementById(id)!;

const isMac = navigator.userAgent.includes("Mac");
const modKey = isMac ? "⌘" : "Ctrl+";
// Elsewhere the window has a title bar of its own.
if (!isMac) $("titlebar").remove();

let folder: string | null = null;
let files: Entry[] = [];
let sort: Sort = localStorage.sort === "created" || localStorage.sort === "modified" ? localStorage.sort : "name";
/** `disk` is the file's text when last read or written. */
let current: { path: string; disk: string } | null = null;
let dirty = false;
let focusOn = false;
let previewOn = false;

// ---- One file operation at a time, so saves, renames and reloads never interleave.

let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const result = queue.then(job);
  queue = result.catch(() => {});
  return result;
}
function run(job: () => Promise<void>) {
  enqueue(job).catch(toast);
}

let toastTimer = 0;
function toast(message: unknown) {
  const el = $("toast");
  el.textContent = String(message);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (el.hidden = true), 6000);
}

// ---- Editor and sidebar

let saveTimer = 0;
const editor = new Editor($("editor"), () => {
  dirty = true;
  drawCount();
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => run(save), 400);
}, (image) => {
  const target = current;
  if (target) run(() => pasteImage(image, target));
});

const preview = new Preview($("preview"));

const sidebar = new Sidebar($("sidebar"), {
  open: (path) => run(() => open(path)),
  create: () => run(() => create()),
  createFolder: () => run(() => createFolder("")),
  sort: () => chooseSort().catch(toast),
  rename: (from, to) => run(() => rename(from, to)),
  done: () => editor.grab(),
});

function drawCount() {
  $("count").hidden = !current;
  if (!current) return;
  const text = editor.text;
  // Letters and digits only, so Markdown marks are not words.
  const words = text.match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:['’-][\p{L}\p{N}\p{M}]+)*/gu)?.length ?? 0;
  const chars = [...text].length;
  const n = (count: number, unit: string) => `${count.toLocaleString()} ${unit}${count === 1 ? "" : "s"}`;
  $("count").textContent = `${n(words, "word")} · ${n(chars, "character")}`;
}

function drawPreview() {
  const showing = previewOn && !!current;
  $("editor").hidden = !current || showing;
  $("preview").hidden = !showing;
  $("mode").hidden = $("focus").hidden = !current;
  drawCount();
  $("mode").innerHTML = svg(showing ? editIcon : previewIcon);
  $("mode").title = $("mode").ariaLabel = showing ? `Edit (${modKey}E)` : `Preview (${modKey}E)`;
  if (showing) preview.render(editor.text, current!.path);
}

function draw() {
  sidebar.update(files, current?.path ?? null, sort);
  drawPreview();
  const empty = $("empty");
  empty.hidden = !!current;
  const button = document.createElement("button");
  button.textContent = folder ? "New document" : "Open a folder";
  button.onclick = () => (folder ? run(() => create()) : chooseFolder());
  empty.replaceChildren(button);
  document.body.classList.toggle("no-folder", !folder);
}

// ---- File operations: call these only inside run() or enqueue()

async function save() {
  if (!current || !dirty) return;
  const file = current;
  const text = editor.text;
  const content = file.disk.includes("\r\n") ? text.replace(/\n/g, "\r\n") : text;
  dirty = false;
  try {
    const { conflict } = await invoke<{ conflict: string | null }>("save_file", {
      path: file.path,
      content,
      base: file.disk,
    });
    if (conflict) {
      toast(`This file was changed elsewhere. Your version is in “${baseName(conflict)}”.`);
      const theirs = await invoke<string | null>("read_file", { path: file.path });
      if (dirty) {
        // Typed meanwhile: carry on in our copy rather than lose it.
        current = { path: conflict, disk: content };
      } else {
        file.disk = theirs ?? "";
        editor.patch(file.disk.replace(/\r\n/g, "\n"));
      }
      await refresh();
    } else {
      file.disk = content;
    }
  } catch (e) {
    dirty = true;
    throw e;
  }
}

async function saveAll() {
  while (current && dirty) await save();
}

async function refresh() {
  files = await invoke<Entry[]>("list_files");
  draw();
}

async function open(path: string) {
  const text = await invoke<string | null>("read_file", { path });
  if (text === null) return refresh();
  await saveAll();
  current = { path, disk: text };
  localStorage.file = path;
  dirty = false;
  editor.load(text);
  draw();
  editor.grab();
}

async function close() {
  current = null;
  dirty = false;
  draw();
}

async function create(dir = current ? dirName(current.path) : "") {
  if (!folder) return;
  const path = await invoke<string>("create_file", { dir });
  previewOn = false;
  await refresh();
  await open(path);
}

async function pasteImage(image: File, target: typeof current) {
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(image);
  });
  // The writer may have opened another document meanwhile.
  if (!target || current !== target) return;
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const day = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const name = await invoke<string>("save_image", {
    dir: dirName(target.path),
    stem: `image-${day}-${time}`,
    ext: image.type.slice("image/".length).replace("svg+xml", "svg").replace("jpeg", "jpg"),
    data: url.slice(url.indexOf(",") + 1),
  });
  editor.insert(`![](${name})`);
}

async function createFolder(dir: string) {
  if (!folder) return;
  const path = await invoke<string>("create_folder", { dir });
  await refresh();
  startRename(path);
}

async function rename(from: string, to: string) {
  await saveAll();
  await invoke("rename_file", { from, to });
  // The open file, or a folder that holds it.
  if (current && (current.path === from || current.path.startsWith(from + "/"))) {
    current.path = to + current.path.slice(from.length);
    localStorage.file = current.path;
  }
  await refresh();
}

async function trash(path: string) {
  await saveAll();
  await invoke("trash_file", { path });
  if (current?.path === path || current?.path.startsWith(path + "/")) await close();
  await refresh();
}

/** Something changed in the folder, perhaps us. */
async function sync() {
  if (!folder) return;
  if (current && !dirty) {
    const file = current;
    const text = await invoke<string | null>("read_file", { path: file.path });
    // If the writer typed meanwhile, save() sorts out any conflict.
    if (!dirty) {
      if (text === null) await close();
      else if (text !== file.disk) {
        file.disk = text;
        editor.patch(text.replace(/\r\n/g, "\n"));
      }
    }
  }
  await refresh();
}

async function openFolder(path: string) {
  await saveAll();
  await invoke("open_folder", { path });
  folder = path;
  localStorage.folder = path;
  await close();
  await refresh();
}

async function chooseFolder() {
  const path = await pickPath({ directory: true }).catch(toast);
  if (typeof path === "string") run(() => openFolder(path));
}

// ---- View

function applyFocus() {
  drawPreview();
  document.body.classList.toggle("focus-mode", focusOn);
  $("focus").ariaPressed = String(focusOn);
  editor.setFocus(focusOn);
}

function togglePreview() {
  if (!current) return;
  if (focusOn) toggleFocus();
  previewOn = !previewOn;
  drawPreview();
  if (previewOn) $("preview").scrollTop = 0;
  else editor.grab();
}

function toggleFocus() {
  focusOn = !focusOn;
  previewOn = false;
  applyFocus();
}

function toggleSidebar() {
  const hidden = document.body.classList.toggle("no-sidebar");
  localStorage.noSidebar = hidden ? "1" : "";
}

const systemDark = matchMedia("(prefers-color-scheme: dark)");

/** Follows macOS until the writer picks one. */
function applyTheme() {
  const theme = localStorage.theme || (systemDark.matches ? "dark" : "light");
  document.documentElement.dataset.theme = theme;
  const button = $("theme");
  button.innerHTML = svg(themeIcon);
  button.title = button.ariaLabel = theme === "dark" ? "Light mode" : "Dark mode";
}

function toggleTheme() {
  localStorage.theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  applyTheme();
}

systemDark.addEventListener("change", applyTheme);
$("focus").title = `Focus (${modKey}D)`;
$("focus").innerHTML = svg(focusIcon);
$("focus").onclick = toggleFocus;
$("mode").onclick = togglePreview;
$("theme").onclick = () => {
  toggleTheme();
  editor.grab();
};

async function chooseSort() {
  const item = (text: string, by: Sort) => ({
    text,
    checked: sort === by,
    action: () => {
      localStorage.sort = sort = by;
      draw();
    },
  });
  const menu = await Menu.new({
    items: [item("File name", "name"), item("Date created", "created"), item("Date modified", "modified")],
  });
  await menu.popup();
}

function startRename(path = current?.path) {
  if (!path) return;
  if (focusOn) toggleFocus();
  if (document.body.classList.contains("no-sidebar")) toggleSidebar();
  sidebar.startRename(path);
}

$("sidebar").ondblclick = (e) => {
  if ((e.target as HTMLElement).dataset.path) run(async () => startRename());
};

$("sidebar").oncontextmenu = async (e) => {
  e.preventDefault();
  const target = e.target as HTMLElement;
  const file = target.dataset.path;
  const dir = target.closest("summary")?.parentElement?.dataset.dir;
  const path = file ?? dir;
  if (!path) return;
  const remove = { text: "Delete", action: () => run(() => trash(path)) };
  const items = file
    ? [remove]
    : [
        { text: "New Document", action: () => run(() => create(path)) },
        { text: "New Folder", action: () => run(() => createFolder(path)) },
        { text: "Rename", action: () => startRename(path) },
        remove,
      ];
  try {
    const menu = await Menu.new({ items });
    await menu.popup();
  } catch (error) {
    toast(error);
  }
};

// ---- App events

let failedOnce = false;
/** Returns false the first time saving fails, so the text is not lost unseen. */
async function readyToLeave(): Promise<boolean> {
  try {
    await enqueue(saveAll);
    return true;
  } catch (e) {
    if (failedOnce) return true;
    failedOnce = true;
    toast(`Not saved: ${e}. Close again to leave anyway.`);
    return false;
  }
}

listen<string>("menu", async ({ payload }) => {
  switch (payload) {
    case "new": return run(() => create());
    case "new-folder": return run(() => createFolder(""));
    case "open": return chooseFolder();
    case "rename": return startRename();
    case "trash": return run(async () => { if (current) await trash(current.path); });
    case "focus": return toggleFocus();
    case "sidebar": return toggleSidebar();
    case "preview": return togglePreview();
    case "theme": return toggleTheme();
    case "quit": if (await readyToLeave()) await invoke("quit");
  }
});

getCurrentWindow().onCloseRequested(async (e) => {
  if (!(await readyToLeave())) e.preventDefault();
});

let syncTimer = 0;
listen("fs-change", () => {
  clearTimeout(syncTimer);
  syncTimer = window.setTimeout(() => run(sync), 200);
});

window.addEventListener("blur", () => run(save));

document.body.classList.toggle("no-sidebar", !!localStorage.noSidebar);
applyTheme();
draw();
run(async () => {
  const lastFolder: string | undefined = localStorage.folder;
  const lastFile: string | undefined = localStorage.file;
  if (!lastFolder) return;
  await openFolder(lastFolder);
  if (lastFile && files.some((f) => f.path === lastFile)) await open(lastFile);
});
