"use client";

import * as React from "react";
import { useTheme } from "next-themes";
import { PptxEditor, type PptxEditorRef } from "@pptx-editor.dev/react";
import "@pptx-editor.dev/core/styles/editor.css";
import type { EditorHandle, EditorPaneProps } from "./types";

export default function SlidesEditorPane({ bytes, handle, onDirty, onFail, readOnly }: EditorPaneProps) {
  const { resolvedTheme } = useTheme();
  const editor = React.useRef<PptxEditorRef>(null);
  const firstRevision = React.useRef<number | null>(null);

  React.useEffect(() => {
    const own: EditorHandle = {
      async save() {
        return editor.current?.save() ?? null;
      },
      undo() {
        editor.current?.exec({ type: "undo" });
      },
      redo() {
        editor.current?.exec({ type: "redo" });
      },
      history() {
        const s = editor.current?.snapshot();
        return { canUndo: Boolean(s?.canUndo), canRedo: Boolean(s?.canRedo) };
      },
    };
    handle.current = own;
    return () => {
      if (handle.current === own) handle.current = null;
    };
  }, [handle]);

  return (
    <PptxEditor
      ref={editor}
      document={bytes}
      mode={readOnly ? "view" : "edit"}
      openFailure={false}
      menu
      colorMode={resolvedTheme === "dark" ? "dark" : "light"}
      onChange={(e) => {
        const s = e.snapshot();
        if (s.status === "error" || s.openFailure) return onFail();
        if (s.status !== "ready") return;
        // Every state change fires here, a selection included: only a new revision is an edit.
        if (firstRevision.current == null) firstRevision.current = s.revision;
        else if (s.revision !== firstRevision.current) onDirty();
      }}
    />
  );
}
