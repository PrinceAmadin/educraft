"use client";

import * as React from "react";
import { useTheme } from "next-themes";
import { DocxEditor, useFonts, type DocxEditorRef } from "@docx-editor.dev/react";
import { packagedFonts } from "@docx-editor.dev/fonts";
import "@docx-editor.dev/core/styles/editor.css";
import { EDIT_TEXT } from "@/lib/documents/edit-rules";
import type { EditorHandle, EditorPaneProps } from "./types";

// The library's own font files, served from HQ (never another company's font server).
const FONTS = packagedFonts();

export default function WordEditorPane({ bytes, handle, title, onSaveRequest, onDirty, onReadOnly, onFail, readOnly }: EditorPaneProps) {
  const { resolvedTheme } = useTheme();
  const fonts = useFonts(FONTS);
  const editor = React.useRef<DocxEditorRef>(null);
  const checked = React.useRef(false);

  React.useEffect(() => {
    const own: EditorHandle = {
      async save() {
        const out = await editor.current?.save();
        return out ? new Uint8Array(out) : null;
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

  React.useEffect(() => {
    const timer = window.setInterval(() => {
      const s = editor.current?.snapshot();
      if (!s || s.isLoading) return;
      if (s.openFailure || s.parseError) return onFail();
      if (!checked.current && s.page?.total) {
        checked.current = true;
        if (s.hasReviewContent) onReadOnly(EDIT_TEXT.review);
      }
    }, 400);
    return () => window.clearInterval(timer);
  }, [onFail, onReadOnly]);

  return (
    <DocxEditor
      ref={editor}
      document={bytes}
      fonts={fonts}
      mode={readOnly ? "view" : "edit"}
      openFailure={false}
      zoomMode={{ type: "fit", fit: "pageWidth", maxZoom: 1.25 }}
      colorMode={resolvedTheme === "dark" ? "dark" : "light"}
      title={title}
      onSave={onSaveRequest}
      menu={{ reportIssue: false }}
      onChange={() => onDirty()}
    />
  );
}
