import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { search, searchKeymap } from "@codemirror/search";
import { Annotation, Compartment, EditorState, type Extension } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { toggleStars } from "./format";
import { focusMode } from "./focus";

const style = HighlightStyle.define([
  { tag: t.heading, fontWeight: "700" },
  { tag: t.strong, fontWeight: "700" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: [t.quote, t.monospace], color: "var(--soft)" },
  { tag: t.link, color: "var(--accent)" },
  { tag: [t.processingInstruction, t.url, t.contentSeparator], color: "var(--faint)" },
]);

/** Marks text that came from disk, not from the writer. */
const fromDisk = Annotation.define<boolean>();

export class Editor {
  private view: EditorView;
  private focusSlot = new Compartment();
  private focus = false;

  constructor(parent: HTMLElement, private onEdit: () => void, private onImage: (file: File) => void) {
    this.view = new EditorView({ parent, state: this.newState("") });
  }

  private focusExt(): Extension {
    return this.focus ? focusMode : [];
  }

  private newState(doc: string) {
    return EditorState.create({
      doc,
      extensions: [
        history(),
        keymap.of([
          { key: "Mod-b", run: toggleStars(2) },
          { key: "Mod-i", run: toggleStars(1) },
        ]),
        // Cmd+D is focus mode.
        keymap.of([...searchKeymap.filter((b) => b.key !== "Mod-d"), ...historyKeymap, ...defaultKeymap]),
        search({ top: true }),
        markdown({ base: markdownLanguage }),
        syntaxHighlighting(style),
        EditorView.domEventHandlers({
          paste: (e) => {
            const image = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
            const text = e.clipboardData?.getData("text/plain").trim();
            // Apps like Excel add a picture of copied text: the text wins.
            if (!image || (text && text !== image.name)) return false;
            e.preventDefault();
            this.onImage(image);
            return true;
          },
        }),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({ spellcheck: "true", autocorrect: "off", "aria-label": "Text" }),
        this.focusSlot.of(this.focusExt()),
        EditorView.updateListener.of((u) => {
          if (u.docChanged && !u.transactions.some((tr) => tr.annotation(fromDisk))) this.onEdit();
        }),
      ],
    });
  }

  get text() {
    return this.view.state.doc.toString();
  }

  load(doc: string) {
    this.view.setState(this.newState(doc));
    this.view.focus();
  }

  /** Replace only what differs, so the cursor and undo history survive. */
  patch(doc: string) {
    const old = this.text;
    let from = 0;
    while (from < old.length && from < doc.length && old[from] === doc[from]) from++;
    let a = old.length;
    let b = doc.length;
    while (a > from && b > from && old[a - 1] === doc[b - 1]) a--, b--;
    this.view.dispatch({ changes: { from, to: a, insert: doc.slice(from, b) }, annotations: fromDisk.of(true) });
  }

  setFocus(on: boolean) {
    this.focus = on;
    this.view.dispatch({ effects: this.focusSlot.reconfigure(this.focusExt()) });
    if (on) {
      // After layout: focus mode changes the padding.
      requestAnimationFrame(() =>
        this.view.dispatch({
          effects: EditorView.scrollIntoView(this.view.state.selection.main.head, { y: "center" }),
        }),
      );
    }
    this.view.focus();
  }

  insert(text: string) {
    this.view.dispatch(this.view.state.replaceSelection(text), { userEvent: "input.paste", scrollIntoView: true });
  }

  grab() {
    this.view.focus();
  }
}
