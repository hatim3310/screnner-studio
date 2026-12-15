import { useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { AlertCircle, Check, Layers, Plus, RotateCw, Trash2, X } from 'lucide-react';
import type { DeviceCategory, DevicePack, DevicePreset } from '@shared/devices';
import type { CreateCustomPresetInput, Orientation } from '@shared/schemas';
import { DeviceSilhouette, resolveEffectiveDimensions } from './DeviceSilhouette';

gsap.registerPlugin(useGSAP);

interface ResponsiveMediaBarProps {
  categories: Record<DeviceCategory, string>;
  presets: DevicePreset[];
  packs: DevicePack[];
  selectedIds: string[];
  focusedDeviceId: string;
  orientation: Orientation;
  deviceOrientations?: Record<string, Orientation>;
  dprOverride: number | null;
  selectionNotice?: string | null;
  onDismissSelectionNotice?: () => void;
  onToggleDevice: (id: string) => void;
  onFocusDevice: (id: string) => void;
  onToggleDeviceOrientation?: (id: string) => void;
  onApplyPack: (deviceIds: string[]) => void;
  onCreateCustomPreset: (input: CreateCustomPresetInput) => Promise<void>;
  onDeleteCustomPreset: (id: string) => Promise<void>;
}

const CATEGORY_ORDER: Array<'all' | DeviceCategory> = [
  'all',
  'foldable',
  'mobile',
  'tablet',
  'laptop',
  'desktop',
  'tv-social',
];

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export function ResponsiveMediaBar({
  categories,
  presets,
  packs,
  selectedIds,
  focusedDeviceId,
  orientation,
  deviceOrientations,
  dprOverride,
  selectionNotice = null,
  onDismissSelectionNotice,
  onToggleDevice,
  onFocusDevice,
  onToggleDeviceOrientation,
  onApplyPack,
  onCreateCustomPreset,
  onDeleteCustomPreset,
}: ResponsiveMediaBarProps) {
  const barRef = useRef<HTMLDivElement>(null);
  const customTriggerRef = useRef<HTMLButtonElement>(null);
  const dialogPanelRef = useRef<HTMLDivElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const customSavingRef = useRef(false);

  const [activeCategory, setActiveCategory] = useState<'all' | DeviceCategory>('all');
  const [showCustomModal, setShowCustomModal] = useState(false);
  const [localSelectionNotice, setLocalSelectionNotice] = useState<string | null>(null);

  // Custom preset form state
  const [customName, setCustomName] = useState('');
  const [customCategory, setCustomCategory] = useState<DeviceCategory>('foldable');
  const [customWidth, setCustomWidth] = useState(800);
  const [customHeight, setCustomHeight] = useState(900);
  const [customDpr, setCustomDpr] = useState(3);
  const [customFoldable, setCustomFoldable] = useState(true);
  const [customFoldAxis, setCustomFoldAxis] = useState<'vertical' | 'horizontal'>('vertical');
  const [customSaving, setCustomSaving] = useState(false);
  const [customError, setCustomError] = useState<string | null>(null);
  customSavingRef.current = customSaving;

  const visiblePresets = useMemo(
    () => (activeCategory === 'all' ? presets : presets.filter((p) => p.category === activeCategory)),
    [activeCategory, presets],
  );

  const counts = useMemo(() => {
    const map: Record<string, number> = { all: presets.length };
    for (const p of presets) {
      map[p.category] = (map[p.category] ?? 0) + 1;
    }
    return map;
  }, [presets]);

  useGSAP(
    () => {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const cards = barRef.current?.querySelectorAll('.media-card');
      if (!cards || cards.length === 0) return;
      gsap.fromTo(
        Array.from(cards),
        { opacity: 0, y: 8 },
        { opacity: 1, y: 0, duration: 0.25, stagger: 0.02, ease: 'power2.out', clearProps: 'transform,opacity' },
      );
    },
    { scope: barRef, dependencies: [activeCategory] },
  );

  useGSAP(
    () => {
      if (!showCustomModal || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const panel = dialogPanelRef.current;
      if (!panel) return;
      gsap.fromTo(
        panel,
        { opacity: 0, y: 10, scale: 0.98 },
        { opacity: 1, y: 0, scale: 1, duration: 0.22, ease: 'power2.out', clearProps: 'transform,opacity' },
      );
    },
    { scope: barRef, dependencies: [showCustomModal] },
  );

  const dismissCustomModal = () => {
    setShowCustomModal(false);
    setCustomError(null);
    window.requestAnimationFrame(() => {
      customTriggerRef.current?.focus();
    });
  };

  const closeCustomModal = () => {
    if (customSavingRef.current) return;
    dismissCustomModal();
  };

  const openCustomModal = () => {
    setCustomError(null);
    setShowCustomModal(true);
  };

  useEffect(() => {
    if (!showCustomModal) return;
    nameInputRef.current?.focus();
  }, [showCustomModal]);

  useEffect(() => {
    if (!showCustomModal) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (!customSavingRef.current) {
          e.preventDefault();
          dismissCustomModal();
        }
        return;
      }

      if (e.key !== 'Tab') return;
      const panel = dialogPanelRef.current;
      if (!panel) return;

      const focusables = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (el) => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true',
      );

      if (focusables.length === 0) {
        e.preventDefault();
        panel.focus();
        return;
      }

      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const active = document.activeElement as HTMLElement | null;

      if (!active || !panel.contains(active) || active === panel) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
        return;
      }

      if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [showCustomModal]);

  useEffect(() => {
    if (selectedIds.length > 1 && localSelectionNotice) {
      setLocalSelectionNotice(null);
    }
  }, [selectedIds.length, localSelectionNotice]);

  const handleToggleSelection = (id: string, isSelected: boolean) => {
    if (isSelected && selectedIds.length === 1) {
      setLocalSelectionNotice('At least one screen must stay selected for capture.');
    } else {
      setLocalSelectionNotice(null);
    }
    onToggleDevice(id);
  };

  const handleCategoryKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % CATEGORY_ORDER.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + CATEGORY_ORDER.length) % CATEGORY_ORDER.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = CATEGORY_ORDER.length - 1;
    if (nextIdx === null) return;
    e.preventDefault();
    const nextCat = CATEGORY_ORDER[nextIdx];
    if (!nextCat) return;
    setActiveCategory(nextCat);
    const tabs = barRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    tabs?.[nextIdx]?.focus();
  };

  const handleSaveCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = customName.trim();
    if (trimmedName.length < 2 || trimmedName.length > 60) {
      setCustomError('Enter a screen name between 2 and 60 characters.');
      return;
    }
    const widthNum = Number(customWidth);
    const heightNum = Number(customHeight);
    if (!Number.isInteger(widthNum) || widthNum < 200 || widthNum > 4096) {
      setCustomError('Width must be a whole number between 200 and 4096 CSS px.');
      return;
    }
    if (!Number.isInteger(heightNum) || heightNum < 200 || heightNum > 4096) {
      setCustomError('Height must be a whole number between 200 and 4096 CSS px.');
      return;
    }

    customSavingRef.current = true;
    setCustomSaving(true);
    setCustomError(null);
    try {
      await onCreateCustomPreset({
        name: trimmedName,
        category: customCategory,
        width: widthNum,
        height: heightNum,
        dpr: Number(customDpr),
        isMobile: customCategory === 'mobile' || customCategory === 'foldable',
        hasTouch: customCategory === 'mobile' || customCategory === 'foldable' || customCategory === 'tablet',
        isFoldable: customFoldable,
        foldAxis: customFoldable ? customFoldAxis : null,
      });
      setCustomName('');
      dismissCustomModal();
    } catch (err) {
      setCustomError(err instanceof Error ? err.message : 'Unable to create custom preset.');
    } finally {
      customSavingRef.current = false;
      setCustomSaving(false);
    }
  };

  const activeNotice = selectionNotice ?? localSelectionNotice;

  return (
    <section
      ref={barRef}
      aria-label="Responsive Media & Device Matrix Bar"
      className="bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] min-w-0 max-w-full"
    >
      {/* Top category & preset pack toolbar */}
      <div className="px-3 sm:px-4 py-2 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div
          className="flex items-center gap-1 overflow-x-auto no-scrollbar min-w-0 max-w-full"
          role="tablist"
          aria-label="Media categories"
        >
          {CATEGORY_ORDER.map((cat, idx) => {
            const isActive = activeCategory === cat;
            const label = cat === 'all' ? 'All Media' : categories[cat] ?? cat;
            return (
              <button
                key={cat}
                role="tab"
                aria-selected={isActive}
                tabIndex={isActive ? 0 : -1}
                type="button"
                onClick={() => setActiveCategory(cat)}
                onKeyDown={(e) => handleCategoryKeyDown(e, idx)}
                className={`px-2.5 py-1 text-xs font-medium whitespace-nowrap cursor-pointer border transition-colors ${
                  isActive
                    ? 'bg-[var(--accent)] text-[var(--accent-ink)] border-[var(--accent)] font-semibold'
                    : 'bg-transparent text-[var(--text-secondary)] border-transparent hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                }`}
              >
                {label}{' '}
                <span className="font-mono-tech text-[10px] opacity-80">({counts[cat] ?? 0})</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
          <span className="text-[11px] font-mono-tech uppercase tracking-wider text-[var(--text-muted)] mr-1 flex items-center gap-1">
            <Layers className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Packs:</span>
          </span>
          {packs.map((pack) => (
            <button
              key={pack.id}
              type="button"
              title={pack.description}
              onClick={() => {
                setLocalSelectionNotice(null);
                onApplyPack(pack.deviceIds);
              }}
              className="px-2 py-1 text-[11px] font-mono-tech bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
            >
              {pack.name}
            </button>
          ))}
          <button
            ref={customTriggerRef}
            type="button"
            onClick={openCustomModal}
            className="px-2.5 py-1 text-[11px] font-mono-tech bg-[var(--bg-base)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--text-primary)] flex items-center gap-1 cursor-pointer transition-colors"
          >
            <Plus className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
            <span>Custom Screen</span>
          </button>
        </div>
      </div>

      {/* Non-blocking selection constraint feedback */}
      {activeNotice && (
        <div
          role="status"
          className="px-4 py-1.5 bg-[var(--bg-elevated)] border-b border-[var(--status-warn)] text-xs text-[var(--text-primary)] flex items-center justify-between gap-2"
        >
          <span>{activeNotice}</span>
          <button
            type="button"
            onClick={() => {
              setLocalSelectionNotice(null);
              onDismissSelectionNotice?.();
            }}
            className="font-mono-tech text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Horizontal Responsive Device Ribbon */}
      <div className="px-3 sm:px-4 py-2.5 flex items-stretch gap-2 overflow-x-auto min-w-0 max-w-full">
        {visiblePresets.map((preset) => {
          const isSelected = selectedIds.includes(preset.id);
          const isFocused = focusedDeviceId === preset.id;
          const hasCustomOrientation =
            deviceOrientations !== undefined && Object.hasOwn(deviceOrientations, preset.id);
          const effectiveOrientation =
            hasCustomOrientation && deviceOrientations ? deviceOrientations[preset.id]! : orientation;
          const effectiveDims = resolveEffectiveDimensions(preset, effectiveOrientation);
          const w = effectiveDims.width;
          const h = effectiveDims.height;
          const effectiveDpr = dprOverride ?? preset.defaultDpr;

          return (
            <div
              key={preset.id}
              className={`media-card group shrink-0 w-44 p-2.5 border text-left transition-colors relative flex flex-col justify-between ${
                isSelected
                  ? 'bg-[var(--bg-elevated)] border-[var(--accent)]'
                  : isFocused
                    ? 'bg-[var(--bg-elevated)] border-[var(--border-strong)]'
                    : 'bg-[var(--bg-base)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
              }`}
            >
              {/* Top sibling controls row (no nested buttons) */}
              <div className="flex items-center justify-between gap-1 mb-1.5">
                <div className="flex items-center gap-1 min-w-0">
                  {preset.isFoldable && (
                    <span className="font-mono-tech text-[9px] uppercase px-1 py-0.5 bg-[var(--bg-surface)] border border-[var(--accent)] text-[var(--accent)]">
                      FOLD
                    </span>
                  )}
                  {isFocused && (
                    <span className="font-mono-tech text-[9px] uppercase text-[var(--text-muted)] truncate">
                      Active
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => onToggleDeviceOrientation?.(preset.id)}
                    aria-label={`Switch ${preset.shortName} orientation to ${
                      effectiveOrientation === 'portrait' ? 'landscape' : 'portrait'
                    }`}
                    title={`Screen orientation: ${effectiveOrientation}${
                      hasCustomOrientation ? ' (custom)' : ''
                    }`}
                    className={`px-1 py-0.5 text-[10px] font-mono-tech border cursor-pointer transition-colors flex items-center gap-0.5 ${
                      hasCustomOrientation
                        ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--bg-surface)] font-semibold'
                        : 'border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] bg-[var(--bg-surface)]'
                    }`}
                  >
                    <RotateCw className="w-2.5 h-2.5" aria-hidden="true" />
                    <span>{effectiveOrientation === 'landscape' ? 'L' : 'P'}</span>
                  </button>

                  {preset.isCustom && (
                    <button
                      type="button"
                      title="Delete custom screen"
                      aria-label={`Delete custom screen ${preset.shortName}`}
                      onClick={() => void onDeleteCustomPreset(preset.id)}
                      className="p-0.5 text-[var(--text-muted)] hover:text-[var(--status-danger)] cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" aria-hidden="true" />
                    </button>
                  )}

                  <button
                    type="button"
                    aria-pressed={isSelected}
                    aria-label={`${isSelected ? 'Deselect' : 'Select'} ${preset.shortName} for capture`}
                    onClick={() => handleToggleSelection(preset.id, isSelected)}
                    className={`w-5 h-5 border flex items-center justify-center cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--accent-ink)]'
                        : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-transparent hover:border-[var(--accent)]'
                    }`}
                  >
                    <Check className="w-3 h-3 stroke-[3]" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* Preview focus button (sibling to selection/orientation/delete buttons) */}
              <button
                type="button"
                onClick={() => onFocusDevice(preset.id)}
                aria-label={`Preview ${preset.shortName} (${w}×${h})`}
                className="w-full text-left cursor-pointer"
              >
                <div className="text-[var(--text-secondary)] mb-1.5">
                  <DeviceSilhouette
                    preset={preset}
                    orientation={effectiveOrientation}
                    active={isFocused || isSelected}
                    className="w-6 h-6"
                  />
                </div>
                <div className="text-xs font-semibold text-[var(--text-primary)] truncate" title={preset.name}>
                  {preset.shortName}
                </div>
                <div className="font-mono-tech text-[11px] text-[var(--text-secondary)] mt-0.5">
                  {w}×{h}{' '}
                  <span className="text-[var(--text-muted)]">@{effectiveDpr}x</span>
                </div>
                <div className="font-mono-tech text-[10px] text-[var(--text-muted)] truncate mt-0.5">
                  {Math.round(w * effectiveDpr)}×{Math.round(h * effectiveDpr)} px
                </div>
              </button>
            </div>
          );
        })}
      </div>

      {/* Custom Screen Modal */}
      {showCustomModal && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="custom-screen-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !customSaving) {
              closeCustomModal();
            }
          }}
        >
          <div
            ref={dialogPanelRef}
            tabIndex={-1}
            className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-[var(--bg-surface)] border border-[var(--border-strong)] p-6 focus:outline-none"
          >
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-[var(--border-subtle)]">
              <h2 id="custom-screen-title" className="text-sm font-semibold uppercase tracking-wider font-mono-tech">
                Create Custom Media Screen
              </h2>
              <button
                type="button"
                onClick={closeCustomModal}
                disabled={customSaving}
                aria-label="Close custom screen dialog"
                className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSaveCustom} noValidate className="space-y-4">
              <div>
                <label
                  htmlFor="custom-screen-name"
                  className="block text-xs font-mono-tech uppercase text-[var(--text-secondary)] mb-1"
                >
                  Screen Name
                </label>
                <input
                  ref={nameInputRef}
                  id="custom-screen-name"
                  type="text"
                  required
                  minLength={2}
                  maxLength={60}
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  placeholder="e.g. iPhone Fold Pro Max"
                  className="w-full px-3 py-2 bg-[var(--bg-base)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="custom-screen-width"
                    className="block text-xs font-mono-tech uppercase text-[var(--text-secondary)] mb-1"
                  >
                    Width (CSS px)
                  </label>
                  <input
                    id="custom-screen-width"
                    type="number"
                    min={200}
                    max={4096}
                    value={customWidth}
                    onChange={(e) => setCustomWidth(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-[var(--bg-base)] border border-[var(--border-strong)] text-sm font-mono-tech"
                  />
                </div>
                <div>
                  <label
                    htmlFor="custom-screen-height"
                    className="block text-xs font-mono-tech uppercase text-[var(--text-secondary)] mb-1"
                  >
                    Height (CSS px)
                  </label>
                  <input
                    id="custom-screen-height"
                    type="number"
                    min={200}
                    max={4096}
                    value={customHeight}
                    onChange={(e) => setCustomHeight(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-[var(--bg-base)] border border-[var(--border-strong)] text-sm font-mono-tech"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="custom-screen-category"
                    className="block text-xs font-mono-tech uppercase text-[var(--text-secondary)] mb-1"
                  >
                    Category
                  </label>
                  <select
                    id="custom-screen-category"
                    value={customCategory}
                    onChange={(e) => setCustomCategory(e.target.value as DeviceCategory)}
                    className="w-full px-3 py-2 bg-[var(--bg-base)] border border-[var(--border-strong)] text-sm"
                  >
                    <option value="foldable">Foldables</option>
                    <option value="mobile">Smartphones</option>
                    <option value="tablet">Tablets</option>
                    <option value="laptop">Laptops</option>
                    <option value="desktop">Desktops &amp; 4K</option>
                    <option value="tv-social">TV &amp; Social</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="custom-screen-dpr"
                    className="block text-xs font-mono-tech uppercase text-[var(--text-secondary)] mb-1"
                  >
                    Resolution DPR
                  </label>
                  <select
                    id="custom-screen-dpr"
                    value={customDpr}
                    onChange={(e) => setCustomDpr(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-[var(--bg-base)] border border-[var(--border-strong)] text-sm font-mono-tech"
                  >
                    <option value={1}>1x Standard</option>
                    <option value={2}>2x Retina</option>
                    <option value={3}>3x Ultra-HD</option>
                    <option value={4}>4x Master</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 p-3 bg-[var(--bg-base)] border border-[var(--border-subtle)]">
                <label
                  htmlFor="custom-screen-foldable"
                  className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer"
                >
                  <input
                    id="custom-screen-foldable"
                    type="checkbox"
                    checked={customFoldable}
                    onChange={(e) => setCustomFoldable(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  <span>Foldable display crease indicator</span>
                </label>
                {customFoldable && (
                  <div className="flex items-center gap-1.5">
                    <label htmlFor="custom-screen-fold-axis" className="sr-only">
                      Fold hinge direction
                    </label>
                    <select
                      id="custom-screen-fold-axis"
                      value={customFoldAxis}
                      onChange={(e) => setCustomFoldAxis(e.target.value as 'vertical' | 'horizontal')}
                      className="px-2 py-1 bg-[var(--bg-surface)] border border-[var(--border-strong)] text-xs font-mono-tech"
                    >
                      <option value="vertical">Vertical Hinge</option>
                      <option value="horizontal">Horizontal Hinge</option>
                    </select>
                  </div>
                )}
              </div>

              {customError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 p-2.5 bg-[var(--bg-elevated)] border border-[var(--status-danger)] text-xs text-[var(--text-primary)]"
                >
                  <AlertCircle className="w-4 h-4 text-[var(--status-danger)] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{customError}</span>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={closeCustomModal}
                  disabled={customSaving}
                  className="px-4 py-2 text-xs border border-[var(--border-strong)] text-[var(--text-secondary)] cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={customSaving}
                  aria-busy={customSaving}
                  className="px-4 py-2 text-xs font-semibold bg-[var(--accent)] text-[var(--accent-ink)] cursor-pointer disabled:opacity-50"
                >
                  {customSaving ? 'Saving...' : 'Save Screen'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
