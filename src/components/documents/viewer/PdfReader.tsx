"use client";

import * as React from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { ReaderProps } from "./types";

const GAP = 12;

/** Every page stacked; a page is drawn when it nears the screen and dropped when it leaves, so a long scan fits in a phone's memory. */
export default function PdfReader({ bytes, onControls, onFail }: ReaderProps) {
  const box = React.useRef<HTMLDivElement>(null);
  const [doc, setDoc] = React.useState<PDFDocumentProxy | null>(null);
  const [sizes, setSizes] = React.useState<{ w: number; h: number }[]>([]);
  const [width, setWidth] = React.useState(0);
  const [scale, setScale] = React.useState(1);
  const [current, setCurrent] = React.useState(1);

  React.useEffect(() => {
    let stop = false;
    let opened: PDFDocumentProxy | null = null;
    (async () => {
      // The build for older browsers: many clients' phones are a few years old.
      const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
      pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
      // A copy: pdf.js hands the bytes to its worker, and the viewer still needs them for Download.
      opened = await pdfjs.getDocument({ data: bytes.slice(), standardFontDataUrl: "/pdfjs/standard_fonts/", wasmUrl: "/pdfjs/wasm/" }).promise;
      // Every page takes page 1's size at first, so the pages show at once; a page of another size is corrected
      // as it is measured (a long scan would otherwise stay blank while all its pages are read).
      const first = (await opened.getPage(1)).getViewport({ scale: 1 });
      if (stop) return;
      setSizes(Array.from({ length: opened.numPages }, () => ({ w: first.width, h: first.height })));
      setDoc(opened);
      for (let n = 2; n <= opened.numPages; n++) {
        const { width: w, height: h } = (await opened.getPage(n)).getViewport({ scale: 1 });
        if (stop) return;
        if (Math.abs(w - first.width) > 1 || Math.abs(h - first.height) > 1) setSizes((list) => list.map((s, i) => (i === n - 1 ? { w, h } : s)));
      }

    })().catch(() => (stop ? undefined : onFail()));
    return () => {
      stop = true;
      void opened?.loadingTask.destroy();
    };
  }, [bytes, onFail]);

  React.useEffect(() => {
    const el = box.current;
    if (!el) return;
    const watch = new ResizeObserver(() => setWidth(el.clientWidth));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const pageWidth = Math.min(Math.max(width - 24, 200), 900) * scale;

  React.useEffect(() => {
    if (!doc) return;
    onControls({
      place: `Page ${current} of ${doc.numPages}`,
      zoom: Math.round(scale * 100),
      zoomIn: () => setScale((s) => Math.min(4, s + 0.25)),
      zoomOut: () => setScale((s) => Math.max(0.5, s - 0.25)),
      fitWidth: () => setScale(1),
    });
  }, [doc, current, scale, onControls]);

  function onScroll() {
    const el = box.current;
    if (!el) return;
    const middle = el.scrollTop + el.clientHeight / 2;
    let bottom = GAP;
    const at = sizes.findIndex((s) => (bottom += (pageWidth * s.h) / s.w + GAP) > middle);
    setCurrent(at < 0 ? sizes.length : at + 1);
  }

  return (
    <div ref={box} onScroll={onScroll} className="h-full overflow-auto bg-zone">
      <div className="mx-auto flex w-max min-w-full flex-col items-center px-3 py-3" style={{ gap: GAP }}>
        {doc && width ? sizes.map((s, i) => <PdfPage key={i} doc={doc} number={i + 1} width={pageWidth} height={(pageWidth * s.h) / s.w} root={box} />) : null}
      </div>
    </div>
  );
}

function PdfPage({ doc, number, width, height, root }: { doc: PDFDocumentProxy; number: number; width: number; height: number; root: React.RefObject<HTMLDivElement | null> }) {
  const holder = React.useRef<HTMLDivElement>(null);
  const canvas = React.useRef<HTMLCanvasElement>(null);
  const [near, setNear] = React.useState(false);

  React.useEffect(() => {
    const el = holder.current;
    if (!el) return;
    const watch = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { root: root.current, rootMargin: "800px 0px" });
    watch.observe(el);
    return () => watch.disconnect();
  }, [root]);

  React.useEffect(() => {
    const el = canvas.current;
    if (!near || !el) return;
    let task: { cancel: () => void; promise: Promise<void> } | null = null;
    let stop = false;
    void doc.getPage(number).then((page) => {
      if (stop) return;
      const base = page.getViewport({ scale: 1 });
      // Capped so a zoomed page never asks a phone for a canvas it can't hold.
      const sharp = Math.min(window.devicePixelRatio || 1, 2, 3000 / width);
      const viewport = page.getViewport({ scale: (width / base.width) * sharp });
      el.width = Math.floor(viewport.width);
      el.height = Math.floor(viewport.height);
      task = page.render({ canvas: el, viewport });
      task.promise.catch(() => undefined);
    });
    return () => {
      stop = true;
      task?.cancel();
    };
  }, [near, doc, number, width]);

  return (
    <div ref={holder} className="shrink-0 bg-white shadow-soft" style={{ width, height }}>
      {near ? <canvas ref={canvas} className="block size-full" role="img" aria-label={`Page ${number}`} /> : null}
    </div>
  );
}
