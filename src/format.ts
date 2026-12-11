import { EditorSelection, type StateCommand } from "@codemirror/state";

/** Toggle `*` (italic) or `**` (bold) around each selection, or the word at the cursor. */
export function toggleStars(size: 1 | 2): StateCommand {
  return ({ state, dispatch }) => {
    if (state.readOnly) return false;
    const { doc } = state;
    const change = state.changeByRange((range) => {
      const target = range.empty ? (state.wordAt(range.head) ?? range) : range;
      let { from, to } = target;
      // Work from inside any stars that were selected too.
      while (to - from > 1 && doc.sliceString(from, from + 1) === "*" && doc.sliceString(to - 1, to) === "*") from++, to--;
      let stars = 0;
      while (stars < 3 && from - stars > 0 && doc.sliceString(from - stars - 1, from - stars) === "*" && doc.sliceString(to + stars, to + stars + 1) === "*") stars++;
      const on = size === 2 ? stars >= 2 : stars % 2 === 1;
      const mark = "*".repeat(size);
      const shift = on ? -size : size;
      const changes = on
        ? [{ from: from - size, to: from }, { from: to, to: to + size }]
        : [{ from, insert: mark }, { from: to, insert: mark }];
      const result = range.empty
        ? EditorSelection.cursor(range.head + shift)
        : EditorSelection.range(from + shift, to + shift);
      return { changes, range: result };
    });
    dispatch(state.update(change, { userEvent: "input", scrollIntoView: true }));
    return true;
  };
}
