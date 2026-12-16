import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  Crop,
  Eraser,
  FlipHorizontal,
  FlipVertical,
  Image as ImageIcon,
  PenTool,
  RotateCcw,
  RotateCw,
  Square,
  X,
} from 'lucide-react';
import { DesktopFileItem } from '../types';
import { getFileExtension, loadImageFromFile, stripExtension } from '../utils/converter';

interface CropModalProps {
  item: DesktopFileItem | null;
  file: File | null;
  onClose: () => void;
  onComplete: (blob: Blob, targetName: string, previewUrl: string) => void;
}

type AspectRatioKey = 'Free' | '1:1' | '3:2' | '4:3' | '16:9';
type EditTab = 'crop' | 'annotate' | 'background';
type AnnotateTool = 'pen' | 'arrow' | 'rect';
type CanvasRatio = 'Fit' | '1:1' | '16:9' | '4:5' | '9:16';

interface DrawStroke {
  tool: AnnotateTool;
  color: string;
  points: { x: number; y: number }[];
}

interface GradientPreset {
  id: string;
  name: string;
  from: string;
  via?: string;
  to: string;
}

const ASPECT_RATIOS: { key: AspectRatioKey; value: number | null }[] = [
  { key: 'Free', value: null },
  { key: '1:1', value: 1 },
  { key: '3:2', value: 3 / 2 },
  { key: '4:3', value: 4 / 3 },
  { key: '16:9', value: 16 / 9 },
];

const ANNOTATE_COLORS = ['#ef4444', '#3b82f6', '#facc15', '#22c55e', '#ffffff'];

const GRADIENT_PRESETS: GradientPreset[] = [
  { id: 'sunset', name: 'Sunset', from: '#ff3b82', via: '#ff7b3b', to: '#ffbe0b' },
  { id: 'dusk', name: 'Dusk', from: '#ff2e93', via: '#9333ea', to: '#4f46e5' },
  { id: 'lavender', name: 'Lavender', from: '#c4b5fd', to: '#a5b4fc' },
  { id: 'peach', name: 'Peach', from: '#fda4af', to: '#fed7aa' },
  { id: 'mint', name: 'Mint', from: '#86efac', to: '#5eead4' },
  { id: 'rose', name: 'Rose', from: '#f9a8d4', to: '#f472b6' },
  { id: 'ocean', name: 'Ocean', from: '#0ea5e9', to: '#2563eb' },
  { id: 'sky', name: 'Sky', from: '#60a5fa', to: '#93c5fd' },
  { id: 'ice', name: 'Ice', from: '#bae6fd', to: '#e0f2fe' },
  { id: 'lagoon', name: 'Lagoon', from: '#2dd4bf', to: '#0284c7' },
  { id: 'aurora', name: 'Aurora', from: '#34d399', via: '#3b82f6', to: '#8b5cf6' },
  { id: 'sand', name: 'Sand', from: '#fde68a', to: '#fca5a5' },
  { id: 'cobalt', name: 'Cobalt', from: '#1d4ed8', to: '#0f172a' },
  { id: 'slate', name: 'Slate', from: '#64748b', to: '#334155' },
  { id: 'amber', name: 'Amber', from: '#f59e0b', to: '#b45309' },
  { id: 'plum', name: 'Plum', from: '#7e22ce', to: '#1e1b4b' },
  { id: 'silver', name: 'Silver', from: '#e2e8f0', to: '#94a3b8' },
  { id: 'midnight', name: 'Midnight', from: '#0f172a', to: '#020617' },
];

const SOLID_PRESETS = ['#ffffff', '#e2e8f0', '#1e293b', '#38bdf8'];
const CANVAS_RATIOS: CanvasRatio[] = ['Fit', '1:1', '16:9', '4:5', '9:16'];

