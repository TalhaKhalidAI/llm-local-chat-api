import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import compiledAppStyles from '../../index.css?inline';

export interface DesignArtifact {
  kind: string;
  breakpoint: string;
  markup: string;
  libraries?: string[];
}

const FIGMA_URL_STORAGE_KEY = 'maestrai.figma-file-url';
const FIGMA_URL_CHANGED_EVENT = 'maestrai:figma-file-url-changed';

function getPreviewDocument(markup: string, libraries?: string[]): string {
  const cdnSources = 'https://cdn.jsdelivr.net https://unpkg.com https://cdnjs.cloudflare.com https://esm.sh';
  const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; script-src 'unsafe-inline' ${cdnSources}; style-src 'unsafe-inline' ${cdnSources}; font-src data: ${cdnSources}; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none';">`;
  const usesAppStyles = libraries === undefined || libraries.some((library) => (
    /^(?:tailwind(?:\s*css)?|daisy[\s-]?ui)$/i.test(library)
  ));
  const styles = usesAppStyles ? `<style>${compiledAppStyles}</style>` : '';
  const themedMarkup = markup.replace(/<html\b([^>]*)>/i, (htmlTag, attributes: string) => (
    !usesAppStyles || /\bdata-theme\s*=/.test(attributes)
      ? htmlTag
      : `<html${attributes} data-theme="maestrai">`
  ));
  if (/<head(?:\s[^>]*)?>/i.test(themedMarkup)) {
    return themedMarkup.replace(/<head(?:\s[^>]*)?>/i, (head) => `${head}${policy}${styles}`);
  }
  return `<!doctype html><html data-theme="maestrai"><head>${policy}${styles}</head><body>${themedMarkup}</body></html>`;
}

function getCanvasDocument(previewDocument: string): string {
  const pageBridge = `<script>
    (() => {
      window.addEventListener('message', (event) => {
        if (event.source !== window.parent || event.data?.channel !== 'maestrai-design-canvas') return;
        const markedPages = Array.from(document.querySelectorAll('[data-design-page]'));
        const pages = markedPages.length
          ? markedPages
          : Array.from(document.querySelectorAll('main > section'));
        const pageIndex = event.data.pageIndex;
        pages.forEach((page, index) => {
          page.hidden = Number.isInteger(pageIndex) && index !== pageIndex;
        });
        if (Number.isInteger(pageIndex)) pages[pageIndex]?.scrollIntoView({ block: 'start' });
        else window.scrollTo(0, 0);
      });
    })();
  </script>`;
  if (/<\/body\s*>/i.test(previewDocument)) {
    return previewDocument.replace(/<\/body\s*>/i, `${pageBridge}</body>`);
  }
  if (/<\/html\s*>/i.test(previewDocument)) {
    return previewDocument.replace(/<\/html\s*>/i, `${pageBridge}</html>`);
  }
  return `${previewDocument}${pageBridge}`;
}

function getDesignPages(markup: string): string[] {
  const parsed = new DOMParser().parseFromString(markup, 'text/html');
  const markedPages = Array.from(parsed.querySelectorAll('[data-design-page]'));
  const pageElements = markedPages.length
    ? markedPages
    : Array.from(parsed.querySelectorAll('main > section'));
  const labels = pageElements.map((page, index) => {
    const label = page.getAttribute('data-design-page')?.trim()
      || page.getAttribute('aria-label')?.trim()
      || page.querySelector('h1, h2')?.textContent?.trim()
      || `Page ${index + 1}`;
    return label.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ');
  });
  return labels;
}

function isFigmaUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && (url.hostname === 'figma.com' || url.hostname.endsWith('.figma.com'));
  } catch {
    return false;
  }
}

function getEmbedKitUrl(value: string): string {
  const enteredUrl = new URL(value);
  const nestedUrl = enteredUrl.searchParams.get('url');
  const figmaUrl = nestedUrl ? new URL(nestedUrl) : enteredUrl;
  figmaUrl.hostname = 'embed.figma.com';
  figmaUrl.searchParams.set('embed-host', 'maestrai');
  return figmaUrl.toString();
}

