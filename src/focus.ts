import { EditorState, type Extension } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";

const active = Decoration.mark({ class: "active" });

/** Each line is its own paragraph, unlike in Markdown: Enter leaves the text above dimmed. */
function build({ state }: EditorView): DecorationSet {
  const { from, to } = state.doc.lineAt(state.selection.main.head);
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
