"use client";

import * as React from "react";
import { useTheme } from "next-themes";
import { DocxEditor, useFonts, type DocxEditorRef } from "@docx-editor.dev/react";
import { packagedFonts } from "@docx-editor.dev/fonts";
import "@docx-editor.dev/core/styles/editor.css";
import type { ReaderProps } from "./types";

// The library's own font files, served from HQ. Never the Google fonts loader: it asks another company's server.
const FONTS = packagedFonts();
const REVIEW_NOTICE = "This file has comments or tracked changes, which HQ can't show. Download it to see them in Word.";

export default function WordReader({ bytes, onControls, onNotice, onFail }: ReaderProps) {
  const { resolvedTheme } = useTheme();
  const fonts = useFonts(FONTS);
  const ref = React.useRef<DocxEditorRef>(null);
  const [finding, setFinding] = React.useState(false);
  const last = React.useRef("");

  // The reader loads a long report page by page, so its page count and state are read while it does.
  React.useEffect(() => {
    const read = () => {
      const s = ref.current?.snapshot();
      if (!s) return;
      if (s.openFailure || s.parseError) return onFail();
      if (s.isLoading || !s.page?.total) return;
      const key = `${s.page.current}/${s.page.total}/${s.zoom}`;
      if (key === last.current) return;
      last.current = key;
      if (s.hasReviewContent) onNotice(REVIEW_NOTICE);
      const editor = ref.current?.getEditor();
      const zoomTo = (z: number) => editor?.setZoom(Math.min(3, Math.max(0.25, z)));
      onControls({
        place: `Page ${s.page.current} of ${s.page.total}`,
        zoom: Math.round(s.zoom * 100),
        zoomIn: () => zoomTo(s.zoom + 0.15),
        zoomOut: () => zoomTo(s.zoom - 0.15),
        fitWidth: () => editor?.setZoomMode({ type: "fit", fit: "pageWidth", maxZoom: 1.5 }),
        search: () => setFinding((open) => !open),
      });
    };
    const timer = window.setInterval(read, 300);
    return () => window.clearInterval(timer);
  }, [onControls, onNotice, onFail]);

  // Without its toolbar (chrome={false}) the library leaves its scrolling page area as tall as the whole document,
  // so nothing could scroll (founder, 19 Dec). It is held to the reader's height here: measured in a browser,
  // 672 px tall over 78,336 px of pages, and it scrolls.
  return (
    <div className="h-full min-h-0 [&>.docx-editor]:h-full">
      <DocxEditor
        ref={ref}
        document={bytes}
        fonts={fonts}
        mode="view"
        chrome={false}
        openFailure={false}
        contextMenu={false}
        zoomMode={{ type: "fit", fit: "pageWidth", maxZoom: 1.5 }}
        colorMode={resolvedTheme === "dark" ? "dark" : "light"}
        navigation={{ open: finding, onOpenChange: setFinding, tab: "find", toggle: false }}
      />
    </div>
  );
}
