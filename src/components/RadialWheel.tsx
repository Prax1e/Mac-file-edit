import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowDownCircle,
  ArrowLeftRight,
  Copy,
  SlidersHorizontal,
} from 'lucide-react';
import { FileCategory, RadialSector, RadialSubOption } from '../types';

export const WHEEL_OUTER_R = 148;
export const WHEEL_INNER_R = 47;
export const SUB_OPTION_R = 198;
const WHEEL_SIZE = 480;
const CENTER = WHEEL_SIZE / 2;

export function getSectorsForCategory(category: FileCategory, ext: string): RadialSector[] {
  const normalizedExt = ext.toLowerCase();

  if (category === 'image') {
    const convertSubs = (
      [
        { id: 'png', label: 'PNG', actionType: 'convert', payload: 'png' },
        { id: 'jpg', label: 'JPG', actionType: 'convert', payload: 'jpg' },
        { id: 'pdf', label: 'PDF', actionType: 'convert', payload: 'pdf' },
      ] as RadialSubOption[]
    ).filter((o) => o.payload !== normalizedExt);

    return [
      { id: 'convert', label: 'Convert', subOptions: convertSubs },
      {
        id: 'compress',
        label: 'Compress',
        subOptions: [
          { id: 'c-80', label: '80%', actionType: 'compress', payload: '0.8' },
          { id: 'c-60', label: '60%', actionType: 'compress', payload: '0.6' },
          { id: 'c-35', label: 'Tiny', actionType: 'compress', payload: '0.35' },
        ],
      },
      { id: 'edit', label: 'Edit', directAction: 'edit' },
      { id: 'duplicate', label: 'Duplicate', directAction: 'duplicate' },
    ];
  }

  if (category === 'video') {
    const videoSubs = (
      [
        { id: 'mp4', label: 'MP4', actionType: 'convert', payload: 'mp4' },
        { id: 'mov', label: 'MOV', actionType: 'convert', payload: 'mov' },
        { id: 'gif', label: 'GIF', actionType: 'convert', payload: 'gif' },
      ] as RadialSubOption[]
    ).filter((o) => o.payload !== normalizedExt);

    return [
      { id: 'convert', label: 'Convert', subOptions: videoSubs },
      { id: 'edit', label: 'Edit', directAction: 'edit' },
      { id: 'duplicate', label: 'Duplicate', directAction: 'duplicate' },
    ];
  }

  if (category === 'audio') {
    const audioSubs = (
      [
        { id: 'wav', label: 'WAV', actionType: 'convert', payload: 'wav' },
        { id: 'webm', label: 'WEBM', actionType: 'convert', payload: 'webm' },
      ] as RadialSubOption[]
    ).filter((o) => o.payload !== normalizedExt);

    return [
      { id: 'convert', label: 'Convert', subOptions: audioSubs },
      { id: 'duplicate', label: 'Duplicate', directAction: 'duplicate' },
    ];
  }

  // Data / text / PDF files
  if (normalizedExt === 'pdf') {
    return [{ id: 'duplicate', label: 'Duplicate', directAction: 'duplicate' }];
  }

  const normalizedDataExt = normalizedExt === 'htm' ? 'html' : normalizedExt;
  const textSubs = (
    [
      { id: 'txt', label: 'TXT', actionType: 'convert', payload: 'txt' },
      { id: 'md', label: 'MD', actionType: 'convert', payload: 'md' },
      { id: 'html', label: 'HTML', actionType: 'convert', payload: 'html' },
      { id: 'json', label: 'JSON', actionType: 'convert', payload: 'json' },
    ] as RadialSubOption[]
  ).filter((o) => o.payload !== normalizedDataExt);

  return [
    { id: 'convert', label: 'Convert', subOptions: textSubs },
    { id: 'duplicate', label: 'Duplicate', directAction: 'duplicate' },
  ];
}

