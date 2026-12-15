import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Crosshair, Loader2, MousePointer2, Scan, SquareDashed } from 'lucide-react';
import type { DevicePreset } from '@shared/devices';
import type { ClipRect, ColorScheme, InspectResult, InspectedElementBox, Orientation } from '@shared/schemas';
import { api, ApiError } from '../lib/api';

interface RegionPickerProps {
  url: string;
  allowLocalhost: boolean;
  focusedDevice: DevicePreset;
  orientation: Orientation;
  colorScheme: ColorScheme;
  blockTrackers: boolean;
  onCaptureRegion: (payload: { mode: 'selector' | 'clip'; selector?: string; clip?: ClipRect }) => Promise<void>;
  capturing: boolean;
}

export function RegionPicker({
  url,
  allowLocalhost,
  focusedDevice,
  orientation,
  colorScheme,
  blockTrackers,
  onCaptureRegion,
  capturing,
}: RegionPickerProps) {
  const imageWrapRef = useRef<HTMLDivElement>(null);
  const prevUrlRef = useRef(url);
  const activePointerIdRef = useRef<number | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inspection, setInspection] = useState<InspectResult | null>(null);
  const [tool, setTool] = useState<'element' | 'marquee'>('element');
  const [selectedElement, setSelectedElement] = useState<InspectedElementBox | null>(null);
  const [hoveredElement, setHoveredElement] = useState<InspectedElementBox | null>(null);

  // Freehand marquee state (in natural page CSS coordinates)
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [clipRect, setClipRect] = useState<ClipRect | null>(null);
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });

  const updateStageSize = useCallback(() => {
    const el = imageWrapRef.current;
    if (!el) {
      setStageSize({ width: 0, height: 0 });
      return;
    }
    const rect = el.getBoundingClientRect();
    setStageSize((prev) =>
      prev.width === rect.width && prev.height === rect.height ? prev : { width: rect.width, height: rect.height },
    );
  }, []);

  useEffect(() => {
    if (!inspection) {
      setStageSize({ width: 0, height: 0 });
      return;
    }
    updateStageSize();

    const el = imageWrapRef.current;
    let observer: ResizeObserver | null = null;
    if (el && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        updateStageSize();
      });
      observer.observe(el);
    }

    window.addEventListener('resize', updateStageSize);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', updateStageSize);
    };
  }, [inspection, updateStageSize]);

  const isNearTop = (y: number): boolean => {
    if (!inspection || inspection.documentHeight <= 0 || inspection.viewportWidth <= 0) {
      return true;
    }
    const topPct = (y / inspection.documentHeight) * 100;
    const scaleX = stageSize.width > 0 ? stageSize.width / inspection.viewportWidth : 0;
    const scaleY = stageSize.height > 0 ? stageSize.height / inspection.documentHeight : 0;
    if (scaleX > 0 && scaleY > 0) {
      return Math.min(y * scaleX, y * scaleY) < 24;
    }
    if (scaleX > 0) {
      return y * scaleX < 24;
    }
    return y < 24 || topPct < 8;
  };

  useEffect(() => {
    if (prevUrlRef.current !== url) {
      prevUrlRef.current = url;
      setInspection(null);
      setSelectedElement(null);
      setHoveredElement(null);
      setDragStart(null);
      setClipRect(null);
      setError(null);
    }
  }, [url]);

  const handleLoadPage = async () => {
    if (!url.trim()) {
      setError('Enter a website address in the top bar first.');
      return;
    }
    setLoading(true);
    setError(null);
    setSelectedElement(null);
    setHoveredElement(null);
    setClipRect(null);
    setDragStart(null);
    try {
      const res = await api.inspect({
        url: url.trim(),
        allowLocalhost,
        deviceId: focusedDevice.id,
        orientation,
        colorScheme,
        blockTrackers,
        waitMs: 500,
      });
      setInspection(res);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      const baseMsg = err instanceof Error ? err.message : 'Unable to inspect target page.';
      const localhostHint =
        !allowLocalhost && /localhost|127\.0\.0\.1|loopback/i.test(baseMsg)
          ? ' Use "Enable Localhost Mode" in the notice bar above, then try again.'
          : '';
      setError(`${baseMsg}${localhostHint}`);
    } finally {
      setLoading(false);
    }
  };

  const getLogicalCoords = (clientX: number, clientY: number): { x: number; y: number } | null => {
    if (!inspection || !imageWrapRef.current) return null;
    const rect = imageWrapRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const scaleX = inspection.viewportWidth / rect.width;
    const scaleY = inspection.documentHeight / rect.height;
    return {
      x: Math.max(0, Math.min(inspection.viewportWidth, Math.round((clientX - rect.left) * scaleX))),
      y: Math.max(0, Math.min(inspection.documentHeight, Math.round((clientY - rect.top) * scaleY))),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (tool !== 'marquee' || !inspection) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const pt = getLogicalCoords(e.clientX, e.clientY);
    if (!pt) return;
    activePointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer capture errors
    }
    setSelectedElement(null);
    setDragStart(pt);
    setClipRect({ x: pt.x, y: pt.y, width: 10, height: 10 });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (tool !== 'marquee' || !dragStart) return;
    const pt = getLogicalCoords(e.clientX, e.clientY);
    if (!pt) return;
    const x = Math.min(dragStart.x, pt.x);
    const y = Math.min(dragStart.y, pt.y);
    const width = Math.max(10, Math.abs(pt.x - dragStart.x));
    const height = Math.max(10, Math.abs(pt.y - dragStart.y));
    setClipRect({ x, y, width, height });
  };

  const handlePointerFinish = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== null) {
      try {
        if (e.currentTarget.hasPointerCapture(activePointerIdRef.current)) {
          e.currentTarget.releasePointerCapture(activePointerIdRef.current);
        }
      } catch {
        // Ignore synthetic pointer release errors
      }
      activePointerIdRef.current = null;
    }
    if (dragStart) {
      setDragStart(null);
    }
  };

  const canCapture =
    (tool === 'element' && Boolean(selectedElement)) ||
    (tool === 'marquee' && Boolean(clipRect && clipRect.width >= 10 && clipRect.height >= 10));

  const handleTriggerCapture = async () => {
    setError(null);
    try {
      if (tool === 'element' && selectedElement) {
        await onCaptureRegion({ mode: 'selector', selector: selectedElement.selector });
      } else if (tool === 'marquee' && clipRect) {
        await onCaptureRegion({ mode: 'clip', clip: clipRect });
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      setError(err instanceof Error ? err.message : 'Unable to capture selected region.');
    }
  };

  const effectivePreviewWidth =
    orientation === 'landscape' && focusedDevice.height > focusedDevice.width
      ? focusedDevice.height
      : focusedDevice.width;
  const effectivePreviewHeight =
    orientation === 'landscape' && focusedDevice.height > focusedDevice.width
      ? focusedDevice.width
      : focusedDevice.height;

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0 min-w-0 max-w-full">
      {/* Left Precision Sidebar */}
      <aside className="w-full lg:w-80 shrink-0 bg-[var(--bg-surface)] border-b lg:border-b-0 lg:border-r border-[var(--border-subtle)] p-4 flex flex-col gap-4 overflow-y-auto min-w-0">
        <div>
          <div className="text-[11px] font-mono-tech uppercase tracking-wider text-[var(--text-muted)]">
            Visual Area Capture
          </div>
          <h2 className="text-base font-semibold text-[var(--text-primary)] mt-0.5">
            Interactive Region Picker
          </h2>
          <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
            Load the page for <strong className="text-[var(--text-primary)]">{focusedDevice.name}</strong> (
            {effectivePreviewWidth}×{effectivePreviewHeight} CSS px), then click any page section or drag a custom crop
            box.
          </p>
        </div>

        <button
          type="button"
          onClick={handleLoadPage}
          disabled={loading}
          className="w-full py-2.5 px-3 bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs font-semibold text-[var(--text-primary)] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
        >
          {loading ? (
            <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" aria-hidden="true" />
          ) : (
            <Scan className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
          )}
          <span>{loading ? 'Loading Page Preview...' : 'Load Page into Region Picker'}</span>
        </button>

        {error && (
          <div
            role="alert"
            className="p-3 bg-[var(--bg-base)] border border-[var(--status-danger)] text-xs text-[var(--text-primary)] break-words"
          >
            {error}
          </div>
        )}

        {/* Tool Mode Switch */}
        <div className="grid grid-cols-2 gap-1 bg-[var(--bg-base)] p-1 border border-[var(--border-subtle)]">
          <button
            type="button"
            aria-pressed={tool === 'element'}
            onClick={() => setTool('element')}
            className={`py-1.5 px-2 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
              tool === 'element'
                ? 'bg-[var(--accent)] text-[var(--accent-ink)] font-semibold'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <MousePointer2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>DOM Snap</span>
          </button>
          <button
            type="button"
            aria-pressed={tool === 'marquee'}
            onClick={() => setTool('marquee')}
            className={`py-1.5 px-2 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
              tool === 'marquee'
                ? 'bg-[var(--accent)] text-[var(--accent-ink)] font-semibold'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <SquareDashed className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Free Crop</span>
          </button>
        </div>

        {/* Active Selection Readout */}
        <div className="p-3 bg-[var(--bg-base)] border border-[var(--border-subtle)] space-y-2">
          <div className="text-[11px] font-mono-tech uppercase text-[var(--text-muted)]">
            Active Selection
          </div>
          {tool === 'element' ? (
            selectedElement ? (
              <div className="space-y-1">
                <div className="text-xs font-semibold text-[var(--accent)] truncate">{selectedElement.label}</div>
                <div className="font-mono-tech text-[11px] text-[var(--text-secondary)] break-all">
                  {selectedElement.selector}
                </div>
                <div className="font-mono-tech text-[11px] text-[var(--text-muted)]">
                  {selectedElement.width}×{selectedElement.height} px at ({selectedElement.x}, {selectedElement.y})
                </div>
              </div>
            ) : (
              <div className="text-xs text-[var(--text-muted)]">
                Select any highlighted section on the preview or from the list below.
              </div>
            )
          ) : clipRect ? (
            <div className="grid grid-cols-2 gap-2 font-mono-tech text-xs">
              <div>X: {clipRect.x}px</div>
              <div>Y: {clipRect.y}px</div>
              <div>W: {clipRect.width}px</div>
              <div>H: {clipRect.height}px</div>
            </div>
          ) : (
            <div className="text-xs text-[var(--text-muted)]">
              Click or drag directly on the page preview to draw a crop box.
            </div>
          )}
        </div>

        <button
          type="button"
          disabled={!canCapture || capturing}
          onClick={() => void handleTriggerCapture()}
          className="w-full py-2.5 px-4 bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-40 text-[var(--accent-ink)] text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
        >
          {capturing ? (
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          ) : (
            <Camera className="w-4 h-4" aria-hidden="true" />
          )}
          <span>{capturing ? 'Capturing High-Res Region...' : 'Capture Selected Part at High-Res'}</span>
        </button>

        {/* Detected DOM Sections list */}
        {inspection && inspection.elements.length > 0 && (
          <div className="flex-1 min-h-0 flex flex-col border-t border-[var(--border-subtle)] pt-3">
            <div className="text-[11px] font-mono-tech uppercase text-[var(--text-muted)] mb-2">
              Detected Sections ({inspection.elements.length})
            </div>
            <div className="space-y-1 overflow-y-auto max-h-72 pr-1">
              {inspection.elements.map((el) => {
                const isPicked = selectedElement?.selector === el.selector;
                return (
                  <button
                    key={el.selector}
                    type="button"
                    aria-pressed={isPicked}
                    onMouseEnter={() => setHoveredElement(el)}
                    onMouseLeave={() => setHoveredElement((prev) => (prev?.selector === el.selector ? null : prev))}
                    onFocus={() => setHoveredElement(el)}
                    onBlur={() => setHoveredElement((prev) => (prev?.selector === el.selector ? null : prev))}
                    onClick={() => {
                      setTool('element');
                      setSelectedElement(el);
                    }}
                    className={`w-full text-left px-2.5 py-1.5 border text-xs cursor-pointer transition-colors ${
                      isPicked
                        ? 'bg-[var(--bg-elevated)] border-[var(--accent)] text-[var(--text-primary)]'
                        : 'bg-[var(--bg-base)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <div className="font-medium truncate">{el.label}</div>
                    <div className="font-mono-tech text-[10px] text-[var(--text-muted)]">
                      {el.width}×{el.height}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </aside>

      {/* Right Interactive Canvas */}
      <div className="flex-1 min-w-0 canvas-drafting-grid overflow-auto p-3 sm:p-6 flex items-start justify-center">
        {!inspection ? (
          <div className="my-auto max-w-md w-full text-center bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-6 sm:p-8">
            <Crosshair className="w-8 h-8 text-[var(--accent)] mx-auto mb-3" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">No Page Loaded in Inspector</h3>
            <p className="text-xs text-[var(--text-secondary)] mt-1.5 leading-relaxed">
              Click <strong>Load Page into Region Picker</strong> to map page sections and drag custom high-resolution
              crop boxes for any part of the website.
            </p>
          </div>
        ) : (
          <div
            className="w-full max-w-full border border-[var(--border-strong)] bg-[var(--bg-surface)]"
            style={{ maxWidth: Math.min(inspection.viewportWidth, 980) }}
          >
            <div className="px-3 py-1.5 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 min-w-0 font-mono-tech text-[11px] text-[var(--text-secondary)]">
              <span className="truncate min-w-0">{inspection.pageTitle}</span>
              <span className="shrink-0">
                {inspection.viewportWidth}×{inspection.documentHeight} CSS px
              </span>
            </div>

            <div
              ref={imageWrapRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerFinish}
              onPointerCancel={handlePointerFinish}
              className={`relative w-full select-none ${tool === 'marquee' ? 'cursor-crosshair touch-none' : 'cursor-pointer'}`}
            >
              <img
                src={inspection.previewDataUrl}
                alt={`Inspection preview of ${inspection.pageTitle}`}
                draggable={false}
                onLoad={updateStageSize}
                className="block w-full h-auto"
              />

              {/* Keyboard-accessible DOM Snap overlays */}
              {tool === 'element' &&
                inspection.elements.map((el) => {
                  const isSelected = selectedElement?.selector === el.selector;
                  const isHovered = hoveredElement?.selector === el.selector;
                  const leftPct = (el.x / inspection.viewportWidth) * 100;
                  const topPct = (el.y / inspection.documentHeight) * 100;
                  const widthPct = (el.width / inspection.viewportWidth) * 100;
                  const heightPct = (el.height / inspection.documentHeight) * 100;
                  const nearTop = isNearTop(el.y);
                  const nearRight = leftPct > 60;

                  return (
                    <button
                      key={el.selector}
                      type="button"
                      aria-label={`Select ${el.label} (${el.width}×${el.height})`}
                      aria-pressed={isSelected}
                      onMouseEnter={() => setHoveredElement(el)}
                      onMouseLeave={() => setHoveredElement((prev) => (prev?.selector === el.selector ? null : prev))}
                      onFocus={() => setHoveredElement(el)}
                      onBlur={() => setHoveredElement((prev) => (prev?.selector === el.selector ? null : prev))}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedElement(el);
                      }}
                      style={{
                        left: `${leftPct}%`,
                        top: `${topPct}%`,
                        width: `${widthPct}%`,
                        height: `${heightPct}%`,
                      }}
                      className={`absolute p-0 bg-transparent transition-colors cursor-pointer ${
                        isSelected
                          ? 'border-2 border-[var(--accent)] bg-[#ff4d0026] z-20'
                          : isHovered
                            ? 'border border-[var(--accent)] bg-[#ff4d0014] z-10'
                            : 'border border-transparent hover:border-[#ff4d0080] focus-visible:border-[var(--accent)]'
                      }`}
                    >
                      {(isSelected || isHovered) && (
                        <span
                          className={`absolute ${nearTop ? 'top-1' : '-top-5'} ${
                            nearRight ? 'right-0' : 'left-0'
                          } max-w-[calc(100%-4px)] truncate px-1.5 py-0.5 bg-[var(--accent)] text-[var(--accent-ink)] font-mono-tech text-[10px] font-semibold whitespace-nowrap pointer-events-none`}
                        >
                          {el.label} ({el.width}×{el.height})
                        </span>
                      )}
                    </button>
                  );
                })}

              {/* Freehand Marquee Crop Rectangle */}
              {tool === 'marquee' && clipRect && (
                <div
                  style={{
                    left: `${(clipRect.x / inspection.viewportWidth) * 100}%`,
                    top: `${(clipRect.y / inspection.documentHeight) * 100}%`,
                    width: `${(clipRect.width / inspection.viewportWidth) * 100}%`,
                    height: `${(clipRect.height / inspection.documentHeight) * 100}%`,
                  }}
                  className="absolute border-2 border-[var(--accent)] bg-[#ff4d0022] pointer-events-none z-30"
                >
                  <span
                    className={`absolute ${
                      isNearTop(clipRect.y) ? 'top-1' : '-top-5'
                    } ${(clipRect.x / inspection.viewportWidth) * 100 > 60 ? 'right-0' : 'left-0'} max-w-[calc(100%-4px)] truncate px-1.5 py-0.5 bg-[var(--accent)] text-[var(--accent-ink)] font-mono-tech text-[10px] font-semibold whitespace-nowrap`}
                  >
                    {clipRect.width}×{clipRect.height} px
                  </span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
