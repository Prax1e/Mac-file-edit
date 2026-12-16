import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  CircleDashed,
  FileText,
  Film,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { CropModal } from './components/CropModal';
import { MenuBarPopover } from './components/MenuBarPopover';
import { PWAInstallButton } from './components/PWAInstallButton';
import { VideoEditorModal } from './components/VideoEditorModal';
import {
  RadialWheel,
  WheelHitResult,
  WHEEL_OUTER_R,
  computeWheelHit,
  getSectorsForCategory,
} from './components/RadialWheel';
import {
  ConversionJob,
  DesktopFileItem,
  RadialSector,
  RadialSubOption,
} from './types';
import {
  convertImageFormat,
  convertTextFile,
  convertVideoFile,
  detectFileCategory,
  getFileExtension,
  stripExtension,
} from './utils/converter';

export default function App() {
  const desktopRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [files, setFiles] = useState<DesktopFileItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [jobs, setJobs] = useState<ConversionJob[]>([]);
  const [menuBarOpen, setMenuBarOpen] = useState(false);

  // Release active modifiers automatically when app is backgrounded
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) {
        setOptionHeld(false);
        setDraggingId(null);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // Option (Alt) key state + clickable Option Lock toggle
  const [optionHeld, setOptionHeld] = useState(false);
  const [optionLocked, setOptionLocked] = useState(false);
  const isOptionActive = optionHeld || optionLocked;

  // Dragging state
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });
  const [cursorPos, setCursorPos] = useState({ x: 0, y: 0 });
  const [wheelState, setWheelState] = useState<{
    open: boolean;
    anchorX: number;
    anchorY: number;
    item: DesktopFileItem | null;
  }>({ open: false, anchorX: 0, anchorY: 0, item: null });

  const latestHitRef = useRef<WheelHitResult>({ sector: null, sectorIndex: -1, subOption: null });
  const stickyIndexRef = useRef<number>(-1);

  // Modal Studio state
  const [cropTarget, setCropTarget] = useState<{ item: DesktopFileItem; file: File } | null>(null);
  const [videoTarget, setVideoTarget] = useState<{ item: DesktopFileItem; file: File } | null>(null);

  // External Finder drag-over
  const [isExternalDrag, setIsExternalDrag] = useState(false);

  // Subtle status toast on desktop output creation
  const [toast, setToast] = useState<string | null>(null);
  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 2600);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Alt' || e.altKey) setOptionHeld(true);
      if (e.key === 'Escape') {
        setWheelState((prev) => ({ ...prev, open: false, item: null }));
        setDraggingId(null);
        setMenuBarOpen(false);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Alt' || !e.altKey) setOptionHeld(false);
    };
    const onBlur = () => setOptionHeld(false);

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  // Open/close radial wheel seamlessly when dragging AND Option becomes active
  useEffect(() => {
    if (draggingId && isOptionActive && !wheelState.open) {
      const item = files.find((f) => f.id === draggingId) || null;
      if (item) {
        stickyIndexRef.current = -1;
        setWheelState({
          open: true,
          anchorX: cursorPos.x,
          anchorY: cursorPos.y,
          item,
        });
      }
    } else if (draggingId && !isOptionActive && wheelState.open) {
      setWheelState((prev) => ({ ...prev, open: false, item: null }));
    }
  }, [draggingId, isOptionActive, wheelState.open, files, cursorPos]);

  const resolveFile = useCallback(async (item: DesktopFileItem): Promise<File> => {
    if (item.file) return item.file;
    if (item.loader) {
      const loaded = await item.loader();
      setFiles((prev) =>
        prev.map((f) => (f.id === item.id ? { ...f, file: loaded, sizeBytes: loaded.size } : f))
      );
      return loaded;
    }
    throw new Error('File unavailable');
  }, []);

  const spawnResultOnDesktop = useCallback(
    (sourceItem: DesktopFileItem, blob: Blob, targetName: string, previewUrl?: string) => {
      const outExt = getFileExtension(targetName);
      const outFile = new File([blob], targetName, { type: blob.type });
      const category = detectFileCategory({ name: targetName, type: blob.type });

      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const nextX = Math.min(vw - 260, sourceItem.x + 124);
      const nextY = Math.min(vh - 140, sourceItem.y);

      const newId = `out-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
      const newItem: DesktopFileItem = {
        id: newId,
        name: targetName,
        ext: outExt,
        category,
        sizeBytes: blob.size,
        x: nextX,
        y: nextY,
        previewUrl: previewUrl || (category === 'image' ? URL.createObjectURL(blob) : undefined),
        file: outFile,
      };

      setFiles((prev) => [...prev, newItem]);
      setSelectedId(newId);

      const url = previewUrl || URL.createObjectURL(blob);
      const job: ConversionJob = {
        id: `job-${Date.now()}`,
        sourceName: sourceItem.name,
        targetName,
        sourceExt: sourceItem.ext,
        targetExt: outExt,
        sourceSize: sourceItem.sizeBytes,
        targetSize: blob.size,
        status: 'completed',
        progress: 100,
        outputUrl: url,
        createdAt: Date.now(),
      };
      setJobs((prev) => [job, ...prev]);
      showToast(`Created ${targetName}`);
    },
    [showToast]
  );

  const executeWheelAction = useCallback(
    async (
      item: DesktopFileItem,
      sector: RadialSector,
      subOption: RadialSubOption | null
    ) => {
      const realFile = await resolveFile(item);

      // Direct studio modals
      if (sector.directAction === 'edit') {
        if (item.category === 'image') {
          setCropTarget({ item, file: realFile });
        } else if (item.category === 'video') {
          setVideoTarget({ item, file: realFile });
        } else {
          showToast('Edit works on image and video files');
        }
        return;
      }

      if (sector.directAction === 'duplicate') {
        const copyName = `${stripExtension(item.name)} copy.${item.ext}`;
        spawnResultOnDesktop(item, realFile, copyName, item.previewUrl);
        return;
      }

      const chosenSub = subOption || sector.subOptions?.[0] || null;
      if (!chosenSub) return;

      if (chosenSub.actionType === 'convert' && chosenSub.payload) {
        const targetExt = chosenSub.payload;
        if (item.category === 'image') {
          const res = await convertImageFormat(realFile, targetExt, 0.92);
          spawnResultOnDesktop(item, res.blob, res.targetName, res.previewUrl);
        } else if (item.category === 'video') {
          showToast(`Converting ${item.name} → ${targetExt.toUpperCase()}...`);
          const res = await convertVideoFile(realFile, targetExt);
          spawnResultOnDesktop(item, res.blob, res.targetName);
        } else {
          const res = await convertTextFile(realFile, targetExt);
          spawnResultOnDesktop(item, res.blob, res.targetName);
        }
        return;
      }

      if (chosenSub.actionType === 'compress' && chosenSub.payload) {
        if (item.category === 'image') {
          const q = parseFloat(chosenSub.payload);
          const res = await convertImageFormat(realFile, 'jpg', q);
          const compName = `${stripExtension(item.name)} compressed.jpg`;
          spawnResultOnDesktop(item, res.blob, compName, res.previewUrl);
        } else {
          showToast('Compression applied for images');
        }
      }
    },
    [resolveFile, spawnResultOnDesktop, showToast]
  );

  const releaseHandledRef = useRef(false);

  const finalizeDragRelease = useCallback(
    async (clientX: number, clientY: number) => {
      if (!draggingId || releaseHandledRef.current) return;
      releaseHandledRef.current = true;

      const activeItem = wheelState.item || files.find((f) => f.id === draggingId) || null;
      const wasWheelOpen = wheelState.open;
      const { anchorX, anchorY } = wheelState;
      const cachedHit = latestHitRef.current;

      setDraggingId(null);
      setWheelState({ open: false, anchorX: 0, anchorY: 0, item: null });

      if (wasWheelOpen && activeItem) {
        const pad = 215;
        const clampedX = Math.max(pad, Math.min(window.innerWidth - pad, anchorX));
        const clampedY = Math.max(pad, Math.min(window.innerHeight - pad, anchorY));
        const sectors = getSectorsForCategory(activeItem.category, activeItem.ext);
        const computedHit = computeWheelHit(
          clampedX,
          clampedY,
          clientX,
          clientY,
          sectors,
          stickyIndexRef.current
        );
        const finalHit = computedHit.sector ? computedHit : cachedHit;
        if (finalHit.sector) {
          await executeWheelAction(activeItem, finalHit.sector, finalHit.subOption);
        }
      }
    },
    [draggingId, wheelState, files, executeWheelAction]
  );

  useEffect(() => {
    if (!draggingId) return;
    const onWindowPointerMove = (e: PointerEvent) => {
      setCursorPos({ x: e.clientX, y: e.clientY });
      if (!wheelState.open) {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const nx = Math.max(16, Math.min(vw - 110, e.clientX - dragOffset.x));
        const ny = Math.max(40, Math.min(vh - 110, e.clientY - dragOffset.y));
        setFiles((prev) => prev.map((f) => (f.id === draggingId ? { ...f, x: nx, y: ny } : f)));
      }
    };
    const onWindowPointerUp = (e: PointerEvent) => {
      finalizeDragRelease(e.clientX, e.clientY);
    };
    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerUp);
    return () => {
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp);
    };
  }, [draggingId, wheelState.open, dragOffset.x, dragOffset.y, finalizeDragRelease]);

  const handleFilePointerDown = (e: React.PointerEvent, item: DesktopFileItem) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    releaseHandledRef.current = false;
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // fallback handled by window pointerup listener
    }

    setSelectedId(item.id);
    setDraggingId(item.id);
    setDragOffset({ x: e.clientX - item.x, y: e.clientY - item.y });
    setCursorPos({ x: e.clientX, y: e.clientY });

    if (e.altKey || optionLocked) {
      stickyIndexRef.current = -1;
      latestHitRef.current = { sector: null, sectorIndex: -1, subOption: null };
      setWheelState({
        open: true,
        anchorX: e.clientX,
        anchorY: e.clientY,
        item,
      });
    }
  };

  const handleFilePointerMove = (e: React.PointerEvent) => {
    if (!draggingId) return;
    setCursorPos({ x: e.clientX, y: e.clientY });

    if (!wheelState.open) {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const nx = Math.max(16, Math.min(vw - 110, e.clientX - dragOffset.x));
      const ny = Math.max(44, Math.min(vh - 110, e.clientY - dragOffset.y));
      setFiles((prev) => prev.map((f) => (f.id === draggingId ? { ...f, x: nx, y: ny } : f)));
    }
  };

  const handleFilePointerUp = async (e: React.PointerEvent) => {
    await finalizeDragRelease(e.clientX, e.clientY);
  };

  const handleAddLocalFiles = useCallback(
    (fileList: FileList) => {
      const added: DesktopFileItem[] = Array.from(fileList).map((f, idx) => {
        const ext = getFileExtension(f.name) || 'file';
        const category = detectFileCategory(f);
        return {
          id: `local-${Date.now()}-${idx}`,
          name: f.name,
          ext,
          category,
          sizeBytes: f.size,
          x: 64 + (idx % 5) * 124,
          y: 88 + Math.floor(idx / 5) * 124,
          previewUrl: category === 'image' ? URL.createObjectURL(f) : undefined,
          file: f,
        };
      });
      if (added.length > 0) {
        setFiles((prev) => [...prev, ...added]);
        setSelectedId(added[0].id);
        showToast(`Added ${added.length} file${added.length > 1 ? 's' : ''}`);
      }
    },
    [showToast]
  );

  const downloadJob = useCallback((job: ConversionJob) => {
    if (!job.outputUrl) return;
    const a = document.createElement('a');
    a.href = job.outputUrl;
    a.download = job.targetName;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }, []);

  const downloadFileItem = useCallback(
    async (item: DesktopFileItem) => {
      const f = await resolveFile(item);
      const url = URL.createObjectURL(f);
      const a = document.createElement('a');
      a.href = url;
      a.download = item.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    [resolveFile]
  );

  return (
    <div
      ref={desktopRef}
      onClick={() => {
        setSelectedId(null);
        setMenuBarOpen(false);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setIsExternalDrag(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setIsExternalDrag(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsExternalDrag(false);
        if (e.dataTransfer.files?.length > 0) {
          handleAddLocalFiles(e.dataTransfer.files);
        }
      }}
      className="relative w-screen h-screen overflow-hidden select-none bg-gradient-to-b from-[#0b111e] via-[#0e1729] to-[#080d17]"
    >
      {/* Minimal Orbit Header */}
      <header
        onClick={(e) => e.stopPropagation()}
        className="relative z-40 h-11 px-4 bg-slate-950/50 backdrop-blur-xl border-b border-white/10 text-white text-xs flex items-center justify-between"
      >
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 font-semibold tracking-tight">
            <CircleDashed className="w-4 h-4 text-[#1a6ef5]" />
            <span>Orbit</span>
          </div>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/18 text-white/90 transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Files
          </button>
          {files.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setFiles([]);
                setSelectedId(null);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/8 hover:bg-white/15 text-white/70 hover:text-white transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear
            </button>
          )}
        </div>

        <div className="flex items-center gap-2.5">
          <PWAInstallButton />
          <button
            type="button"
            onClick={() => setMenuBarOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
              menuBarOpen ? 'bg-white/25 text-white' : 'bg-white/10 hover:bg-white/18 text-white/95'
            }`}
            title="Recent Exports"
          >
            <span>Exports</span>
            {jobs.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-[#1a6ef5] font-mono text-[10px] tabular-nums">
                {jobs.length}
              </span>
            )}
          </button>
        </div>
      </header>

      {/* Menu Bar Popover */}
      <MenuBarPopover
        open={menuBarOpen}
        onClose={() => setMenuBarOpen(false)}
        jobs={jobs}
        onAddFiles={handleAddLocalFiles}
        onDownloadJob={downloadJob}
        onClearJobs={() => setJobs([])}
      />

      {/* Empty Dropzone State */}
      {files.length === 0 && (
        <div
          onClick={(e) => {
            e.stopPropagation();
            fileInputRef.current?.click();
          }}
          className="absolute inset-0 top-11 flex items-center justify-center p-6 pointer-events-auto cursor-pointer"
        >
          <div className="w-full max-w-md rounded-3xl border border-dashed border-white/20 bg-white/[0.03] hover:bg-white/[0.05] transition-colors px-8 py-12 flex flex-col items-center text-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-[#1a6ef5]/20 border border-[#1a6ef5]/40 flex items-center justify-center">
              <Upload className="w-5 h-5 text-blue-400" />
            </div>
            <p className="text-sm font-semibold text-white">Drop files here to convert or edit</p>
            <p className="text-xs text-white/60 leading-relaxed max-w-xs">
              Grab any dropped file and hold <span className="text-white/90 font-medium">⌥ Option</span> for the radial wheel. Double-click any output to save.
            </p>
          </div>
        </div>
      )}

      {/* Hidden File Input */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) {
            handleAddLocalFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {/* Desktop File Icons */}
      {files.map((item) => {
        const isSelected = selectedId === item.id;
        const isDragging = draggingId === item.id;

        return (
          <div
            key={item.id}
            draggable={false}
            onDragStart={(e) => e.preventDefault()}
            onPointerDown={(e) => handleFilePointerDown(e, item)}
            onPointerMove={handleFilePointerMove}
            onPointerUp={handleFilePointerUp}
            onDoubleClick={(e) => {
              e.stopPropagation();
              downloadFileItem(item);
            }}
            onClick={(e) => {
              e.stopPropagation();
              setSelectedId(item.id);
            }}
            style={{
              transform: `translate3d(${item.x}px, ${item.y}px, 0)`,
            }}
            className={`absolute top-0 left-0 w-[96px] flex flex-col items-center gap-1.5 cursor-grab active:cursor-grabbing touch-none ${
              isDragging ? 'z-30 opacity-90' : isSelected ? 'z-20' : 'z-10'
            }`}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.82 }}
              animate={{ opacity: 1, scale: isDragging ? 1.05 : 1 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="flex flex-col items-center gap-1.5 w-full"
            >
              {/* Thumbnail or File Sheet */}
              <div
                className={`w-[78px] h-[64px] rounded-md overflow-hidden flex items-center justify-center transition-all ${
                  isSelected
                    ? 'ring-2 ring-white/90 bg-white/15 shadow-xl'
                    : 'ring-1 ring-white/30 bg-white/10 shadow-md'
                }`}
              >
                {item.previewUrl ? (
                  <img
                    src={item.previewUrl}
                    alt={item.name}
                    draggable={false}
                    className="w-full h-full object-cover pointer-events-none select-none"
                  />
                ) : item.category === 'video' ? (
                <div className="w-full h-full bg-slate-900/70 flex items-center justify-center">
                  <Film className="w-6 h-6 text-white/90" />
                </div>
              ) : (
                <div className="w-[52px] h-[60px] bg-white rounded-sm shadow-sm flex flex-col items-center justify-center px-1">
                  <FileText className="w-5 h-5 text-slate-500" />
                  <span className="mt-1 font-mono text-[9px] font-bold uppercase text-slate-600">
                    {item.ext}
                  </span>
                </div>
              )}
            </div>

            {/* Finder File Name Label */}
              <span
                className={`px-2 py-0.5 rounded text-[11px] font-medium text-white text-center leading-tight max-w-[104px] truncate ${
                  isSelected
                    ? 'bg-[#1a6ef5] shadow-sm'
                    : 'drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]'
                }`}
              >
                {item.name}
              </span>
            </motion.div>
          </div>
        );
      })}

      {/* Bottom-Left Subtle Hint */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="fixed bottom-4 left-4 z-30 flex items-center gap-2"
      >
        <span className="hidden sm:inline-block px-3 py-1.5 rounded-xl bg-slate-950/55 backdrop-blur-md border border-white/15 text-white/80 text-xs">
          Grab any file + hold ⌥ Option for wheel · Double-click to save
        </span>
      </div>

      {/* Bottom-Right Mac Option Keycap Indicator (clickable toggle too) */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOptionLocked((v) => !v);
        }}
        title="Hold Option (Alt) on keyboard, or click to lock Option mode"
        className={`fixed bottom-4 right-5 z-30 w-[84px] h-[72px] rounded-xl border flex flex-col justify-between p-2.5 text-white transition-all cursor-pointer ${
          isOptionActive
            ? 'bg-[#111827] border-blue-400 shadow-[0_0_0_2px_rgba(59,130,246,0.5),0_12px_28px_rgba(0,0,0,0.45)] translate-y-0.5'
            : 'bg-[#181b20]/90 border-white/20 shadow-[0_10px_28px_rgba(0,0,0,0.4)] hover:bg-[#1f242c]'
        }`}
      >
        <span className="self-end text-sm font-medium text-white/90 leading-none">⌥</span>
        <span className="self-start text-xs font-medium text-white/90 leading-none">
          {optionLocked ? 'locked' : 'option'}
        </span>
      </button>

      {/* Toast Notification */}
      {toast && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-50 px-4 py-1.5 rounded-full bg-slate-950/85 backdrop-blur-md border border-white/20 text-white text-xs font-medium shadow-xl">
          {toast}
        </div>
      )}

      {/* External Finder Drag Cue */}
      {isExternalDrag && (
        <div className="fixed inset-8 top-14 z-40 rounded-2xl border-2 border-dashed border-blue-400/70 bg-slate-950/45 backdrop-blur-sm flex items-center justify-center pointer-events-none">
          <p className="text-base font-semibold text-white drop-shadow">
            Drop files into Orbit
          </p>
        </div>
      )}

      {/* Cursor-Centered 8-Sector Radial Wheel */}
      <RadialWheel
        visible={wheelState.open}
        anchorX={wheelState.anchorX}
        anchorY={wheelState.anchorY}
        cursorX={cursorPos.x}
        cursorY={cursorPos.y}
        category={wheelState.item?.category || 'image'}
        sourceExt={wheelState.item?.ext || 'heic'}
        onHitChange={(hit) => {
          latestHitRef.current = hit;
          const pad = 215;
          const clampedX = Math.max(pad, Math.min(window.innerWidth - pad, wheelState.anchorX));
          const clampedY = Math.max(pad, Math.min(window.innerHeight - pad, wheelState.anchorY));
          const dx = cursorPos.x - clampedX;
          const dy = cursorPos.y - clampedY;
          if (!hit.subOption && Math.hypot(dx, dy) <= WHEEL_OUTER_R + 8) {
            stickyIndexRef.current = hit.sectorIndex;
          }
        }}
      />

      {/* Edit Studio Modal */}
      <CropModal
        item={cropTarget?.item || null}
        file={cropTarget?.file || null}
        onClose={() => setCropTarget(null)}
        onComplete={(blob, targetName, previewUrl) => {
          if (cropTarget) {
            spawnResultOnDesktop(cropTarget.item, blob, targetName, previewUrl);
          }
          setCropTarget(null);
        }}
      />

      {/* Video Editor Studio Modal */}
      <VideoEditorModal
        item={videoTarget?.item || null}
        file={videoTarget?.file || null}
        onClose={() => setVideoTarget(null)}
        onComplete={(blob, targetName) => {
          if (videoTarget) {
            spawnResultOnDesktop(videoTarget.item, blob, targetName, videoTarget.item.previewUrl);
          }
          setVideoTarget(null);
        }}
      />
    </div>
  );
}