const FIGMA_EMBED_ORIGINS = new Set([
  'https://www.figma.com',
  'https://figma.com',
  'https://embed.figma.com',
]);
const FIGMA_PROTOTYPE_EVENTS = new Set([
  'MOUSE_PRESS_OR_RELEASE',
  'PRESENTED_NODE_CHANGED',
  'INITIAL_LOAD',
  'NEW_STATE',
  'REQUEST_CLOSE',
]);

function FigmaEmbedViewer({
  embedUrl,
  fileName,
  onDownload,
}: {
  embedUrl: string;
  fileName: string;
  onDownload: () => void;
}) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  const [events, setEvents] = useState<string[]>([]);
  const figmaOrigin = 'https://www.figma.com';

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (
        event.source !== iframeRef.current?.contentWindow
        || !FIGMA_EMBED_ORIGINS.has(event.origin)
        || !event.data
        || !FIGMA_PROTOTYPE_EVENTS.has(event.data.type)
      ) {
        return;
      }

      if (event.data.type === 'INITIAL_LOAD') setIsLoaded(true);
      setEvents((previous) => [
        JSON.stringify(event.data, null, 2),
        ...previous,
      ].slice(0, 8));
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  const sendPrototypeCommand = (type: 'NAVIGATE_FORWARD' | 'NAVIGATE_BACKWARD' | 'RESTART') => {
    iframeRef.current?.contentWindow?.postMessage({ type }, figmaOrigin);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 bg-[#1e1e1e] p-4 text-white">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-white/60">
          Figma Embed Kit controls — these operate the linked Figma prototype.
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={!isLoaded}
            onClick={() => sendPrototypeCommand('NAVIGATE_BACKWARD')}
            className="rounded border border-[#444] px-3 py-1.5 text-xs hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            ← Previous
          </button>
          <button
            type="button"
            disabled={!isLoaded}
            onClick={() => sendPrototypeCommand('RESTART')}
            className="rounded border border-[#444] px-3 py-1.5 text-xs hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Restart
          </button>
          <button
            type="button"
            disabled={!isLoaded}
            onClick={() => sendPrototypeCommand('NAVIGATE_FORWARD')}
            className="rounded border border-[#444] px-3 py-1.5 text-xs hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Next →
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 gap-3">
        <iframe
          ref={iframeRef}
          title={`Figma prototype: ${fileName}`}
          src={embedUrl}
          allowFullScreen
          className="min-h-0 min-w-0 flex-1 rounded border border-[#3b3b3b] bg-white"
        />
        <aside className="hidden w-64 shrink-0 flex-col overflow-hidden rounded border border-[#3b3b3b] bg-[#252525] lg:flex">
          <div className="border-b border-[#3b3b3b] px-3 py-2 text-xs font-semibold">
            Prototype events
          </div>
          <div className="flex-1 space-y-2 overflow-auto p-2">
            {events.length ? events.map((event, index) => (
              <pre
                key={`${index}-${event.slice(0, 24)}`}
                className="whitespace-pre-wrap break-words rounded bg-[#1b1b1b] p-2 text-[10px] text-white/70"
              >
                {event}
              </pre>
            )) : (
              <p className="p-2 text-[11px] text-white/45">
                Events from the linked prototype appear here.
              </p>
            )}
          </div>
        </aside>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] text-white/45">
          This is the linked Figma file; generated HTML is shown in the Canvas tab.
        </span>
        <button
          type="button"
          onClick={onDownload}
          className="rounded border border-[#444] px-3 py-1.5 text-xs hover:bg-white/10"
        >
          Export generated HTML
        </button>
      </div>
    </div>
  );
}

