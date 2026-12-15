import { invoke } from "@tauri-apps/api/core";
import MarkdownIt from "markdown-it";
import { dirName } from "./sidebar";

// Raw HTML stays off: a document must not be able to run anything.
// A writer's new line stays a new line, though Markdown would join it to the one above.
const md = new MarkdownIt({ html: false, linkify: true, breaks: true });

// The webview cannot reach the writer's folder, so images are loaded through Rust.
const renderImage = md.renderer.rules.image!;
md.renderer.rules.image = (tokens, i, ...rest) => {
  const token = tokens[i];
  token.attrSet("data-src", token.attrGet("src") ?? "");
  token.attrs = token.attrs!.filter(([name]) => name !== "src");
  return renderImage(tokens, i, ...rest);
};

/** The path of a relative link from a document, or null if it leaves the folder. */
function resolveLink(doc: string, link: string): string | null {
  if (/^([a-z][a-z\d+.-]*:|\/)/i.test(link)) return null;
  const parts = dirName(doc).split("/").filter(Boolean);
  try {
    for (const part of decodeURIComponent(link).split("/")) {
      if (part === "..") {
        if (!parts.pop()) return null;
      } else if (part && part !== ".") parts.push(part);
    }
  } catch {
    return null;
  }
  return parts.join("/");
}

export class Preview {
  private shown = "";
  private urls: string[] = [];

  constructor(private el: HTMLElement) {
    // A followed link would replace the app itself.
    el.addEventListener("click", (e) => {
      if ((e.target as HTMLElement).closest("a")) e.preventDefault();
    });
  }

  render(text: string, path: string) {
    const key = path + "\n" + text;
    if (key === this.shown) return;
    this.shown = key;
    this.urls.forEach((url) => URL.revokeObjectURL(url));
    this.urls = [];
    const article = document.createElement("article");
    article.innerHTML = md.render(text);
    this.el.replaceChildren(article);
    for (const img of article.querySelectorAll<HTMLImageElement>("img[data-src]")) {
      const file = resolveLink(path, img.dataset.src!);
      if (file) this.load(img, file, key);
    }
  }

  private async load(img: HTMLImageElement, path: string, key: string) {
    try {
      const bytes = await invoke<ArrayBuffer>("read_image", { path });
      if (key !== this.shown) return;
      const type = /\.svg$/i.test(path) ? "image/svg+xml" : "";
      const url = URL.createObjectURL(new Blob([bytes], { type }));
      this.urls.push(url);
      img.src = url;
    } catch {
      // A missing image shows its alt text.
      img.alt ||= path;
    }
  }
}
