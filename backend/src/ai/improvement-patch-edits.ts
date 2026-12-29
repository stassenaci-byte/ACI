/**
 * Applies small, exact edits to inspected source without replacing the surrounding file.
 * Anchors must be unique in the original content; ambiguous or stale anchors fail closed.
 */
export interface AnchoredTextEdit {
  anchor: string;
  replacement: string;
}

export function applyAnchoredTextEdits(
  original: string,
  edits: AnchoredTextEdit[]
): string {
  if (!Array.isArray(edits) || edits.length === 0 || edits.length > 20) {
    throw new Error("PATCH_EDITS_INVALID: expected between 1 and 20 anchored edits.");
  }

  const resolved = edits.map((edit, index) => {
    if (
      !edit ||
      typeof edit.anchor !== "string" ||
      edit.anchor.length < 6 ||
      edit.anchor.length > 4_000 ||
      typeof edit.replacement !== "string" ||
      edit.replacement.length > 12_000
    ) {
      throw new Error(`PATCH_EDIT_INVALID: edit ${index + 1} has an invalid anchor or replacement.`);
    }

    const first = original.indexOf(edit.anchor);
    if (first < 0) {
      throw new Error(`PATCH_ANCHOR_MISSING: exact anchor for edit ${index + 1} was not found in inspected source.`);
    }
    if (original.indexOf(edit.anchor, first + 1) >= 0) {
      throw new Error(`PATCH_ANCHOR_AMBIGUOUS: exact anchor for edit ${index + 1} occurs more than once.`);
    }

    return {
      start: first,
      end: first + edit.anchor.length,
      replacement: edit.replacement,
    };
  });

  const ascending = [...resolved].sort((a, b) => a.start - b.start);
  for (let i = 1; i < ascending.length; i += 1) {
    if (ascending[i]!.start < ascending[i - 1]!.end) {
      throw new Error("PATCH_EDITS_OVERLAP: anchored edits overlap; refusing to guess intended output.");
    }
  }

  let result = original;
  for (const edit of [...ascending].reverse()) {
    result = result.slice(0, edit.start) + edit.replacement + result.slice(edit.end);
  }
  if (result === original) {
    throw new Error("PATCH_NO_CHANGE: anchored edits did not change the original source.");
  }
  return result;
}
