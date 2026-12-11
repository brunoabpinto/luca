import { EditorState, type Extension, type Text } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";

const blank = /^\s*$/;
const heading = /^\s{0,3}#{1,6}\s/;
const listItem = /^\s*([-*+]|\d+[.)])\s/;

/** Is there a paragraph break between these two adjacent lines? */
function breaks(above: string, below: string): boolean {
  return blank.test(above) || blank.test(below) || heading.test(above) || heading.test(below) || listItem.test(below);
}

function paragraphAt(doc: Text, pos: number): { from: number; to: number } {
  let first = doc.lineAt(pos);
  let last = first;
  while (first.number > 1) {
    const prev = doc.line(first.number - 1);
    if (breaks(prev.text, first.text)) break;
    first = prev;
  }
  while (last.number < doc.lines) {
    const next = doc.line(last.number + 1);
    if (breaks(last.text, next.text)) break;
    last = next;
  }
  return { from: first.from, to: last.to };
}

const active = Decoration.mark({ class: "active" });

function build({ state }: EditorView): DecorationSet {
  const { from, to } = paragraphAt(state.doc, state.selection.main.head);
  return from < to ? Decoration.set(active.range(from, to)) : Decoration.none;
}

const highlight = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = build(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.selectionSet) this.decorations = build(u.view);
    }
  },
  { decorations: (p) => p.decorations },
);

const centre = EditorState.transactionExtender.of((tr) =>
  // Not on click: the text would move under the pointer.
  (tr.docChanged || tr.selection) && !tr.isUserEvent("select.pointer")
    ? { effects: EditorView.scrollIntoView(tr.newSelection.main.head, { y: "center" }) }
    : null,
);

export const focusMode: Extension = [highlight, centre, EditorView.editorAttributes.of({ class: "focus" })];
