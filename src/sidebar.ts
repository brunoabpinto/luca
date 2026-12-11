import { documentIcon, folderIcon, sortIcon, svg } from "./icons";

export interface Entry {
  path: string;
  created: number;
  modified: number;
}

export type Sort = "name" | "created" | "modified";

interface Dir {
  dirs: Map<string, Dir>;
  files: string[];
}

export const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
export const dirName = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const label = (path: string) => baseName(path).replace(/\.(md|markdown)$/i, "");
const compare = new Intl.Collator(undefined, { numeric: true }).compare;

function iconButton(name: string, paths: string, onclick: () => void) {
  const b = document.createElement("button");
  b.title = name;
  b.ariaLabel = name;
  b.innerHTML = svg(paths);
  b.onclick = onclick;
  return b;
}

export class Sidebar {
  private files: string[] = [];
  private entries = new Map<string, Entry>();
  private sort: Sort = "name";
  private current: string | null = null;
  private closed = new Set<string>();
  private renaming = false;

  constructor(
    private el: HTMLElement,
    private on: { open(path: string): void; rename(from: string, to: string): void; create(): void; createFolder(): void; sort(): void; done(): void },
  ) {
    this.enableDrag();
  }

  update(entries: Entry[], current: string | null, sort: Sort) {
    this.files = entries.map((e) => e.path);
    this.entries = new Map(entries.map((e) => [e.path, e]));
    this.sort = sort;
    this.current = current;
    if (!this.renaming) this.render();
  }

  private render() {
    const root: Dir = { dirs: new Map(), files: [] };
    for (const path of this.files) {
      let dir = root;
      for (const part of path.split("/").slice(0, -1)) {
        if (!dir.dirs.has(part)) dir.dirs.set(part, { dirs: new Map(), files: [] });
        dir = dir.dirs.get(part)!;
      }
      if (!path.endsWith("/")) dir.files.push(path);
    }
    const scroll = this.el.scrollTop;
    const bar = document.createElement("div");
    bar.className = "bar";
    bar.append(
      iconButton("New document", documentIcon, () => this.on.create()),
      iconButton("New folder", folderIcon, () => this.on.createFolder()),
      iconButton("Sort", sortIcon, () => this.on.sort()),
    );
    this.el.replaceChildren(bar, ...this.nodes(root, ""));
    this.el.scrollTop = scroll;
  }

  /** Dates go newest first. */
  private order(a: string, b: string): number {
    const byName = compare(label(a), label(b));
    if (this.sort === "name") return byName;
    return this.entries.get(b)![this.sort] - this.entries.get(a)![this.sort] || byName;
  }

  private nodes(dir: Dir, prefix: string): HTMLElement[] {
    const dirs = [...dir.dirs].sort(([a], [b]) => compare(a, b)).map(([name, child]) => {
      const path = prefix + name + "/";
      const d = document.createElement("details");
      d.open = !this.closed.has(path);
      d.ontoggle = () => (d.open ? this.closed.delete(path) : this.closed.add(path));
      const s = document.createElement("summary");
      s.textContent = name;
      s.draggable = true;
      d.dataset.dir = prefix + name;
      d.append(s, ...this.nodes(child, path));
      return d;
    });
    const files = [...dir.files].sort((a, b) => this.order(a, b)).map((path) => {
      const b = document.createElement("button");
      b.textContent = label(path);
      b.title = path;
      b.dataset.path = path;
      b.draggable = true;
      if (path === this.current) b.setAttribute("aria-current", "true");
      // Opening redraws the list, so only the first click of a double-click opens.
      b.onclick = (e) => e.detail < 2 && path !== this.current && this.on.open(path);
      return b;
    });
    return [...dirs, ...files];
  }

  /** Drag a file or folder onto a folder, or onto empty space for the top level. */
  private enableDrag() {
    let dragged: string | null = null;
    let over: HTMLElement | null = null;
    const mark = (el: HTMLElement | null) => {
      over?.classList.remove("drop");
      over = el;
      over?.classList.add("drop");
    };
    const pathOf = (el: HTMLElement) => el.dataset.path ?? el.closest<HTMLElement>("[data-dir]")?.dataset.dir ?? null;
    const folderAt = (e: Event) => (e.target as HTMLElement).closest<HTMLElement>("[data-dir]");
    this.el.ondragstart = (e) => {
      dragged = pathOf(e.target as HTMLElement);
      // A private type, so that a drop on the editor inserts nothing.
      e.dataTransfer?.setData("application/x-luca", dragged ?? "");
    };
    this.el.ondragover = (e) => {
      if (dragged === null) return;
      e.preventDefault();
      mark(folderAt(e) ?? this.el);
    };
    this.el.ondragleave = (e) => {
      if (!this.el.contains(e.relatedTarget as Node | null)) mark(null);
    };
    this.el.ondragend = () => {
      dragged = null;
      mark(null);
    };
    this.el.ondrop = (e) => {
      e.preventDefault();
      mark(null);
      const from = dragged;
      dragged = null;
      if (from === null) return;
      const dir = folderAt(e)?.dataset.dir ?? "";
      const to = (dir ? dir + "/" : "") + baseName(from);
      // Not onto itself, nor a folder into its own subfolder.
      if (to === from || dir === from || dir.startsWith(from + "/")) return;
      this.on.rename(from, to);
    };
  }

  startRename(path: string) {
    if (this.renaming) return;
    for (let i = path.indexOf("/"); i > 0; i = path.indexOf("/", i + 1)) this.closed.delete(path.slice(0, i + 1));
    this.render();
    const isDir = this.files.includes(path + "/");
    const shown = isDir ? baseName(path) : label(path);
    const button = this.el.querySelector<HTMLElement>(`[data-${isDir ? "dir" : "path"}="${CSS.escape(path)}"]`);
    if (!button) return;
    const input = document.createElement("input");
    input.value = shown;
    input.spellcheck = false;
    button.replaceWith(input);
    input.focus();
    input.select();
    this.renaming = true;
    const finish = (commit: boolean) => {
      if (!this.renaming) return;
      this.renaming = false;
      // "/" would move the file, and a leading dot would hide it.
      const name = input.value.trim().replace(/[/:]/g, "-").replace(/^\.+/, "");
      this.render();
      const dir = dirName(path);
      const ext = baseName(path).slice(shown.length);
      const to = (dir ? dir + "/" : "") + name + ext;
      if (commit && name && to !== path) this.on.rename(path, to);
      this.on.done();
    };
    input.onblur = () => finish(true);
    input.onkeydown = (e) => {
      if (e.isComposing) return;
      if (e.key === "Enter") finish(true);
      if (e.key === "Escape") finish(false);
    };
  }
}
