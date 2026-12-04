// A PDF blob in the panel's Preview: its pages drawn one at a time by pdf.js, in a worker, on a
// canvas. Only the pages are drawn: no text layer, no annotation layer (so no links to follow and
// no form to fill), no script the PDF holds. Loaded with the panel's first PDF (its own chunk).
import { useEffect, useRef, useState } from 'react';
import { Button, Skeleton, SkeletonItem, makeStyles, tokens } from '@fluentui/react-components';
import { ChevronLeft16Regular, ChevronRight16Regular, ZoomFit16Regular, ZoomIn16Regular, ZoomOut16Regular } from '@fluentui/react-icons';
import { GlobalWorkerOptions, getDocument, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerUrl;

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];

const useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', gap: '8px', minHeight: 0 },
  tools: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px' },
  pageNo: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2, fontVariantNumeric: 'tabular-nums', padding: '0 4px' },
  grow: { flex: 1 },
  sheet: {
    overflow: 'auto',
    // Room kept for the vertical scrollbar: fitting the width never brings a horizontal one.
    scrollbarGutter: 'stable',
    border: `1px solid ${tokens.colorNeutralStroke3}`,
    borderRadius: '6px',
    backgroundColor: tokens.colorNeutralBackground3,
    padding: '8px',
  },
  canvas: { display: 'block', margin: '0 auto', backgroundColor: '#fff', boxShadow: tokens.shadow4 },
  note: { margin: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
});

interface Props {
  bytes: Uint8Array;
  name: string;
  /** pdf.js couldn't read it: the panel shows its bytes instead. */
  onUnreadable: (reason: string) => void;
}

export function PdfPreview({ bytes, name, onUnreadable }: Props) {
  const styles = useStyles();
  const sheetRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(1);
  // null: fit the panel's width.
  const [zoom, setZoom] = useState<number | null>(null);
  const [width, setWidth] = useState(0);
  const [drawn, setDrawn] = useState(false);
  // The scale the page is drawn at (Fit's too): zooming steps from it.
  const shown = useRef(1);

  useEffect(() => {
    // pdf.js takes the buffer it is given (sent to its worker): it gets a copy.
    const task = getDocument({ data: bytes.slice(), enableXfa: false, stopAtErrors: false });
    let live = true;
    task.promise.then(
      (d) => {
        if (live) setDoc(d);
      },
      (err: unknown) => {
        if (live) onUnreadable(err instanceof Error ? err.message : String(err));
      },
    );
    return () => {
      live = false;
      void task.destroy();
    };
  }, [bytes, onUnreadable]);

  useEffect(() => {
    const el = sheetRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [doc]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!doc || !canvas || width <= 0) return;
    let task: RenderTask | null = null;
    let live = true;
    void doc.getPage(page).then((p) => {
      if (!live) return;
      const natural = p.getViewport({ scale: 1 });
      const scale = zoom ?? Math.max(0.1, width / natural.width);
      const viewport = p.getViewport({ scale });
      shown.current = scale;
      const ratio = window.devicePixelRatio || 1;
      canvas.width = Math.floor(viewport.width * ratio);
      canvas.height = Math.floor(viewport.height * ratio);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;
      task = p.render({ canvas, viewport, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] });
      task.promise.then(
        () => {
          if (live) setDrawn(true);
        },
        () => undefined,
      );
    });
    return () => {
      live = false;
      task?.cancel();
    };
  }, [doc, page, zoom, width]);

  const pages = doc?.numPages ?? 0;
  const step = (dir: 1 | -1): void => {
    const at = shown.current;
    const next = dir > 0 ? ZOOMS.find((z) => z > at + 0.01) : [...ZOOMS].reverse().find((z) => z < at - 0.01);
    if (next) setZoom(next);
  };

  return (
    <div className={styles.root}>
      <div className={styles.tools}>
        <Button size="small" appearance="subtle" icon={<ChevronLeft16Regular />} aria-label="Previous page" disabled={page <= 1} onClick={() => setPage((n) => n - 1)} />
        <span className={styles.pageNo} aria-live="polite">
          {pages ? `Page ${page} of ${pages}` : 'Reading…'}
        </span>
        <Button size="small" appearance="subtle" icon={<ChevronRight16Regular />} aria-label="Next page" disabled={page >= pages} onClick={() => setPage((n) => n + 1)} />
        <span className={styles.grow} />
        <Button size="small" appearance="subtle" icon={<ZoomOut16Regular />} aria-label="Zoom out" disabled={zoom !== null && zoom <= ZOOMS[0]} onClick={() => step(-1)} />
        <span className={styles.pageNo}>{zoom === null ? 'Fit' : `${Math.round(zoom * 100)} %`}</span>
        <Button size="small" appearance="subtle" icon={<ZoomIn16Regular />} aria-label="Zoom in" disabled={zoom !== null && zoom >= ZOOMS[ZOOMS.length - 1]} onClick={() => step(1)} />
        <Button size="small" appearance={zoom === null ? 'secondary' : 'subtle'} icon={<ZoomFit16Regular />} aria-label="Fit the width" onClick={() => setZoom(null)} />
      </div>
      <div ref={sheetRef} className={styles.sheet}>
        {!drawn && (
          <Skeleton aria-label={`Drawing ${name}`}>
            <SkeletonItem shape="rectangle" style={{ width: '100%', height: '320px' }} />
          </Skeleton>
        )}
        <canvas ref={canvasRef} className={styles.canvas} role="img" aria-label={`${name}, page ${page}`} style={drawn ? undefined : { display: 'none' }} />
      </div>
      <p className={styles.note}>Pages only: links, forms and scripts in the PDF are left out.</p>
    </div>
  );
}