function getSectorIcon(id: RadialSector['id']) {
  switch (id) {
    case 'convert':
      return ArrowLeftRight;
    case 'compress':
      return ArrowDownCircle;
    case 'edit':
      return SlidersHorizontal;
    case 'duplicate':
      return Copy;
  }
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeSector(
  cx: number,
  cy: number,
  innerR: number,
  outerR: number,
  startAngle: number,
  endAngle: number
) {
  // Full circle fallback when only 1 applicable sector exists (e.g. PDF -> Duplicate)
  if (endAngle - startAngle >= 359.9) {
    return [
      `M ${cx} ${cy - outerR}`,
      `A ${outerR} ${outerR} 0 1 1 ${cx} ${cy + outerR}`,
      `A ${outerR} ${outerR} 0 1 1 ${cx} ${cy - outerR}`,
      `M ${cx} ${cy - innerR}`,
      `A ${innerR} ${innerR} 0 1 0 ${cx} ${cy + innerR}`,
      `A ${innerR} ${innerR} 0 1 0 ${cx} ${cy - innerR}`,
      'Z',
    ].join(' ');
  }

  const p1 = polarToCartesian(cx, cy, outerR, startAngle);
  const p2 = polarToCartesian(cx, cy, outerR, endAngle);
  const p3 = polarToCartesian(cx, cy, innerR, endAngle);
  const p4 = polarToCartesian(cx, cy, innerR, startAngle);
  const largeArc = endAngle - startAngle <= 180 ? '0' : '1';

  return [
    `M ${p1.x} ${p1.y}`,
    `A ${outerR} ${outerR} 0 ${largeArc} 1 ${p2.x} ${p2.y}`,
    `L ${p3.x} ${p3.y}`,
    `A ${innerR} ${innerR} 0 ${largeArc} 0 ${p4.x} ${p4.y}`,
    'Z',
  ].join(' ');
}

export function getSubOptionPositions(
  sectorIndex: number,
  sectorCount: number,
  subOptions: RadialSubOption[]
): { option: RadialSubOption; x: number; y: number }[] {
  const step = 360 / Math.max(1, sectorCount);
  const midAngle = sectorIndex * step + step / 2;
  const spread = subOptions.length === 2 ? 24 : 26;
  return subOptions.map((option, idx) => {
    const offset = (idx - (subOptions.length - 1) / 2) * spread;
    const pos = polarToCartesian(CENTER, CENTER, SUB_OPTION_R, midAngle + offset);
    return { option, x: pos.x, y: pos.y };
  });
}

export interface WheelHitResult {
  sector: RadialSector | null;
  sectorIndex: number;
  subOption: RadialSubOption | null;
}

export function computeWheelHit(
  clampedAnchorX: number,
  clampedAnchorY: number,
  cursorX: number,
  cursorY: number,
  sectors: RadialSector[],
  stickySectorIndex: number
): WheelHitResult {
  if (sectors.length === 0) {
    return { sector: null, sectorIndex: -1, subOption: null };
  }

  const dx = cursorX - clampedAnchorX;
  const dy = cursorY - clampedAnchorY;
  const dist = Math.hypot(dx, dy);

  if (dist < WHEEL_INNER_R - 4) {
    return { sector: null, sectorIndex: -1, subOption: null };
  }

  let angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
  if (angleDeg < 0) angleDeg += 360;

  const step = 360 / sectors.length;

  // Inside the sector ring
  if (dist <= WHEEL_OUTER_R + 8) {
    const idx = Math.floor(angleDeg / step) % sectors.length;
    return { sector: sectors[idx] ?? null, sectorIndex: idx, subOption: null };
  }

  // Outer ring: determine which sector's sub-options we're reaching toward
  const inferredIdx = Math.floor(angleDeg / step) % sectors.length;
  const candidateIdx =
    stickySectorIndex >= 0 &&
    stickySectorIndex < sectors.length &&
    sectors[stickySectorIndex]?.subOptions?.length
      ? stickySectorIndex
      : inferredIdx;

  if (candidateIdx >= 0 && sectors[candidateIdx]?.subOptions?.length) {
    const sector = sectors[candidateIdx];
    const positions = getSubOptionPositions(candidateIdx, sectors.length, sector.subOptions!);
    const relX = CENTER + dx;
    const relY = CENTER + dy;

    let closest: RadialSubOption | null = null;
    let closestDist = Infinity;
    for (const p of positions) {
      const rx = Math.abs(relX - p.x);
      const ry = Math.abs(relY - p.y);
      if (rx <= 52 && ry <= 28) {
        const d = Math.hypot(rx, ry);
        if (d < closestDist) {
          closestDist = d;
          closest = p.option;
        }
      }
    }
    if (closest) {
      return { sector, sectorIndex: candidateIdx, subOption: closest };
    }

    const mid = candidateIdx * step + step / 2;
    let diff = Math.abs(angleDeg - mid);
    if (diff > 180) diff = 360 - diff;
    if (diff < Math.max(60, step * 0.75) && dist < 280) {
      return { sector, sectorIndex: candidateIdx, subOption: null };
    }
  }

  const idx = Math.floor(angleDeg / step) % sectors.length;
  return { sector: sectors[idx] ?? null, sectorIndex: idx, subOption: null };
}

interface RadialWheelProps {
  visible: boolean;
  anchorX: number;
  anchorY: number;
  cursorX: number;
  cursorY: number;
  category: FileCategory;
  sourceExt: string;
  onHitChange?: (hit: WheelHitResult) => void;
  onPickSector?: (sector: RadialSector) => void;
  onPickSubOption?: (sector: RadialSector, sub: RadialSubOption) => void;
}

export const RadialWheel: React.FC<RadialWheelProps> = ({
  visible,
  anchorX,
  anchorY,
  cursorX,
  cursorY,
  category,
  sourceExt,
  onHitChange,
  onPickSector,
  onPickSubOption,
}) => {
  const sectors = useMemo(() => getSectorsForCategory(category, sourceExt), [category, sourceExt]);
  const [stickyIndex, setStickyIndex] = useState<number>(-1);
  const lastHitRef = useRef<WheelHitResult>({ sector: null, sectorIndex: -1, subOption: null });

  const clampedCenter = useMemo(() => {
    const pad = 215;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    return {
      x: Math.max(pad, Math.min(vw - pad, anchorX)),
      y: Math.max(pad, Math.min(vh - pad, anchorY)),
    };
  }, [anchorX, anchorY]);

  const hit = useMemo(() => {
    if (!visible) return { sector: null, sectorIndex: -1, subOption: null };
    return computeWheelHit(
      clampedCenter.x,
      clampedCenter.y,
      cursorX,
      cursorY,
      sectors,
      stickyIndex
    );
  }, [visible, clampedCenter.x, clampedCenter.y, cursorX, cursorY, sectors, stickyIndex]);

  useEffect(() => {
    if (!visible) {
      setStickyIndex(-1);
      return;
    }
    if (hit.sectorIndex !== stickyIndex && !hit.subOption) {
      const dx = cursorX - clampedCenter.x;
      const dy = cursorY - clampedCenter.y;
      if (Math.hypot(dx, dy) <= WHEEL_OUTER_R + 8) {
        setStickyIndex(hit.sectorIndex);
      }
    }
    if (
      lastHitRef.current.sectorIndex !== hit.sectorIndex ||
      lastHitRef.current.subOption?.id !== hit.subOption?.id
    ) {
      lastHitRef.current = hit;
      onHitChange?.(hit);
    }
  }, [visible, hit, stickyIndex, cursorX, clampedCenter.x, clampedCenter.y, onHitChange]);

  const activeSector = hit.sector;
  const step = 360 / Math.max(1, sectors.length);

  const subPositions = useMemo(() => {
    if (!activeSector?.subOptions?.length || hit.sectorIndex < 0) return [];
    return getSubOptionPositions(hit.sectorIndex, sectors.length, activeSector.subOptions);
  }, [activeSector, hit.sectorIndex, sectors.length]);

  return (
    <AnimatePresence>
      {visible && sectors.length > 0 && (
        <div
          className="fixed z-50 pointer-events-none select-none"
          style={{
            left: clampedCenter.x - CENTER,
            top: clampedCenter.y - CENTER,
            width: WHEEL_SIZE,
            height: WHEEL_SIZE,
          }}
          role="menu"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.48 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.78 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="relative w-full h-full origin-center"
          >
            {/* Transparent Frosted Glass Circle Backdrop with Crisp Outline */}
            <div
              className="absolute rounded-full bg-slate-900/58 backdrop-blur-xl border-[1.5px] border-white/50 ring-1 ring-black/30 shadow-[0_20px_50px_rgba(15,23,42,0.38)]"
              style={{
                left: CENTER - WHEEL_OUTER_R,
                top: CENTER - WHEEL_OUTER_R,
                width: WHEEL_OUTER_R * 2,
                height: WHEEL_OUTER_R * 2,
              }}
            />

            {/* Dynamic N-Sector Pie Ring SVG with Liquid Spring Hover Expansion */}
            <svg
              width={WHEEL_SIZE}
              height={WHEEL_SIZE}
              viewBox={`0 0 ${WHEEL_SIZE} ${WHEEL_SIZE}`}
              className="relative z-10 overflow-visible"
            >
              {sectors.map((sector, idx) => {
                const startAngle = idx * step;
                const endAngle = (idx + 1) * step;
                const midAngle = startAngle + step / 2;
                const isActive = hit.sectorIndex === idx;
                const path = describeSector(
                  CENTER,
                  CENTER,
                  WHEEL_INNER_R,
                  WHEEL_OUTER_R,
                  startAngle,
                  endAngle
                );
                const iconPos = polarToCartesian(
                  CENTER,
                  CENTER,
                  (WHEEL_INNER_R + WHEEL_OUTER_R) / 2,
                  midAngle
                );
                const Icon = getSectorIcon(sector.id);

                return (
                  <motion.g
                    key={sector.id}
                    style={{ transformOrigin: `${CENTER}px ${CENTER}px` }}
                    animate={{ scale: isActive ? 1.05 : 1 }}
                    transition={{ type: 'spring', stiffness: 520, damping: 28 }}
                    className={onPickSector ? 'pointer-events-auto cursor-pointer' : ''}
                    onClick={() => onPickSector?.(sector)}
                  >
                    <path
                      d={path}
                      fill={isActive ? '#ffffff' : 'transparent'}
                      fillRule="evenodd"
                      stroke={isActive ? 'rgba(255, 255, 255, 0.9)' : 'rgba(255, 255, 255, 0.16)'}
                      strokeWidth={isActive ? 1.5 : 1}
                      className="transition-colors duration-100"
                    />
                    <g transform={`translate(${iconPos.x}, ${iconPos.y})`}>
                      <motion.g
                        animate={{ scale: isActive ? 1.18 : 1 }}
                        transition={{ type: 'spring', stiffness: 550, damping: 24 }}
                      >
                        <g transform="translate(-11, -11)">
                          <Icon
                            size={22}
                            strokeWidth={isActive ? 2.25 : 2}
                            color={isActive ? '#0f172a' : '#f8fafc'}
                          />
                        </g>
                      </motion.g>
                    </g>
                  </motion.g>
                );
              })}
            </svg>

            {/* Center Cobalt Blue Circle Hub with Breathing Morph */}
            <motion.div
              animate={{ scale: activeSector ? 1.04 : 1 }}
              transition={{ type: 'spring', stiffness: 460, damping: 26 }}
              className="absolute z-20 rounded-full bg-[#1a6ef5] border-[1.5px] border-white/40 shadow-[0_6px_22px_rgba(26,110,245,0.45)] flex items-center justify-center text-center px-2 overflow-hidden"
              style={{
                left: CENTER - WHEEL_INNER_R,
                top: CENTER - WHEEL_INNER_R,
                width: WHEEL_INNER_R * 2,
                height: WHEEL_INNER_R * 2,
                fontFamily: 'var(--font-cartoon)',
              }}
            >
              <AnimatePresence mode="wait">
                <motion.span
                  key={activeSector ? activeSector.id : 'idle'}
                  initial={{ opacity: 0, scale: 0.82, y: 3 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.86, y: -3 }}
                  transition={{ duration: 0.12, ease: [0.16, 1, 0.3, 1] }}
                  className="text-[14px] font-bold text-white tracking-wide leading-tight drop-shadow-xs"
                >
                  {activeSector ? activeSector.label : 'Orbit'}
                </motion.span>
              </AnimatePresence>
            </motion.div>

            {/* Pop-Out Sub-Option Cards Centered Mathematically on Radial Points */}
            <AnimatePresence>
              {activeSector && subPositions.length > 0 && (
                <>
                  {subPositions.map(({ option, x, y }, idx) => {
                    const isSubHovered = hit.subOption?.id === option.id;
                    const wedgeEdge = polarToCartesian(
                      CENTER,
                      CENTER,
                      WHEEL_OUTER_R - 14,
                      hit.sectorIndex * step + step / 2
                    );
                    return (
                      <div
                        key={`${activeSector.id}-${option.id}`}
                        style={{
                          left: x,
                          top: y,
                          transform: 'translate(-50%, -50%)',
                        }}
                        className="absolute z-30"
                      >
                        <motion.button
                          type="button"
                          initial={{
                            opacity: 0,
                            scale: 0.52,
                            x: wedgeEdge.x - x,
                            y: wedgeEdge.y - y,
                          }}
                          animate={{
                            opacity: 1,
                            scale: isSubHovered ? 1.12 : 1,
                            x: 0,
                            y: 0,
                          }}
                          exit={{ opacity: 0, scale: 0.65 }}
                          transition={{
                            type: 'spring',
                            stiffness: 520,
                            damping: 26,
                            delay: idx * 0.022,
                          }}
                          onClick={() => onPickSubOption?.(activeSector, option)}
                          style={{ fontFamily: 'var(--font-cartoon)' }}
                          className={`${
                            onPickSubOption
                              ? 'pointer-events-auto cursor-pointer'
                              : 'pointer-events-none'
                          } px-3.5 py-2 rounded-xl border text-xs font-bold tracking-wide shadow-xl whitespace-nowrap transition-colors ${
                            isSubHovered
                              ? 'bg-[#1a6ef5] text-white border-white/90 shadow-[0_0_20px_rgba(26,110,245,0.6)]'
                              : 'bg-slate-900/88 backdrop-blur-lg text-white border-white/25 hover:bg-slate-800'
                          }`}
                        >
                          {option.label}
                        </motion.button>
                      </div>
                    );
                  })}
                </>
              )}
            </AnimatePresence>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