export const CropModal: React.FC<CropModalProps> = ({ item, file, onClose, onComplete }) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const annotateCanvasRef = useRef<HTMLCanvasElement>(null);

  const [rawImgEl, setRawImgEl] = useState<HTMLImageElement | null>(null);
  const [transformedCanvas, setTransformedCanvas] = useState<HTMLCanvasElement | null>(null);
  const [imgSrc, setImgSrc] = useState<string>('');

  const [activeTab, setActiveTab] = useState<EditTab>('crop');
  const [ratio, setRatio] = useState<AspectRatioKey>('Free');
  const [angleDeg, setAngleDeg] = useState(0);

  // Transform & Background Removal
  const [quarterTurns, setQuarterTurns] = useState(0);
  const [flipH, setFlipH] = useState(false);
  const [flipV, setFlipV] = useState(false);
  const [scaleHalf, setScaleHalf] = useState(false);
  const [removeBg, setRemoveBg] = useState(false);

  // Annotate state
  const [annotateTool, setAnnotateTool] = useState<AnnotateTool>('pen');
  const [annotateColor, setAnnotateColor] = useState('#ef4444');
  const [strokes, setStrokes] = useState<DrawStroke[]>([]);
  const [activeStroke, setActiveStroke] = useState<DrawStroke | null>(null);

  // Background / Backdrop state
  const [bgEnabled, setBgEnabled] = useState(false);
  const [bgMode, setBgMode] = useState<'gradient' | 'solid'>('gradient');
  const [selectedGradient, setSelectedGradient] = useState<GradientPreset>(GRADIENT_PRESETS[0]);
  const [solidColor, setSolidColor] = useState('#ffffff');
  const [canvasRatio, setCanvasRatio] = useState<CanvasRatio>('Fit');
  const [space, setSpace] = useState(96);
  const [corners, setCorners] = useState(16);
  const [shadow, setShadow] = useState(22);
  const [copiedNotice, setCopiedNotice] = useState(false);

  // Normalized crop rectangle [0..1]
  const [crop, setCrop] = useState({ x: 0.08, y: 0.08, w: 0.84, h: 0.84 });
  const [dragMode, setDragMode] = useState<null | 'move' | 'nw' | 'ne' | 'sw' | 'se'>(null);
  const dragStartRef = useRef({ mx: 0, my: 0, crop: { x: 0, y: 0, w: 1, h: 1 } });

  useEffect(() => {
    if (!file) return;
    let mounted = true;
    loadImageFromFile(file).then((img) => {
      if (!mounted) return;
      setRawImgEl(img);
      setActiveTab('crop');
      setCrop({ x: 0.08, y: 0.08, w: 0.84, h: 0.84 });
      setAngleDeg(0);
      setRatio('Free');
      setQuarterTurns(0);
      setFlipH(false);
      setFlipV(false);
      setScaleHalf(false);
      setRemoveBg(false);
      setStrokes([]);
      setActiveStroke(null);
      setBgEnabled(false);
      setBgMode('gradient');
      setSelectedGradient(GRADIENT_PRESETS[0]);
      setSolidColor('#ffffff');
      setCanvasRatio('Fit');
      setSpace(96);
      setCorners(16);
      setShadow(22);
      setCopiedNotice(false);
    });
    return () => {
      mounted = false;
    };
  }, [file]);

  // Bake Rotate 90° / Flip / Remove BG into an offscreen canvas so crop & annotations stay 1:1
  useEffect(() => {
    if (!rawImgEl) return;
    const srcW = rawImgEl.naturalWidth || 2400;
    const srcH = rawImgEl.naturalHeight || 1800;
    const swap = quarterTurns % 2 === 1;
    const c = document.createElement('canvas');
    c.width = swap ? srcH : srcW;
    c.height = swap ? srcW : srcH;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.save();
    ctx.translate(c.width / 2, c.height / 2);
    ctx.rotate((quarterTurns * Math.PI) / 2);
    ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
    ctx.drawImage(rawImgEl, -srcW / 2, -srcH / 2, srcW, srcH);
    ctx.restore();

    if (removeBg) {
      const imgData = ctx.getImageData(0, 0, c.width, c.height);
      const data = imgData.data;
      const r0 = data[0];
      const g0 = data[1];
      const b0 = data[2];
      for (let i = 0; i < data.length; i += 4) {
        const dr = data[i] - r0;
        const dg = data[i + 1] - g0;
        const db = data[i + 2] - b0;
        const dist = Math.sqrt(dr * dr + dg * dg + db * db);
        if (dist < 78) {
          data[i + 3] = 0;
        } else if (dist < 115) {
          data[i + 3] = Math.round(((dist - 78) / 37) * 255);
        }
      }
      ctx.putImageData(imgData, 0, 0);
    }

    setTransformedCanvas(c);
    setImgSrc(c.toDataURL('image/png'));
  }, [rawImgEl, quarterTurns, flipH, flipV, removeBg]);

  const baseW = transformedCanvas?.width || rawImgEl?.naturalWidth || 2400;
  const baseH = transformedCanvas?.height || rawImgEl?.naturalHeight || 1800;

  // Render live annotations overlay
  useEffect(() => {
    const canvas = annotateCanvasRef.current;
    if (!canvas) return;
    canvas.width = baseW;
    canvas.height = baseH;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, baseW, baseH);

    const all = activeStroke ? [...strokes, activeStroke] : strokes;
    for (const s of all) {
      if (s.points.length === 0) continue;
      ctx.strokeStyle = s.color;
      ctx.fillStyle = s.color;
      ctx.lineWidth = Math.max(4, Math.round(baseW * 0.0055));
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (s.tool === 'pen') {
        ctx.beginPath();
        ctx.moveTo(s.points[0].x, s.points[0].y);
        for (let i = 1; i < s.points.length; i++) {
          ctx.lineTo(s.points[i].x, s.points[i].y);
        }
        ctx.stroke();
      } else if (s.tool === 'rect' && s.points.length >= 2) {
        const p0 = s.points[0];
        const p1 = s.points[s.points.length - 1];
        ctx.strokeRect(p0.x, p0.y, p1.x - p0.x, p1.y - p0.y);
      } else if (s.tool === 'arrow' && s.points.length >= 2) {
        const p0 = s.points[0];
        const p1 = s.points[s.points.length - 1];
        const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
        if (dist < 4) continue;

        const angle = Math.atan2(p1.y - p0.y, p1.x - p0.x);
        const head = Math.min(ctx.lineWidth * 3.6, dist * 0.65);
        const shaftTrim = Math.min(dist, head * 0.72);
        const sx = p1.x - shaftTrim * Math.cos(angle);
        const sy = p1.y - shaftTrim * Math.sin(angle);

        if (dist > shaftTrim + 1) {
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(sx, sy);
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(
          p1.x - head * Math.cos(angle - Math.PI / 6),
          p1.y - head * Math.sin(angle - Math.PI / 6)
        );
        ctx.lineTo(
          p1.x - head * Math.cos(angle + Math.PI / 6),
          p1.y - head * Math.sin(angle + Math.PI / 6)
        );
        ctx.closePath();
        ctx.fill();
      }
    }
  }, [baseW, baseH, strokes, activeStroke]);

  const scaleFactor = scaleHalf ? 0.5 : 1;
  const cropW = Math.max(1, Math.round(crop.w * baseW));
  const cropH = Math.max(1, Math.round(crop.h * baseH));
  const croppedOutW = Math.max(1, Math.round(cropW * scaleFactor));
  const croppedOutH = Math.max(1, Math.round(cropH * scaleFactor));

  const finalOutDimensions = useMemo(() => {
    if (!bgEnabled) {
      return { width: croppedOutW, height: croppedOutH };
    }
    let w = croppedOutW + space * 2;
    let h = croppedOutH + space * 2;
    if (canvasRatio !== 'Fit') {
      const [rw, rh] = canvasRatio.split(':').map(Number);
      const targetRatio = rw / rh;
      if (w / h > targetRatio) {
        h = Math.round(w / targetRatio);
      } else {
        w = Math.round(h * targetRatio);
      }
    }
    return { width: w, height: h };
  }, [bgEnabled, croppedOutW, croppedOutH, space, canvasRatio]);

  // Live cropped + annotated preview URL for Background tab
  const croppedPreviewUrl = useMemo(() => {
    if (activeTab !== 'background' || !transformedCanvas) return imgSrc;
    const composite = document.createElement('canvas');
    composite.width = baseW;
    composite.height = baseH;
    const cctx = composite.getContext('2d')!;
    cctx.drawImage(transformedCanvas, 0, 0);
    if (annotateCanvasRef.current) {
      cctx.drawImage(annotateCanvasRef.current, 0, 0);
    }

    const previewCanvas = document.createElement('canvas');
    previewCanvas.width = croppedOutW;
    previewCanvas.height = croppedOutH;
    const ctx = previewCanvas.getContext('2d')!;
    if (Math.abs(angleDeg) > 0.05) {
      const temp = document.createElement('canvas');
      temp.width = baseW;
      temp.height = baseH;
      const tctx = temp.getContext('2d')!;
      tctx.translate(baseW / 2, baseH / 2);
      tctx.rotate((angleDeg * Math.PI) / 180);
      tctx.drawImage(composite, -baseW / 2, -baseH / 2, baseW, baseH);
      ctx.drawImage(
        temp,
        crop.x * baseW,
        crop.y * baseH,
        cropW,
        cropH,
        0,
        0,
        croppedOutW,
        croppedOutH
      );
    } else {
      ctx.drawImage(
        composite,
        crop.x * baseW,
        crop.y * baseH,
        cropW,
        cropH,
        0,
        0,
        croppedOutW,
        croppedOutH
      );
    }
    return previewCanvas.toDataURL('image/png');
  }, [
    activeTab,
    transformedCanvas,
    imgSrc,
    baseW,
    baseH,
    croppedOutW,
    croppedOutH,
    angleDeg,
    crop,
    cropW,
    cropH,
    strokes,
  ]);

  if (!item || !file) return null;

  const applyAspectRatio = (next: AspectRatioKey) => {
    setRatio(next);
    const found = ASPECT_RATIOS.find((a) => a.key === next);
    if (!found?.value) return;
    const targetPixelRatio = found.value;
    const imgRatio = baseW / baseH;
    let w = crop.w;
    let h = (w * imgRatio) / targetPixelRatio;
    if (h > 0.9) {
      h = 0.86;
      w = (h * targetPixelRatio) / imgRatio;
    }
    const cx = crop.x + crop.w / 2;
    const cy = crop.y + crop.h / 2;
    setCrop({
      x: Math.max(0, Math.min(1 - w, cx - w / 2)),
      y: Math.max(0, Math.min(1 - h, cy - h / 2)),
      w: Math.min(1, w),
      h: Math.min(1, h),
    });
  };

  const handleCropPointerDown = (
    e: React.PointerEvent,
    mode: 'move' | 'nw' | 'ne' | 'sw' | 'se'
  ) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDragMode(mode);
    dragStartRef.current = { mx: e.clientX, my: e.clientY, crop: { ...crop } };
  };

  const handleStagePointerMove = (e: React.PointerEvent) => {
    if (!dragMode || !stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    const dx = (e.clientX - dragStartRef.current.mx) / rect.width;
    const dy = (e.clientY - dragStartRef.current.my) / rect.height;
    const start = dragStartRef.current.crop;
    const minSize = 0.12;
    const activeRatio = ASPECT_RATIOS.find((r) => r.key === ratio)?.value ?? null;

    if (dragMode === 'move') {
      setCrop({
        ...start,
        x: Math.max(0, Math.min(1 - start.w, start.x + dx)),
        y: Math.max(0, Math.min(1 - start.h, start.y + dy)),
      });
      return;
    }

    let nx = start.x;
    let ny = start.y;
    let nw = start.w;
    let nh = start.h;

    if (dragMode.includes('e')) nw = Math.max(minSize, Math.min(1 - start.x, start.w + dx));
    if (dragMode.includes('s')) nh = Math.max(minSize, Math.min(1 - start.y, start.h + dy));
    if (dragMode.includes('w')) {
      const nextX = Math.max(0, Math.min(start.x + start.w - minSize, start.x + dx));
      nw = start.w + (start.x - nextX);
      nx = nextX;
    }
    if (dragMode.includes('n')) {
      const nextY = Math.max(0, Math.min(start.y + start.h - minSize, start.y + dy));
      nh = start.h + (start.y - nextY);
      ny = nextY;
    }

    if (activeRatio) {
      const imgRatio = baseW / baseH;
      nh = Math.min(1 - ny, (nw * imgRatio) / activeRatio);
      nw = (nh * activeRatio) / imgRatio;
    }

    setCrop({ x: nx, y: ny, w: nw, h: nh });
  };

  const handleStagePointerUp = () => setDragMode(null);

  const toCanvasCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = annotateCanvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const renderFinalBlob = async (forcePng = false): Promise<{ blob: Blob; outExt: string }> => {
    if (!transformedCanvas) throw new Error('Image still loading');

    // 1. Composite base transformed image + annotations
    const composite = document.createElement('canvas');
    composite.width = baseW;
    composite.height = baseH;
    const cctx = composite.getContext('2d')!;
    cctx.drawImage(transformedCanvas, 0, 0);
    if (annotateCanvasRef.current) {
      cctx.drawImage(annotateCanvasRef.current, 0, 0);
    }

    // 2. Crop + straighten + optional 50% scale
    const croppedCanvas = document.createElement('canvas');
    croppedCanvas.width = croppedOutW;
    croppedCanvas.height = croppedOutH;
    const crCtx = croppedCanvas.getContext('2d')!;

    if (Math.abs(angleDeg) > 0.05) {
      const temp = document.createElement('canvas');
      temp.width = baseW;
      temp.height = baseH;
      const tctx = temp.getContext('2d')!;
      tctx.translate(baseW / 2, baseH / 2);
      tctx.rotate((angleDeg * Math.PI) / 180);
      tctx.drawImage(composite, -baseW / 2, -baseH / 2, baseW, baseH);
      crCtx.drawImage(
        temp,
        crop.x * baseW,
        crop.y * baseH,
        cropW,
        cropH,
        0,
        0,
        croppedOutW,
        croppedOutH
      );
    } else {
      crCtx.drawImage(
        composite,
        crop.x * baseW,
        crop.y * baseH,
        cropW,
        cropH,
        0,
        0,
        croppedOutW,
        croppedOutH
      );
    }

    let finalCanvas = croppedCanvas;

    // 3. Optional Gradient/Solid Backdrop Composition
    if (bgEnabled) {
      const { width: outW, height: outH } = finalOutDimensions;
      const bgCanvas = document.createElement('canvas');
      bgCanvas.width = outW;
      bgCanvas.height = outH;
      const bctx = bgCanvas.getContext('2d')!;

      if (bgMode === 'gradient') {
        const grad = bctx.createLinearGradient(0, 0, outW, outH);
        grad.addColorStop(0, selectedGradient.from);
        if (selectedGradient.via) grad.addColorStop(0.5, selectedGradient.via);
        grad.addColorStop(1, selectedGradient.to);
        bctx.fillStyle = grad;
      } else {
        bctx.fillStyle = solidColor;
      }
      bctx.fillRect(0, 0, outW, outH);

      const availW = Math.max(40, outW - space * 2);
      const availH = Math.max(40, outH - space * 2);
      const scale = Math.min(availW / croppedOutW, availH / croppedOutH);
      const drawW = croppedOutW * scale;
      const drawH = croppedOutH * scale;
      const drawX = (outW - drawW) / 2;
      const drawY = (outH - drawH) / 2;

      if (shadow > 0) {
        bctx.save();
        bctx.shadowColor = 'rgba(15, 23, 42, 0.42)';
        bctx.shadowBlur = shadow * 2.2;
        bctx.shadowOffsetY = shadow * 0.7;
        bctx.fillStyle = removeBg ? 'rgba(0,0,0,0.01)' : '#000000';
        bctx.beginPath();
        bctx.roundRect(drawX, drawY, drawW, drawH, corners);
        bctx.fill();
        bctx.restore();
      }

      bctx.save();
      bctx.beginPath();
      bctx.roundRect(drawX, drawY, drawW, drawH, corners);
      bctx.clip();
      bctx.drawImage(croppedCanvas, drawX, drawY, drawW, drawH);
      bctx.restore();

      finalCanvas = bgCanvas;
    }

    const srcExt = getFileExtension(item.name);
    const outExt = forcePng || bgEnabled || removeBg || srcExt === 'png' ? 'png' : 'jpg';
    const mime = outExt === 'png' ? 'image/png' : 'image/jpeg';
    const blob = await new Promise<Blob>((resolve, reject) => {
      finalCanvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Edit failed'))), mime, 0.94);
    });
    return { blob, outExt };
  };

  const handleSave = async () => {
    const { blob, outExt } = await renderFinalBlob(false);
    const previewUrl = URL.createObjectURL(blob);
    onComplete(blob, `${stripExtension(item.name)} edited.${outExt}`, previewUrl);
  };

  const handleCopy = async () => {
    try {
      const { blob } = await renderFinalBlob(true);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setCopiedNotice(true);
      setTimeout(() => setCopiedNotice(false), 1800);
    } catch {
      // Clipboard requires focus/HTTPS; export still works
    }
  };

  const bgCss =
    bgMode === 'gradient'
      ? selectedGradient.via
        ? `linear-gradient(135deg, ${selectedGradient.from}, ${selectedGradient.via}, ${selectedGradient.to})`
        : `linear-gradient(135deg, ${selectedGradient.from}, ${selectedGradient.to})`
      : solidColor;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-2xl flex flex-col justify-between p-5 text-white select-none"
      onPointerMove={handleStagePointerMove}
      onPointerUp={handleStagePointerUp}
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={onClose}
          className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center transition-colors cursor-pointer shrink-0"
          aria-label="Close Edit"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex flex-col items-center gap-2.5">
          {/* Edit Title & Primary Mode Switch */}
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold tracking-tight mr-2">Edit</span>
            <div className="flex items-center gap-1 bg-white/10 border border-white/15 rounded-full p-0.5">
              <button
                type="button"
                onClick={() => setActiveTab('crop')}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                  activeTab === 'crop'
                    ? 'bg-white text-slate-900'
                    : 'text-white/80 hover:text-white'
                }`}
              >
                <Crop className="w-3.5 h-3.5" />
                Crop &amp; Transform
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('annotate')}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                  activeTab === 'annotate'
                    ? 'bg-white text-slate-900'
                    : 'text-white/80 hover:text-white'
                }`}
              >
                <PenTool className="w-3.5 h-3.5" />
                Annotate
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('background')}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                  activeTab === 'background'
                    ? 'bg-white text-slate-900'
                    : 'text-white/80 hover:text-white'
                }`}
              >
                <ImageIcon className="w-3.5 h-3.5" />
                Background
              </button>
            </div>
          </div>

          {/* Contextual Top Toolbar for Crop & Annotate */}
          {activeTab === 'crop' && (
            <div className="flex flex-wrap items-center justify-center gap-2">
              <div className="flex items-center gap-1 bg-white/10 border border-white/15 rounded-full p-1">
                {ASPECT_RATIOS.map((r) => (
                  <button
                    key={r.key}
                    type="button"
                    onClick={() => applyAspectRatio(r.key)}
                    className={`px-3 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                      ratio === r.key
                        ? 'bg-white text-slate-900'
                        : 'text-white/80 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    {r.key}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1 bg-white/10 border border-white/15 rounded-full p-1">
                <button
                  type="button"
                  onClick={() => {
                    setQuarterTurns((q) => (q + 1) % 4);
                    setRatio('Free');
                  }}
                  title="Rotate 90°"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium text-white/85 hover:text-white hover:bg-white/15 transition-colors cursor-pointer"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  90°
                </button>
                <button
                  type="button"
                  onClick={() => setFlipH((v) => !v)}
                  title="Flip Horizontal"
                  className={`p-1.5 rounded-full transition-colors cursor-pointer ${
                    flipH
                      ? 'bg-white text-slate-900'
                      : 'text-white/85 hover:text-white hover:bg-white/15'
                  }`}
                >
                  <FlipHorizontal className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setFlipV((v) => !v)}
                  title="Flip Vertical"
                  className={`p-1.5 rounded-full transition-colors cursor-pointer ${
                    flipV
                      ? 'bg-white text-slate-900'
                      : 'text-white/85 hover:text-white hover:bg-white/15'
                  }`}
                >
                  <FlipVertical className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setScaleHalf((v) => !v)}
                  title="Toggle 50% export resolution"
                  className={`px-2.5 py-1 rounded-full text-xs font-mono font-semibold transition-colors cursor-pointer ${
                    scaleHalf
                      ? 'bg-white text-slate-900'
                      : 'text-white/85 hover:text-white hover:bg-white/15'
                  }`}
                >
                  {scaleHalf ? '50%' : '100%'}
                </button>
                <button
                  type="button"
                  onClick={() => setRemoveBg((v) => !v)}
                  title="Remove Background"
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                    removeBg
                      ? 'bg-[#1a6ef5] text-white'
                      : 'text-white/85 hover:text-white hover:bg-white/15'
                  }`}
                >
                  <Eraser className="w-3.5 h-3.5" />
                  Remove BG
                </button>
              </div>
            </div>
          )}

          {activeTab === 'annotate' && (
            <div className="flex flex-wrap items-center justify-center gap-2.5 bg-white/10 border border-white/15 rounded-full px-3 py-1">
              {(
                [
                  { id: 'pen', label: 'Draw', Icon: PenTool },
                  { id: 'arrow', label: 'Arrow', Icon: ArrowUpRight },
                  { id: 'rect', label: 'Box', Icon: Square },
                ] as const
              ).map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setAnnotateTool(id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium cursor-pointer transition-colors ${
                    annotateTool === id
                      ? 'bg-white text-slate-900'
                      : 'text-white/80 hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {label}
                </button>
              ))}

              <div className="h-4 w-px bg-white/20" />

              <div className="flex items-center gap-1.5">
                {ANNOTATE_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setAnnotateColor(c)}
                    style={{ backgroundColor: c }}
                    className={`w-4 h-4 rounded-full cursor-pointer ${
                      annotateColor === c ? 'ring-2 ring-white scale-110' : 'opacity-80'
                    }`}
                  />
                ))}
              </div>

              <div className="h-4 w-px bg-white/20" />

              <button
                type="button"
                onClick={() => setStrokes((prev) => prev.slice(0, -1))}
                className="inline-flex items-center gap-1 text-xs text-white/80 hover:text-white px-1.5 py-0.5 cursor-pointer"
                title="Undo annotation"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Undo
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-white/15 hover:bg-white/25 text-xs font-medium transition-colors cursor-pointer"
          >
            {copiedNotice ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                Copied
              </>
            ) : (
              'Copy'
            )}
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="px-4 py-1.5 rounded-full bg-white text-slate-900 text-xs font-semibold hover:bg-slate-100 transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>

      {/* Main Stage */}
      {activeTab === 'background' ? (
        <div className="flex-1 min-h-0 py-4 flex items-center justify-center">
          <div className="w-full max-w-5xl h-full max-h-[68vh] bg-slate-900/75 border border-white/15 rounded-2xl shadow-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-12">
            {/* Backdrop Preview */}
            <div className="lg:col-span-8 p-6 flex flex-col items-center justify-center bg-slate-950/35 min-h-0">
              <div
                className="max-w-full max-h-[50vh] flex items-center justify-center overflow-hidden transition-all duration-150"
                style={{
                  background: bgEnabled
                    ? bgCss
                    : 'repeating-conic-gradient(rgba(255,255,255,0.12) 0% 25%, transparent 0% 50%) 50% / 16px 16px',
                  padding: bgEnabled ? `${Math.round(space * 0.26)}px` : '0px',
                  borderRadius: bgEnabled ? '18px' : '8px',
                  aspectRatio:
                    bgEnabled && canvasRatio !== 'Fit'
                      ? canvasRatio.replace(':', ' / ')
                      : undefined,
                }}
              >
                {croppedPreviewUrl && (
                  <img
                    src={croppedPreviewUrl}
                    alt={item.name}
                    draggable={false}
                    className="max-h-[42vh] w-auto object-contain transition-all duration-150"
                    style={{
                      borderRadius: bgEnabled ? `${Math.round(corners * 0.45)}px` : '0px',
                      boxShadow:
                        bgEnabled && shadow > 0
                          ? `0 ${Math.round(shadow * 0.4)}px ${Math.round(shadow * 1.1)}px rgba(15, 23, 42, 0.48)`
                          : 'none',
                    }}
                  />
                )}
              </div>
            </div>

            {/* Backdrop Controls */}
            <div className="lg:col-span-4 border-t lg:border-t-0 lg:border-l border-white/10 p-5 flex flex-col gap-4 bg-slate-900/60 overflow-y-auto">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-white/90">Backdrop</span>
                <button
                  type="button"
                  onClick={() => setBgEnabled((v) => !v)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-medium cursor-pointer transition-colors ${
                    bgEnabled
                      ? 'bg-[#1a6ef5] text-white'
                      : 'bg-white/10 text-white/75 hover:text-white'
                  }`}
                >
                  {bgEnabled ? 'On' : 'None'}
                </button>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <p className="text-[11px] text-white/55">Gradient</p>
                  {bgEnabled && (
                    <span className="text-[11px] text-white/55">
                      {bgMode === 'gradient' ? selectedGradient.name : solidColor.toUpperCase()}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-6 gap-2">
                  {GRADIENT_PRESETS.map((g) => {
                    const active =
                      bgEnabled && bgMode === 'gradient' && selectedGradient.id === g.id;
                    return (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => {
                          setBgEnabled(true);
                          setBgMode('gradient');
                          setSelectedGradient(g);
                        }}
                        title={g.name}
                        style={{
                          background: g.via
                            ? `linear-gradient(135deg, ${g.from}, ${g.via}, ${g.to})`
                            : `linear-gradient(135deg, ${g.from}, ${g.to})`,
                        }}
                        className={`h-7 rounded-lg cursor-pointer transition-transform ${
                          active ? 'ring-2 ring-white scale-105' : 'hover:scale-105 opacity-90'
                        }`}
                      />
                    );
                  })}
                </div>

                <p className="text-[11px] text-white/55 mt-3 mb-2">Solid</p>
                <div className="flex items-center gap-2">
                  {SOLID_PRESETS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => {
                        setBgEnabled(true);
                        setBgMode('solid');
                        setSolidColor(hex);
                      }}
                      style={{ backgroundColor: hex }}
                      className={`w-7 h-7 rounded-lg border border-white/20 cursor-pointer ${
                        bgEnabled && bgMode === 'solid' && solidColor === hex
                          ? 'ring-2 ring-white'
                          : ''
                      }`}
                    />
                  ))}
                  <label className="w-7 h-7 rounded-lg border border-white/25 bg-gradient-to-tr from-pink-500 via-amber-400 to-cyan-400 flex items-center justify-center text-xs font-bold cursor-pointer">
                    +
                    <input
                      type="color"
                      value={solidColor}
                      onChange={(e) => {
                        setBgEnabled(true);
                        setBgMode('solid');
                        setSolidColor(e.target.value);
                      }}
                      className="sr-only"
                    />
                  </label>
                </div>
              </div>

              <div>
                <p className="text-xs font-semibold text-white/90 mb-2">Canvas</p>
                <div className="grid grid-cols-5 gap-1 bg-white/8 p-1 rounded-xl">
                  {CANVAS_RATIOS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => {
                        setBgEnabled(true);
                        setCanvasRatio(r);
                      }}
                      className={`py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                        canvasRatio === r
                          ? 'bg-white text-slate-900'
                          : 'text-white/75 hover:text-white'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <p className="text-xs font-semibold text-white/90">Style</p>
                {(
                  [
                    { label: 'Space', value: space, min: 0, max: 240, setter: setSpace },
                    { label: 'Corners', value: corners, min: 0, max: 64, setter: setCorners },
                    { label: 'Shadow', value: shadow, min: 0, max: 50, setter: setShadow },
                  ] as const
                ).map((ctrl) => (
                  <div key={ctrl.label} className="flex items-center gap-3">
                    <div className="relative flex-1 h-7 rounded-lg bg-white/10 overflow-hidden flex items-center px-3">
                      <div
                        className="absolute inset-y-0 left-0 bg-white/85 pointer-events-none"
                        style={{
                          width: `${((ctrl.value - ctrl.min) / (ctrl.max - ctrl.min)) * 100}%`,
                        }}
                      />
                      <span className="relative z-10 text-xs font-semibold mix-blend-difference text-white">
                        {ctrl.label}
                      </span>
                      <input
                        type="range"
                        min={ctrl.min}
                        max={ctrl.max}
                        value={ctrl.value}
                        onChange={(e) => {
                          setBgEnabled(true);
                          ctrl.setter(Number(e.target.value));
                        }}
                        className="absolute inset-0 w-full h-full opacity-0 cursor-ew-resize"
                      />
                    </div>
                    <span className="w-8 text-right font-mono text-xs text-white/80 tabular-nums">
                      {ctrl.value}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1 flex items-center justify-center min-h-0 py-5">
          <div
            ref={stageRef}
            className="relative max-w-[78vw] max-h-[60vh] shadow-2xl overflow-hidden rounded-sm"
            style={{
              aspectRatio: `${baseW} / ${baseH}`,
              backgroundImage: removeBg
                ? 'linear-gradient(45deg, rgba(255,255,255,0.16) 25%, transparent 25%), linear-gradient(-45deg, rgba(255,255,255,0.16) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(255,255,255,0.16) 75%), linear-gradient(-45deg, transparent 75%, rgba(255,255,255,0.16) 75%)'
                : undefined,
              backgroundSize: removeBg ? '16px 16px' : undefined,
              backgroundPosition: removeBg ? '0 0, 0 8px, 8px -8px, -8px 0px' : undefined,
            }}
          >
            {imgSrc && (
              <img
                src={imgSrc}
                alt={item.name}
                draggable={false}
                className="w-full h-full object-contain pointer-events-none"
                style={{ transform: `rotate(${angleDeg}deg)` }}
              />
            )}

            {/* Annotations Layer */}
            <canvas
              ref={annotateCanvasRef}
              onPointerDown={(e) => {
                if (activeTab !== 'annotate') return;
                e.stopPropagation();
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                setActiveStroke({
                  tool: annotateTool,
                  color: annotateColor,
                  points: [toCanvasCoords(e)],
                });
              }}
              onPointerMove={(e) => {
                if (activeTab !== 'annotate' || !activeStroke) return;
                const pt = toCanvasCoords(e);
                setActiveStroke((prev) =>
                  prev ? { ...prev, points: [...prev.points, pt] } : null
                );
              }}
              onPointerUp={() => {
                if (activeStroke) {
                  setStrokes((prev) => [...prev, activeStroke]);
                  setActiveStroke(null);
                }
              }}
              style={{ transform: `rotate(${angleDeg}deg)` }}
              className={`absolute inset-0 w-full h-full touch-none ${
                activeTab === 'annotate'
                  ? 'z-20 cursor-crosshair pointer-events-auto'
                  : 'z-10 pointer-events-none'
              }`}
            />

            {/* Interactive Crop Overlay */}
            <div
              onPointerDown={(e) => {
                if (activeTab === 'crop') handleCropPointerDown(e, 'move');
              }}
              style={{
                left: `${crop.x * 100}%`,
                top: `${crop.y * 100}%`,
                width: `${crop.w * 100}%`,
                height: `${crop.h * 100}%`,
                boxShadow: '0 0 0 9999px rgba(10, 18, 30, 0.54)',
              }}
              className={`absolute border-2 border-white ${
                activeTab === 'crop' ? 'z-20 cursor-move' : 'z-10 pointer-events-none opacity-65'
              }`}
            >
              {activeTab === 'crop' && (
                <>
                  <div className="absolute inset-0 grid grid-cols-3 grid-rows-3 pointer-events-none">
                    {Array.from({ length: 9 }).map((_, idx) => (
                      <div key={idx} className="border border-white/25" />
                    ))}
                  </div>

                  <div
                    onPointerDown={(e) => handleCropPointerDown(e, 'nw')}
                    className="absolute -top-1.5 -left-1.5 w-4 h-4 border-t-4 border-l-4 border-white cursor-nwse-resize"
                  />
                  <div
                    onPointerDown={(e) => handleCropPointerDown(e, 'ne')}
                    className="absolute -top-1.5 -right-1.5 w-4 h-4 border-t-4 border-r-4 border-white cursor-nesw-resize"
                  />
                  <div
                    onPointerDown={(e) => handleCropPointerDown(e, 'sw')}
                    className="absolute -bottom-1.5 -left-1.5 w-4 h-4 border-b-4 border-l-4 border-white cursor-nesw-resize"
                  />
                  <div
                    onPointerDown={(e) => handleCropPointerDown(e, 'se')}
                    className="absolute -bottom-1.5 -right-1.5 w-4 h-4 border-b-4 border-r-4 border-white cursor-nwse-resize"
                  />
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Bottom Bar */}
      <div className="flex items-center justify-between gap-4">
        <div className="w-44 text-xs text-white/60 truncate">
          {bgEnabled
            ? `Backdrop: ${bgMode === 'gradient' ? selectedGradient.name : solidColor.toUpperCase()}`
            : removeBg
              ? 'Transparent PNG'
              : ''}
        </div>

        {activeTab === 'crop' ? (
          <div className="flex flex-col items-center gap-1">
            <span className="font-mono text-xs text-white/85 tabular-nums">
              {angleDeg.toFixed(1)}°
            </span>
            <input
              type="range"
              min={-15}
              max={15}
              step={0.5}
              value={angleDeg}
              onChange={(e) => setAngleDeg(parseFloat(e.target.value))}
              className="w-56 accent-white cursor-pointer"
            />
          </div>
        ) : (
          <div />
        )}

        <div className="w-44 text-right font-mono text-xs text-white/75 tabular-nums">
          {finalOutDimensions.width} × {finalOutDimensions.height}
        </div>
      </div>
    </div>
  );
};