function DesignCanvas({
  artifact,
  previewDocument,
  fileName,
}: {
  artifact: DesignArtifact;
  previewDocument: string;
  fileName: string;
}) {
  const pages = useMemo(() => getDesignPages(artifact.markup), [artifact.markup]);
  const [selectedPage, setSelectedPage] = useState<number | null>(null);
  const [zoom, setZoom] = useState(0.65);
  const previewFrameRef = useRef<HTMLIFrameElement>(null);
  const previewHeight = Math.max(1000, pages.length * 960);
  const canvasDocument = useMemo(() => getCanvasDocument(previewDocument), [previewDocument]);
  const canvasWidth = 1440 * zoom;
  const canvasHeight = previewHeight * zoom;

  const sendPageSelection = (pageIndex: number | null) => {
    previewFrameRef.current?.contentWindow?.postMessage(
      { channel: 'maestrai-design-canvas', pageIndex },
      '*',
    );
  };

  const selectPage = (pageIndex: number | null) => {
    setSelectedPage(pageIndex);
    sendPageSelection(pageIndex);
  };

  return (
    <div className="flex h-full min-h-0">
      <aside className="hidden w-56 shrink-0 flex-col border-r border-[#3b3b3b] bg-[#252525] md:flex">
        <div className="border-b border-[#3b3b3b] px-4 py-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-white/50">Pages</div>
        </div>
        <nav aria-label="Design pages" className="space-y-1 p-2">
          <button
            type="button"
            aria-current={selectedPage === null ? 'page' : undefined}
            onClick={() => selectPage(null)}
            className={`flex w-full items-center gap-2 rounded px-2.5 py-2 text-left text-xs ${selectedPage === null ? 'bg-[#454545] text-white' : 'text-white/70 hover:bg-white/5'}`}
          >
            <span className="text-[#a78bfa]">▦</span>
            All pages
          </button>
          {pages.map((page, index) => (
            <button
              key={`${page}-${index}`}
              type="button"
              aria-current={selectedPage === index ? 'page' : undefined}
              onClick={() => selectPage(index)}
              className={`flex w-full items-center gap-2 rounded px-2.5 py-2 text-left text-xs ${selectedPage === index ? 'bg-[#454545] text-white' : 'text-white/70 hover:bg-white/5'}`}
            >
              <span className="text-white/40">▧</span>
              <span className="truncate">{page}</span>
            </button>
          ))}
        </nav>
        <div className="mt-2 border-t border-[#3b3b3b] px-4 py-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-white/50">Layers</div>
          <div className="mt-3 truncate text-xs text-white/70">{pages[selectedPage ?? 0] ?? 'Website'}</div>
          <div className="mt-2 truncate pl-3 text-[11px] text-white/40">Frame · {artifact.breakpoint}</div>
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-10 shrink-0 items-center justify-between border-b border-[#3b3b3b] bg-[#252525] px-3">
          <span className="truncate text-xs text-white/70">
            {selectedPage === null ? 'All pages' : pages[selectedPage] ?? `Page ${selectedPage + 1}`}
          </span>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              aria-label="Zoom out"
              onClick={() => setZoom((value) => Math.max(0.3, Number((value - 0.1).toFixed(2))))}
              className="grid h-7 w-7 place-items-center rounded text-sm text-white/70 hover:bg-white/10"
            >
              −
            </button>
            <button
              type="button"
              aria-label="Reset zoom"
              onClick={() => setZoom(0.65)}
              className="min-w-12 rounded px-1 py-1 text-[11px] text-white/70 hover:bg-white/10"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              aria-label="Zoom in"
              onClick={() => setZoom((value) => Math.min(1, Number((value + 0.1).toFixed(2))))}
              className="grid h-7 w-7 place-items-center rounded text-sm text-white/70 hover:bg-white/10"
            >
              +
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-auto bg-[#202020] p-8 [background-image:radial-gradient(#454545_0.7px,transparent_0.7px)] [background-size:16px_16px]">
          <div className="mx-auto" style={{ width: canvasWidth, height: canvasHeight }}>
            <iframe
              ref={previewFrameRef}
              title={`Figma-style canvas preview of ${fileName}`}
              sandbox="allow-scripts"
              srcDoc={canvasDocument}
              onLoad={() => sendPageSelection(selectedPage)}
              style={{
                width: 1440,
                height: previewHeight,
                transform: `scale(${zoom})`,
                transformOrigin: 'top left',
              }}
              className="block border-0 bg-white shadow-2xl"
            />
          </div>
        </div>
      </main>

      <aside className="hidden w-60 shrink-0 border-l border-[#3b3b3b] bg-[#252525] xl:block">
        <div className="border-b border-[#3b3b3b] px-4 py-3 text-xs font-semibold">Design</div>
        <div className="space-y-4 p-4 text-xs">
          <div>
            <div className="mb-2 text-white/50">Frame</div>
            <div className="rounded border border-[#444] px-2.5 py-2 text-white/80">
              Website · {artifact.breakpoint}
            </div>
          </div>
          <div>
            <div className="mb-2 text-white/50">Canvas size</div>
            <div className="text-white/80">1440 × {previewHeight}px</div>
          </div>
          <div>
            <div className="mb-2 text-white/50">Pages</div>
            <div className="text-white/80">{pages.length || 1} artboard{pages.length === 1 ? '' : 's'}</div>
          </div>
          {artifact.libraries?.length ? (
            <div>
              <div className="mb-2 text-white/50">Requested styling</div>
              <div className="flex flex-wrap gap-1">
                {artifact.libraries.map((library) => (
                  <span key={library} className="rounded bg-[#3a3150] px-2 py-1 text-[11px] text-[#c4b5fd]">
                    {library}
                  </span>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </aside>
    </div>
  );
}

export function DesignArtifactCard({ artifact }: { artifact: DesignArtifact }) {
  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'preview' | 'figma'>('preview');
  const [figmaUrl, setFigmaUrl] = useState(() => localStorage.getItem(FIGMA_URL_STORAGE_KEY) ?? '');
  const [figmaUrlDraft, setFigmaUrlDraft] = useState(figmaUrl);
  const [urlError, setUrlError] = useState('');
  const previewDocument = useMemo(
    () => getPreviewDocument(artifact.markup, artifact.libraries),
    [artifact.markup, artifact.libraries],
  );
  const isSvg = artifact.markup.trimStart().startsWith('<svg')
    || artifact.kind === 'chart'
    || artifact.kind === 'diagram';
  const fileExtension = isSvg ? 'svg' : 'html';
  const fileName = `design-${artifact.kind}-${artifact.breakpoint}.${fileExtension}`;

  useEffect(() => {
    const syncFigmaUrl = () => {
      const savedUrl = localStorage.getItem(FIGMA_URL_STORAGE_KEY) ?? '';
      setFigmaUrl(savedUrl);
      setFigmaUrlDraft(savedUrl);
    };
    window.addEventListener(FIGMA_URL_CHANGED_EVENT, syncFigmaUrl);
    return () => window.removeEventListener(FIGMA_URL_CHANGED_EVENT, syncFigmaUrl);
  }, []);

  const downloadArtifact = () => {
    const file = new Blob([isSvg ? artifact.markup : previewDocument], {
      type: isSvg ? 'image/svg+xml;charset=utf-8' : 'text/html;charset=utf-8',
    });
    const downloadUrl = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = downloadUrl;
    link.download = fileName;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
  };

  const saveFigmaUrl = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = figmaUrlDraft.trim();
    if (value && !isFigmaUrl(value)) {
      setUrlError('Enter an HTTPS Figma file or prototype URL.');
      return;
    }
    if (value) {
      localStorage.setItem(FIGMA_URL_STORAGE_KEY, value);
    } else {
      localStorage.removeItem(FIGMA_URL_STORAGE_KEY);
    }
    setFigmaUrl(value);
    setUrlError('');
    window.dispatchEvent(new Event(FIGMA_URL_CHANGED_EVENT));
  };

  const figmaEmbedUrl = isFigmaUrl(figmaUrl) ? getEmbedKitUrl(figmaUrl) : '';

  return (
    <>
      <div className="card border border-primary/20 bg-secondary/30 p-3 space-y-2">
        <div>
          <div className="text-sm font-semibold text-base-content">Generated design file</div>
          <div className="text-xs text-base-content/60">
            {fileName} · {artifact.kind} · {artifact.breakpoint}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              setActiveTab('preview');
              setIsOpen(true);
            }}
            className="btn btn-xs btn-primary rounded-lg"
          >
            Open design canvas
          </button>
          <button
            type="button"
            onClick={downloadArtifact}
            className="btn btn-xs bg-base-100 border-base-300 rounded-lg"
          >
            Download {fileExtension.toUpperCase()}
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('figma');
              setIsOpen(true);
            }}
            className="btn btn-xs bg-base-100 border-base-300 rounded-lg"
          >
            Figma viewer
          </button>
        </div>
      </div>

      {isOpen && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/75 p-2 sm:p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="design-artifact-title"
            className="flex h-[96vh] w-[98vw] flex-col overflow-hidden rounded-xl border border-[#3b3b3b] bg-[#1e1e1e] text-white shadow-2xl"
          >
            <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-[#3b3b3b] bg-[#2c2c2c] px-4">
              <div className="flex min-w-0 items-center gap-3">
                <span className="grid h-6 w-6 place-items-center rounded bg-[#8b5cf6] text-xs font-bold">M</span>
                <div className="min-w-0">
                  <h2 id="design-artifact-title" className="truncate text-sm font-semibold">Design canvas</h2>
                  <p className="truncate text-[11px] text-white/55">{fileName}</p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={downloadArtifact}
                  className="rounded px-2.5 py-1.5 text-xs text-white/80 hover:bg-white/10"
                >
                  Export
                </button>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  aria-label="Close design canvas"
                  className="rounded px-2.5 py-1.5 text-xs text-white/80 hover:bg-white/10"
                >
                  Close
                </button>
              </div>
            </header>

            <div role="tablist" aria-label="Design viewer" className="flex h-10 shrink-0 items-center gap-1 border-b border-[#3b3b3b] bg-[#252525] px-3">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'preview'}
                onClick={() => setActiveTab('preview')}
                className={`rounded px-3 py-1.5 text-xs ${activeTab === 'preview' ? 'bg-[#444] text-white' : 'text-white/60 hover:text-white'}`}
              >
                Canvas
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'figma'}
                onClick={() => setActiveTab('figma')}
                className={`rounded px-3 py-1.5 text-xs ${activeTab === 'figma' ? 'bg-[#444] text-white' : 'text-white/60 hover:text-white'}`}
              >
                Figma file
              </button>
            </div>

            <div className="min-h-0 flex-1">
              {activeTab === 'preview' ? (
                <DesignCanvas
                  artifact={artifact}
                  previewDocument={previewDocument}
                  fileName={fileName}
                />
              ) : (
                <div className="flex h-full flex-col gap-3 overflow-auto bg-base-100 p-4 text-base-content">
                  <form onSubmit={saveFigmaUrl} className="flex flex-wrap gap-2">
                    <label className="sr-only" htmlFor="figma-file-url">Figma file URL</label>
                    <input
                      id="figma-file-url"
                      type="url"
                      value={figmaUrlDraft}
                      onChange={(event) => {
                        setFigmaUrlDraft(event.target.value);
                        setUrlError('');
                      }}
                      placeholder="Paste a Figma file or prototype URL"
                      className="input input-sm input-bordered min-w-0 flex-1"
                    />
                    <button type="submit" className="btn btn-sm btn-primary">Save viewer link</button>
                    <button type="button" onClick={downloadArtifact} className="btn btn-sm">
                      Download file to import
                    </button>
                  </form>
                  {urlError && <p role="alert" className="text-sm text-error">{urlError}</p>}
                  {figmaEmbedUrl ? (
                    <FigmaEmbedViewer
                      key={figmaEmbedUrl}
                      embedUrl={figmaEmbedUrl}
                      fileName={fileName}
                      onDownload={downloadArtifact}
                    />
                  ) : (
                    <p className="text-sm text-white/70">
                      Add a Figma prototype URL to use the Embed Kit controls here. Your AI-generated result is available in the Canvas tab; importing it into a native Figma file still requires Figma&apos;s import workflow or plugin.
                    </p>
                  )}
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </>
  );
}
