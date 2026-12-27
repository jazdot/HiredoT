import React, { useEffect, useRef, useState } from "react";
import * as pdfjsLib from "pdfjs-dist";

pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

export function PdfPreviewCanvas({
  pdfUrl,
  loadingLabel = "Loading resume preview…",
}: {
  pdfUrl: string;
  loadingLabel?: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [pagesRendered, setPagesRendered] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    setPagesRendered(0);

    async function renderPdf() {
      try {
        const resp = await fetch(pdfUrl, { credentials: "include" });
        if (!resp.ok) throw new Error(`Failed to fetch PDF (${resp.status})`);
        const buf = await resp.arrayBuffer();
        const doc = await pdfjsLib.getDocument({ data: buf }).promise;
        if (cancelled || !containerRef.current) return;

        containerRef.current.innerHTML = "";
        for (let pageNum = 1; pageNum <= doc.numPages; pageNum += 1) {
          const page = await doc.getPage(pageNum);
          if (cancelled) return;
          const viewport = page.getViewport({ scale: 1.35 });
          const canvas = document.createElement("canvas");
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          canvas.className = "w-full h-auto rounded border border-borderSubtle bg-white shadow-sm";
          const ctx = canvas.getContext("2d");
          if (ctx) {
            await page.render({ canvasContext: ctx, viewport }).promise;
          }
          containerRef.current?.appendChild(canvas);
        }
        if (!cancelled) setPagesRendered(doc.numPages);
      } catch (err) {
        if (!cancelled) setError((err as Error).message);
      }
    }

    renderPdf();
    return () => {
      cancelled = true;
    };
  }, [pdfUrl]);

  if (error) {
    return <p className="text-xs text-statusDanger">PDF preview unavailable: {error}</p>;
  }

  return (
    <div className="space-y-2">
      {pagesRendered === 0 && (
        <div className="h-48 rounded bg-subtle animate-pulse flex items-center justify-center text-xs text-inkSecondary">
          {loadingLabel}
        </div>
      )}
      <div ref={containerRef} data-testid="typst-pdf-canvas" className="space-y-3" />
    </div>
  );
}
