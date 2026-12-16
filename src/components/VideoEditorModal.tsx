import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import {
  Film,
  Music,
  Pause,
  Play,
  Plus,
  Scissors,
  SkipBack,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { DesktopFileItem } from '../types';
import { stripExtension } from '../utils/converter';

interface VideoEditorModalProps {
  item: DesktopFileItem | null;
  file: File | null;
  onClose: () => void;
  onComplete: (blob: Blob, targetName: string) => void;
}

type TrackKind = 'video' | 'audio';

interface MediaAsset {
  id: string;
  name: string;
  kind: TrackKind;
  file: File;
  url: string;
  duration: number;
  width?: number;
  height?: number;
  audioBuffer: AudioBuffer | null;
}

interface EditorTrack {
  id: string;
  kind: TrackKind;
  name: string;
}

interface TimelineClip {
  id: string;
  trackId: string;
  assetId: string;
  kind: TrackKind;
  label: string;
  startTime: number;
  trimStart: number;
  trimEnd: number;
  volume: number;
  muted: boolean;
}

const PX_PER_SEC = 76;
const MIN_CLIP_DUR = 0.2;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function findNearestNonOverlappingStart(
  desiredStart: number,
  duration: number,
  otherClipsOnTrack: TimelineClip[]
): number {
  const target = Math.max(0, round2(desiredStart));
  if (otherClipsOnTrack.length === 0) return target;

  const sorted = [...otherClipsOnTrack]
    .map((c) => ({
      start: c.startTime,
      end: round2(c.startTime + (c.trimEnd - c.trimStart)),
    }))
    .sort((a, b) => a.start - b.start);

  const gaps: { start: number; end: number }[] = [];
  let cursor = 0;
  for (const seg of sorted) {
    if (seg.start - cursor >= duration - 0.005) {
      gaps.push({ start: cursor, end: seg.start });
    }
    if (seg.end > cursor) cursor = seg.end;
  }
  gaps.push({ start: cursor, end: Infinity });

  let bestStart = cursor;
  let bestDist = Infinity;
  for (const g of gaps) {
    const candidate =
      g.end === Infinity
        ? Math.max(g.start, target)
        : Math.max(g.start, Math.min(target, round2(g.end - duration)));
    const dist = Math.abs(candidate - target);
    if (dist < bestDist) {
      bestDist = dist;
      bestStart = candidate;
    }
  }

  return Math.max(0, round2(bestStart));
}

function formatTime(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem.toFixed(1).padStart(4, '0')}`;
}

async function decodeFileAudio(file: File): Promise<AudioBuffer | null> {
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    const ctx = new AC();
    try {
      const buf = await file.arrayBuffer();
      const decoded = await ctx.decodeAudioData(buf);
      return decoded;
    } finally {
      await ctx.close().catch(() => {});
    }
  } catch {
    return null;
  }
}

async function probeMediaMetadata(
  file: File,
  kind: TrackKind
): Promise<{ url: string; duration: number; width?: number; height?: number }> {
  const url = URL.createObjectURL(file);
  if (kind === 'video') {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    v.src = url;
    await new Promise<void>((resolve, reject) => {
      v.onloadedmetadata = () => resolve();
      v.onerror = () => reject(new Error('Could not read video metadata'));
    });
    const dur = isFinite(v.duration) && v.duration > 0 ? v.duration : 2.0;
    return { url, duration: dur, width: v.videoWidth || 640, height: v.videoHeight || 360 };
  }

  const a = document.createElement('audio');
  a.preload = 'metadata';
  a.src = url;
  await new Promise<void>((resolve, reject) => {
    a.onloadedmetadata = () => resolve();
    a.onerror = () => reject(new Error('Could not read audio metadata'));
  });
  const dur = isFinite(a.duration) && a.duration > 0 ? a.duration : 3.0;
  return { url, duration: dur };
}

export const VideoEditorModal: React.FC<VideoEditorModalProps> = ({
  item,
  file,
  onClose,
  onComplete,
}) => {
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const timelineScrollRef = useRef<HTMLDivElement>(null);
  const addVideoInputRef = useRef<HTMLInputElement>(null);
  const addAudioInputRef = useRef<HTMLInputElement>(null);

  const videoElsRef = useRef<Map<string, HTMLVideoElement>>(new Map());
  const audioElsRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const assetUrlsRef = useRef<string[]>([]);

  const [assets, setAssets] = useState<Record<string, MediaAsset>>({});
  const [tracks, setTracks] = useState<EditorTrack[]>([]);
  const [clips, setClips] = useState<TimelineClip[]>([]);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [playhead, setPlayhead] = useState(0);
  const playheadRef = useRef(0);
  playheadRef.current = playhead;
  const [isPlaying, setIsPlaying] = useState(false);
  const [exportProgress, setExportProgress] = useState<number | null>(null);
  const [stageSize, setStageSize] = useState({ w: 640, h: 360 });
  const [statusNote, setStatusNote] = useState<string | null>(null);

  // Dragging / trimming state on timeline
  const [dragAction, setDragAction] = useState<{
    clipId: string;
    mode: 'move' | 'trim-left' | 'trim-right';
    startX: number;
    startY: number;
    origStart: number;
    origTrackIndex: number;
    origTrimStart: number;
    origTrimEnd: number;
  } | null>(null);
  const [scrubbing, setScrubbing] = useState(false);

  // Clean up object URLs & media pool when closed
  const cleanupMedia = useCallback(() => {
    videoElsRef.current.forEach((v) => {
      v.pause();
      v.src = '';
    });
    videoElsRef.current.clear();
    audioElsRef.current.forEach((a) => {
      a.pause();
      a.src = '';
    });
    audioElsRef.current.clear();
    assetUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    assetUrlsRef.current = [];
  }, []);

  // Load primary video when modal opens
  useEffect(() => {
    if (!file || !item) return;
    let mounted = true;
    cleanupMedia();

    (async () => {
      try {
        const [meta, audioBuf] = await Promise.all([
          probeMediaMetadata(file, 'video'),
          decodeFileAudio(file),
        ]);
        if (!mounted) {
          URL.revokeObjectURL(meta.url);
          return;
        }
        assetUrlsRef.current.push(meta.url);

        const assetId = `asset-main-${Date.now()}`;
        const mainAsset: MediaAsset = {
          id: assetId,
          name: item.name,
          kind: 'video',
          file,
          url: meta.url,
          duration: meta.duration,
          width: meta.width,
          height: meta.height,
          audioBuffer: audioBuf,
        };

        const vEl = document.createElement('video');
        vEl.src = meta.url;
        vEl.playsInline = true;
        vEl.muted = true;
        vEl.preload = 'auto';
        videoElsRef.current.set(assetId, vEl);

        const vTrackId = 'track-video-1';
        const aTrackId = 'track-audio-1';
        const vClipId = `clip-v-${Date.now()}`;

        const initialClips: TimelineClip[] = [
          {
            id: vClipId,
            trackId: vTrackId,
            assetId,
            kind: 'video',
            label: item.name,
            startTime: 0,
            trimStart: 0,
            trimEnd: meta.duration,
            volume: 1,
            muted: false,
          },
        ];

        // If the source video has an audio stream, extract it onto Audio 1 so it can be edited/cut/deleted/moved independently
        if (audioBuf) {
          const aEl = document.createElement('audio');
          aEl.src = meta.url;
          aEl.preload = 'auto';
          const aClipId = `clip-a-${Date.now() + 1}`;
          audioElsRef.current.set(aClipId, aEl);
          initialClips.push({
            id: aClipId,
            trackId: aTrackId,
            assetId,
            kind: 'audio',
            label: `${stripExtension(item.name)} (Sound)`,
            startTime: 0,
            trimStart: 0,
            trimEnd: Math.min(meta.duration, audioBuf.duration || meta.duration),
            volume: 1,
            muted: false,
          });
        }

        setStageSize({ w: meta.width || 640, h: meta.height || 360 });
        setAssets({ [assetId]: mainAsset });
        setTracks([
          { id: vTrackId, kind: 'video', name: 'Video 1' },
          { id: aTrackId, kind: 'audio', name: 'Audio 1' },
        ]);
        setClips(initialClips);
        setSelectedClipId(vClipId);
        setPlayhead(0);
        setIsPlaying(false);
        setStatusNote(null);
      } catch {
        if (mounted) {
          setStatusNote('Could not open this video for editing.');
        }
      }
    })();

    return () => {
      mounted = false;
      cleanupMedia();
    };
  }, [file, item, cleanupMedia]);

  const timelineEnd = useMemo(() => {
    let maxT = 2;
    for (const c of clips) {
      const end = c.startTime + (c.trimEnd - c.trimStart);
      if (end > maxT) maxT = end;
    }
    return maxT;
  }, [clips]);

  const contentEnd = useMemo(() => {
    let maxT = 0;
    for (const c of clips) {
      const end = c.startTime + (c.trimEnd - c.trimStart);
      if (end > maxT) maxT = end;
    }
    return maxT;
  }, [clips]);

  const selectedClip = useMemo(
    () => clips.find((c) => c.id === selectedClipId) || null,
    [clips, selectedClipId]
  );

  // Sync preview frame whenever paused or playhead changes
  const renderPreviewFrameAt = useCallback(
    async (t: number) => {
      const canvas = previewCanvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // Topmost video track that has a clip covering timestamp t
      let activeClip: TimelineClip | null = null;
      for (const tr of tracks) {
        if (tr.kind !== 'video') continue;
        const found = clips.find(
          (c) =>
            c.trackId === tr.id &&
            t >= c.startTime &&
            t < c.startTime + (c.trimEnd - c.trimStart)
        );
        if (found) {
          activeClip = found;
          break;
        }
      }

      if (!activeClip) {
        ctx.fillStyle = '#020617';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        return;
      }

      const vEl = videoElsRef.current.get(activeClip.assetId);
      if (!vEl) return;

      const sourceTime = activeClip.trimStart + (t - activeClip.startTime);
      if (Math.abs(vEl.currentTime - sourceTime) > 0.04) {
        vEl.currentTime = Math.max(0, sourceTime);
        if (!isPlaying) {
          await new Promise<void>((resolve) => {
            const onSeeked = () => {
              vEl.removeEventListener('seeked', onSeeked);
              resolve();
            };
            vEl.addEventListener('seeked', onSeeked);
            setTimeout(() => {
              vEl.removeEventListener('seeked', onSeeked);
              resolve();
            }, 90);
          });
        }
      }

      ctx.fillStyle = '#020617';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      if (vEl.readyState >= 2) {
        const vw = vEl.videoWidth || canvas.width;
        const vh = vEl.videoHeight || canvas.height;
        const scale = Math.min(canvas.width / vw, canvas.height / vh);
        const dw = vw * scale;
        const dh = vh * scale;
        ctx.drawImage(vEl, (canvas.width - dw) / 2, (canvas.height - dh) / 2, dw, dh);
      }
    },
    [tracks, clips, isPlaying]
  );

  useEffect(() => {
    if (!isPlaying) {
      renderPreviewFrameAt(playhead);
    }
  }, [playhead, isPlaying, renderPreviewFrameAt]);

  // Real-time composited playback loop (video cuts + multi-line audio clips)
  useEffect(() => {
    if (!isPlaying) {
      videoElsRef.current.forEach((v) => v.pause());
      audioElsRef.current.forEach((a) => a.pause());
      return;
    }

    let rafId = 0;
    let lastTs = performance.now();
    let currentT = playheadRef.current >= contentEnd && contentEnd > 0 ? 0 : playheadRef.current;
    if (currentT !== playheadRef.current) setPlayhead(0);

    const step = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      currentT += dt;

      if (currentT >= Math.max(0.2, contentEnd)) {
        setPlayhead(0);
        setIsPlaying(false);
        return;
      }

      setPlayhead(currentT);

      // Active video frame
      let activeVClip: TimelineClip | null = null;
      for (const tr of tracks) {
        if (tr.kind !== 'video') continue;
        const found = clips.find(
          (c) =>
            c.trackId === tr.id &&
            currentT >= c.startTime &&
            currentT < c.startTime + (c.trimEnd - c.trimStart)
        );
        if (found) {
          activeVClip = found;
          break;
        }
      }

      const canvas = previewCanvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (canvas && ctx) {
        if (activeVClip) {
          const vEl = videoElsRef.current.get(activeVClip.assetId);
          if (vEl) {
            const hasExtracted = Boolean(assets[activeVClip.assetId]?.audioBuffer);
            vEl.muted = hasExtracted || activeVClip.muted;
            vEl.volume = Math.max(0, Math.min(1, activeVClip.volume));
            const targetTime = activeVClip.trimStart + (currentT - activeVClip.startTime);
            if (Math.abs(vEl.currentTime - targetTime) > 0.16) {
              vEl.currentTime = Math.max(0, targetTime);
            }
            if (vEl.paused) vEl.play().catch(() => {});
            ctx.fillStyle = '#020617';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            if (vEl.readyState >= 2) {
              const vw = vEl.videoWidth || canvas.width;
              const vh = vEl.videoHeight || canvas.height;
              const scale = Math.min(canvas.width / vw, canvas.height / vh);
              const dw = vw * scale;
              const dh = vh * scale;
              ctx.drawImage(vEl, (canvas.width - dw) / 2, (canvas.height - dh) / 2, dw, dh);
            }
          }
        } else {
          ctx.fillStyle = '#020617';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }
      }

      // Pause non-active videos
      videoElsRef.current.forEach((v, id) => {
        if (activeVClip?.assetId !== id && !v.paused) {
          v.pause();
        }
      });

      // Sync audio clips (original sound + user music/SFX)
      for (const c of clips) {
        if (c.kind !== 'audio') continue;
        const aEl = audioElsRef.current.get(c.id);
        if (!aEl) continue;
        const end = c.startTime + (c.trimEnd - c.trimStart);
        if (currentT >= c.startTime && currentT < end && !c.muted && c.volume > 0) {
          const targetA = c.trimStart + (currentT - c.startTime);
          aEl.volume = Math.max(0, Math.min(1, c.volume));
          if (Math.abs(aEl.currentTime - targetA) > 0.18) {
            aEl.currentTime = Math.max(0, targetA);
          }
          if (aEl.paused) aEl.play().catch(() => {});
        } else if (!aEl.paused) {
          aEl.pause();
        }
      }

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(rafId);
      videoElsRef.current.forEach((v) => v.pause());
      audioElsRef.current.forEach((a) => a.pause());
    };
  }, [isPlaying, tracks, clips, contentEnd, assets]);

  useEffect(() => {
    const onVis = () => {
      if (document.hidden) {
        setIsPlaying(false);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  // Split clip at playhead
  const handleSplitAtPlayhead = useCallback(() => {
    const target =
      (selectedClip &&
      playhead > selectedClip.startTime + 0.08 &&
      playhead < selectedClip.startTime + (selectedClip.trimEnd - selectedClip.trimStart) - 0.08
        ? selectedClip
        : clips.find(
            (c) =>
              playhead > c.startTime + 0.08 &&
              playhead < c.startTime + (c.trimEnd - c.trimStart) - 0.08
          )) || null;

    if (!target) {
      setStatusNote('Move the playhead inside a clip to cut it');
      setTimeout(() => setStatusNote(null), 1800);
      return;
    }

    const offsetInClip = playhead - target.startTime;
    const splitPointInSource = target.trimStart + offsetInClip;

    const leftClip: TimelineClip = {
      ...target,
      trimEnd: splitPointInSource,
    };
    const rightId = `clip-split-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    const rightClip: TimelineClip = {
      ...target,
      id: rightId,
      startTime: playhead,
      trimStart: splitPointInSource,
    };

    if (target.kind === 'audio') {
      const asset = assets[target.assetId];
      if (asset) {
        const aEl = document.createElement('audio');
        aEl.src = asset.url;
        aEl.preload = 'auto';
        audioElsRef.current.set(rightId, aEl);
      }
    }

    setClips((prev) => prev.flatMap((c) => (c.id === target.id ? [leftClip, rightClip] : [c])));
    setSelectedClipId(rightId);
  }, [selectedClip, clips, playhead, assets]);

  // Delete selected clip
  const handleDeleteSelectedClip = useCallback(() => {
    if (!selectedClipId) return;
    const aEl = audioElsRef.current.get(selectedClipId);
    if (aEl) {
      aEl.pause();
      audioElsRef.current.delete(selectedClipId);
    }
    setClips((prev) => prev.filter((c) => c.id !== selectedClipId));
    setSelectedClipId(null);
  }, [selectedClipId]);

  // Keyboard shortcuts (Space to play/pause, Backspace/Delete to remove clip, S to cut)
  useEffect(() => {
    if (!file) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if (e.key === 'Backspace' || e.key === 'Delete') {
        handleDeleteSelectedClip();
      } else if (e.key.toLowerCase() === 's') {
        handleSplitAtPlayhead();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [file, handleDeleteSelectedClip, handleSplitAtPlayhead]);

  // Dragging clips back and forth & trimming handles
  useEffect(() => {
    if (!dragAction) return;
    const onMove = (e: PointerEvent) => {
      const dxSec = (e.clientX - dragAction.startX) / PX_PER_SEC;
      const dyRows = Math.round((e.clientY - dragAction.startY) / 48);
      setClips((prev) =>
        prev.map((c) => {
          if (c.id !== dragAction.clipId) return c;
          const assetDur = assets[c.assetId]?.duration ?? c.trimEnd;

          if (dragAction.mode === 'move') {
            const siblingTracks = tracks.filter((t) => t.kind === c.kind);
            const targetIdx = Math.max(
              0,
              Math.min(siblingTracks.length - 1, dragAction.origTrackIndex + dyRows)
            );
            const nextTrackId = siblingTracks[targetIdx]?.id ?? c.trackId;
            const desiredStart = Math.max(0, round2(dragAction.origStart + dxSec));

            if (c.kind === 'video') {
              const clipDur = Math.max(MIN_CLIP_DUR, round2(c.trimEnd - c.trimStart));
              const others = prev.filter((o) => o.trackId === nextTrackId && o.id !== c.id);
              const safeStart = findNearestNonOverlappingStart(desiredStart, clipDur, others);
              return {
                ...c,
                trackId: nextTrackId,
                startTime: safeStart,
              };
            }

            return {
              ...c,
              trackId: nextTrackId,
              startTime: desiredStart,
            };
          }

          if (dragAction.mode === 'trim-left') {
            let minStartAllowed = 0;
            if (c.kind === 'video') {
              const prevEnd = prev
                .filter((o) => o.trackId === c.trackId && o.id !== c.id && o.startTime < dragAction.origStart)
                .reduce(
                  (m, o) => Math.max(m, round2(o.startTime + (o.trimEnd - o.trimStart))),
                  0
                );
              minStartAllowed = prevEnd;
            }
            const maxDelta = dragAction.origTrimEnd - dragAction.origTrimStart - MIN_CLIP_DUR;
            const minDelta = Math.max(
              -dragAction.origTrimStart,
              minStartAllowed - dragAction.origStart
            );
            const clamped = Math.max(minDelta, Math.min(maxDelta, dxSec));
            return {
              ...c,
              startTime: round2(dragAction.origStart + clamped),
              trimStart: round2(dragAction.origTrimStart + clamped),
            };
          }

          // trim-right
          let maxClipDur = assetDur - dragAction.origTrimStart;
          if (c.kind === 'video') {
            const nextStart = prev
              .filter((o) => o.trackId === c.trackId && o.id !== c.id && o.startTime >= dragAction.origStart)
              .reduce((m, o) => Math.min(m, o.startTime), Infinity);
            if (isFinite(nextStart)) {
              maxClipDur = Math.min(maxClipDur, Math.max(MIN_CLIP_DUR, nextStart - dragAction.origStart));
            }
          }
          const maxEnd = Math.min(assetDur, dragAction.origTrimStart + maxClipDur);
          const nextEnd = Math.max(
            dragAction.origTrimStart + MIN_CLIP_DUR,
            Math.min(maxEnd, dragAction.origTrimEnd + dxSec)
          );
          return { ...c, trimEnd: round2(nextEnd) };
        })
      );
    };
    const onUp = () => setDragAction(null);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [dragAction, assets, tracks]);

  const scrubToClientX = useCallback(
    (clientX: number) => {
      const box = timelineScrollRef.current;
      if (!box) return;
      const rect = box.getBoundingClientRect();
      const x = clientX - rect.left + box.scrollLeft;
      const t = Math.max(0, Math.min(timelineEnd + 2, x / PX_PER_SEC));
      setPlayhead(Number(t.toFixed(2)));
    },
    [timelineEnd]
  );

  useEffect(() => {
    if (!scrubbing) return;
    const onMove = (e: PointerEvent) => scrubToClientX(e.clientX);
    const onUp = () => setScrubbing(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [scrubbing, scrubToClientX]);

  // Add user's own video clip or sound/music
  const handleAddMediaFiles = async (fileList: FileList, kind: TrackKind) => {
    const incoming = Array.from(fileList);
    for (const f of incoming) {
      try {
        const [meta, audioBuf] = await Promise.all([
          probeMediaMetadata(f, kind),
          decodeFileAudio(f),
        ]);
        assetUrlsRef.current.push(meta.url);
        const assetId = `asset-${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
        const asset: MediaAsset = {
          id: assetId,
          name: f.name,
          kind,
          file: f,
          url: meta.url,
          duration: meta.duration,
          width: meta.width,
          height: meta.height,
          audioBuffer: audioBuf,
        };
        setAssets((prev) => ({ ...prev, [assetId]: asset }));

        if (kind === 'video') {
          const vEl = document.createElement('video');
          vEl.src = meta.url;
          vEl.playsInline = true;
          vEl.muted = true;
          vEl.preload = 'auto';
          videoElsRef.current.set(assetId, vEl);

          const vTrack = tracks.find((t) => t.kind === 'video') || {
            id: `track-video-${Date.now()}`,
            kind: 'video' as const,
            name: 'Video 1',
          };
          if (!tracks.some((t) => t.id === vTrack.id)) {
            setTracks((prev) => [vTrack, ...prev]);
          }

          const clipId = `clip-v-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
          const baseVClip: TimelineClip = {
            id: clipId,
            trackId: vTrack.id,
            assetId,
            kind: 'video',
            label: f.name,
            startTime: 0,
            trimStart: 0,
            trimEnd: meta.duration,
            volume: 1,
            muted: false,
          };

          const aTrack = audioBuf ? tracks.find((t) => t.kind === 'audio') : undefined;
          let aClipTemplate: TimelineClip | null = null;
          if (audioBuf && aTrack) {
            const aEl = document.createElement('audio');
            aEl.src = meta.url;
            aEl.preload = 'auto';
            const aClipId = `clip-a-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
            audioElsRef.current.set(aClipId, aEl);
            aClipTemplate = {
              id: aClipId,
              trackId: aTrack.id,
              assetId,
              kind: 'audio',
              label: `${stripExtension(f.name)} (Sound)`,
              startTime: 0,
              trimStart: 0,
              trimEnd: Math.min(meta.duration, audioBuf.duration || meta.duration),
              volume: 1,
              muted: false,
            };
          }

          setClips((prev) => {
            const trackClips = prev.filter((c) => c.trackId === vTrack.id);
            const nextEndT = trackClips.reduce(
              (m, c) => Math.max(m, round2(c.startTime + (c.trimEnd - c.trimStart))),
              0
            );
            const nextList: TimelineClip[] = [
              ...prev,
              { ...baseVClip, startTime: nextEndT },
            ];
            if (aClipTemplate) {
              nextList.push({ ...aClipTemplate, startTime: nextEndT });
            }
            return nextList;
          });
          setSelectedClipId(clipId);
        } else {
          const aTrack = tracks.find((t) => t.kind === 'audio') || {
            id: `track-audio-${Date.now()}`,
            kind: 'audio' as const,
            name: 'Audio 1',
          };
          if (!tracks.some((t) => t.id === aTrack.id)) {
            setTracks((prev) => [...prev, aTrack]);
          }

          const aClipId = `clip-a-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
          const aEl = document.createElement('audio');
          aEl.src = meta.url;
          aEl.preload = 'auto';
          audioElsRef.current.set(aClipId, aEl);

          setClips((prev) => [
            ...prev,
            {
              id: aClipId,
              trackId: aTrack.id,
              assetId,
              kind: 'audio',
              label: f.name,
              startTime: Number(playhead.toFixed(2)),
              trimStart: 0,
              trimEnd: meta.duration,
              volume: 1,
              muted: false,
            },
          ]);
          setSelectedClipId(aClipId);
        }
      } catch {
        setStatusNote(`Could not load ${f.name}`);
        setTimeout(() => setStatusNote(null), 2000);
      }
    }
  };

  const handleAddTrack = (kind: TrackKind) => {
    const count = tracks.filter((t) => t.kind === kind).length + 1;
    const newTrack: EditorTrack = {
      id: `track-${kind}-${Date.now()}`,
      kind,
      name: `${kind === 'video' ? 'Video' : 'Audio'} ${count}`,
    };
    setTracks((prev) =>
      kind === 'video'
        ? [...prev.filter((t) => t.kind === 'video'), newTrack, ...prev.filter((t) => t.kind === 'audio')]
        : [...prev, newTrack]
    );
  };

  const handleDeleteTrack = (trackId: string) => {
    if (tracks.length <= 1) return;
    setClips((prev) => {
      prev.forEach((c) => {
        if (c.trackId === trackId) {
          const a = audioElsRef.current.get(c.id);
          if (a) {
            a.pause();
            audioElsRef.current.delete(c.id);
          }
        }
      });
      return prev.filter((c) => c.trackId !== trackId);
    });
    setTracks((prev) => prev.filter((t) => t.id !== trackId));
  };

  const moveClipToTrack = (clipId: string, nextTrackId: string) => {
    setClips((prev) =>
      prev.map((c) => {
        if (c.id !== clipId) return c;
        if (c.kind === 'video') {
          const clipDur = Math.max(MIN_CLIP_DUR, round2(c.trimEnd - c.trimStart));
          const others = prev.filter((o) => o.trackId === nextTrackId && o.id !== c.id);
          const safeStart = findNearestNonOverlappingStart(c.startTime, clipDur, others);
          return { ...c, trackId: nextTrackId, startTime: safeStart };
        }
        return { ...c, trackId: nextTrackId };
      })
    );
  };

  // Export edited timeline (cut/moved video + mixed audio)
  const handleExport = async () => {
    if (!item || contentEnd <= 0.05) {
      setStatusNote('Add at least one clip before exporting');
      return;
    }

    setIsPlaying(false);
    setExportProgress(2);

    const outDuration = Math.min(60, Math.max(0.25, contentEnd));
    const width = Math.max(2, Math.floor(Math.min(1280, stageSize.w) / 2) * 2);
    const height = Math.max(2, Math.floor(((width / stageSize.w) * stageSize.h) / 2) * 2);

    const offCanvas = document.createElement('canvas');
    offCanvas.width = width;
    offCanvas.height = height;
    const ctx = offCanvas.getContext('2d')!;

    // Mix all unmuted audio clips via OfflineAudioContext
    const activeAudioClips = clips.filter(
      (c) => c.kind === 'audio' && !c.muted && c.volume > 0 && assets[c.assetId]?.audioBuffer
    );

    let mixedAudio: AudioBuffer | null = null;
    const sampleRate = 44100;
    if (activeAudioClips.length > 0 && typeof OfflineAudioContext !== 'undefined') {
      const offline = new OfflineAudioContext(2, Math.ceil(outDuration * sampleRate), sampleRate);
      for (const c of activeAudioClips) {
        const buf = assets[c.assetId]?.audioBuffer;
        if (!buf) continue;
        const src = offline.createBufferSource();
        src.buffer = buf;
        const gain = offline.createGain();
        gain.gain.value = c.volume;
        src.connect(gain);
        gain.connect(offline.destination);
        const dur = Math.max(0.05, Math.min(c.trimEnd - c.trimStart, outDuration - c.startTime));
        if (c.startTime < outDuration) {
          src.start(c.startTime, c.trimStart, dur);
        }
      }
      mixedAudio = await offline.startRendering();
    }

    const drawTimelineAt = async (t: number) => {
      let activeClip: TimelineClip | null = null;
      for (const tr of tracks) {
        if (tr.kind !== 'video') continue;
        const found = clips.find(
          (c) =>
            c.trackId === tr.id &&
            t >= c.startTime &&
            t < c.startTime + (c.trimEnd - c.trimStart)
        );
        if (found) {
          activeClip = found;
          break;
        }
      }

      ctx.fillStyle = '#020617';
      ctx.fillRect(0, 0, width, height);
      if (!activeClip) return;

      const vEl = videoElsRef.current.get(activeClip.assetId);
      if (!vEl) return;
      const srcT = activeClip.trimStart + (t - activeClip.startTime);
      if (Math.abs(vEl.currentTime - srcT) > 0.025) {
        vEl.currentTime = Math.max(0, srcT);
        await new Promise<void>((resolve) => {
          const done = () => {
            vEl.removeEventListener('seeked', done);
            resolve();
          };
          vEl.addEventListener('seeked', done);
          setTimeout(done, 120);
        });
      }
      if (vEl.readyState >= 2) {
        const vw = vEl.videoWidth || width;
        const vh = vEl.videoHeight || height;
        const sc = Math.min(width / vw, height / vh);
        const dw = vw * sc;
        const dh = vh * sc;
        ctx.drawImage(vEl, (width - dw) / 2, (height - dh) / 2, dw, dh);
      }
    };

    try {
      const canUseVideoEncoder =
        typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';

      let audioCodecMode: 'aac' | 'opus' | null = null;
      if (mixedAudio && typeof AudioEncoder !== 'undefined') {
        const aacSup = await AudioEncoder.isConfigSupported({
          codec: 'mp4a.40.2',
          numberOfChannels: 2,
          sampleRate,
          bitrate: 128_000,
        }).catch(() => ({ supported: false }));
        if (aacSup.supported) {
          audioCodecMode = 'aac';
        } else {
          const opusSup = await AudioEncoder.isConfigSupported({
            codec: 'opus',
            numberOfChannels: 2,
            sampleRate: 48000,
            bitrate: 128_000,
          }).catch(() => ({ supported: false }));
          if (opusSup.supported) audioCodecMode = 'opus';
        }
      }

      if (canUseVideoEncoder && (!mixedAudio || audioCodecMode !== null)) {
        const vSup = await VideoEncoder.isConfigSupported({
          codec: 'avc1.42001f',
          width,
          height,
          bitrate: 2_200_000,
          framerate: 24,
        });

        if (vSup.supported) {
          const encodeRate = audioCodecMode === 'opus' ? 48000 : sampleRate;
          let finalMixed = mixedAudio;
          if (mixedAudio && audioCodecMode === 'opus' && mixedAudio.sampleRate !== 48000) {
            const resampler = new OfflineAudioContext(
              2,
              Math.ceil(outDuration * 48000),
              48000
            );
            const src = resampler.createBufferSource();
            src.buffer = mixedAudio;
            src.connect(resampler.destination);
            src.start(0);
            finalMixed = await resampler.startRendering();
          }

          const muxer = new Muxer({
            target: new ArrayBufferTarget(),
            video: { codec: 'avc', width, height },
            audio:
              finalMixed && audioCodecMode
                ? { codec: audioCodecMode, numberOfChannels: 2, sampleRate: encodeRate }
                : undefined,
            fastStart: 'in-memory',
          });

          const vEnc = new VideoEncoder({
            output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
            error: () => {},
          });
          vEnc.configure({
            codec: 'avc1.42001f',
            width,
            height,
            bitrate: 2_200_000,
            framerate: 24,
          });

          let aEnc: AudioEncoder | null = null;
          if (finalMixed && audioCodecMode) {
            aEnc = new AudioEncoder({
              output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
              error: () => {},
            });
            aEnc.configure({
              codec: audioCodecMode === 'aac' ? 'mp4a.40.2' : 'opus',
              numberOfChannels: 2,
              sampleRate: encodeRate,
              bitrate: 128_000,
            });

            const ch0 = finalMixed.getChannelData(0);
            const ch1 = finalMixed.numberOfChannels > 1 ? finalMixed.getChannelData(1) : ch0;
            const chunkSamples = encodeRate; // 1s chunks planar f32
            for (let offset = 0; offset < finalMixed.length; offset += chunkSamples) {
              const count = Math.min(chunkSamples, finalMixed.length - offset);
              const planar = new Float32Array(count * 2);
              planar.set(ch0.subarray(offset, offset + count), 0);
              planar.set(ch1.subarray(offset, offset + count), count);
              const audioData = new AudioData({
                format: 'f32-planar',
                sampleRate: encodeRate,
                numberOfFrames: count,
                numberOfChannels: 2,
                timestamp: Math.round((offset / encodeRate) * 1_000_000),
                data: planar,
              });
              aEnc.encode(audioData);
              audioData.close();
            }
            await aEnc.flush();
            aEnc.close();
          }

          const fps = 24;
          const totalFrames = Math.max(2, Math.round(outDuration * fps));
          const frameUs = Math.round(1_000_000 / fps);
          for (let i = 0; i < totalFrames; i++) {
            await drawTimelineAt(Math.min(outDuration - 0.01, i / fps));
            const vf = new VideoFrame(offCanvas, { timestamp: i * frameUs, duration: frameUs });
            vEnc.encode(vf, { keyFrame: i % 24 === 0 });
            vf.close();
            setExportProgress(Math.round(((i + 1) / totalFrames) * 95));
          }

          await vEnc.flush();
          vEnc.close();
          muxer.finalize();

          const mp4Blob = new Blob([muxer.target.buffer], { type: 'video/mp4' });
          setExportProgress(null);
          onComplete(mp4Blob, `${stripExtension(item.name)} edited.mp4`);
          return;
        }
      }

      // Real-time MediaRecorder fallback (WebM with mixed WebAudio + Canvas)
      const stream = offCanvas.captureStream(24);
      const liveAC = new AudioContext();
      const dest = liveAC.createMediaStreamDestination();
      if (mixedAudio) {
        const src = liveAC.createBufferSource();
        src.buffer = mixedAudio;
        src.connect(dest);
        src.start(0);
        dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
      }

      const mime =
        ['video/webm;codecs=vp8,opus', 'video/webm'].find((m) =>
          MediaRecorder.isTypeSupported(m)
        ) || 'video/webm';
      const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 2_000_000 });
      const parts: BlobPart[] = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) parts.push(e.data);
      };
      const finished = new Promise<Blob>((resolve) => {
        rec.onstop = () => resolve(new Blob(parts, { type: 'video/webm' }));
      });

      rec.start(100);
      const startWall = performance.now();
      while (true) {
        const elapsed = (performance.now() - startWall) / 1000;
        if (elapsed >= outDuration) break;
        await drawTimelineAt(elapsed);
        setExportProgress(Math.min(96, Math.round((elapsed / outDuration) * 95)));
        await new Promise((r) => setTimeout(r, 38));
      }
      rec.stop();
      const webmBlob = await finished;
      await liveAC.close().catch(() => {});
      setExportProgress(null);
      onComplete(webmBlob, `${stripExtension(item.name)} edited.webm`);
    } catch {
      setExportProgress(null);
      setStatusNote('Export encountered an issue with this video');
    }
  };

  if (!item || !file) return null;

  const videoTracks = tracks.filter((t) => t.kind === 'video');
  const audioTracks = tracks.filter((t) => t.kind === 'audio');
  const totalWidthPx = Math.max(760, Math.ceil((timelineEnd + 2.5) * PX_PER_SEC));
  const tickCount = Math.ceil(totalWidthPx / PX_PER_SEC);

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-2xl flex flex-col justify-between p-4 sm:p-5 text-white select-none">
      {/* Hidden File Inputs */}
      <input
        ref={addVideoInputRef}
        type="file"
        accept="video/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) {
            handleAddMediaFiles(e.target.files, 'video');
            e.target.value = '';
          }
        }}
      />
      <input
        ref={addAudioInputRef}
        type="file"
        accept="audio/*,video/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) {
            handleAddMediaFiles(e.target.files, 'audio');
            e.target.value = '';
          }
        }}
      />

      {/* Top Bar */}
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center transition-colors cursor-pointer"
            aria-label="Close Video Editor"
          >
            <X className="w-4 h-4" />
          </button>
          <div>
            <h2 className="text-sm font-semibold leading-tight">Edit Video</h2>
            <p className="text-[11px] text-white/55 truncate max-w-[200px]">{item.name}</p>
          </div>
        </div>

        {/* Basic Cut, Sound, & Track Toolbar */}
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={handleSplitAtPlayhead}
            title="Split clip at playhead (S)"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/12 hover:bg-white/20 border border-white/15 text-xs font-medium cursor-pointer transition-colors"
          >
            <Scissors className="w-3.5 h-3.5" />
            Cut
          </button>

          <button
            type="button"
            onClick={handleDeleteSelectedClip}
            disabled={!selectedClipId}
            title="Delete selected clip (Backspace)"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/12 hover:bg-rose-500/80 border border-white/15 text-xs font-medium cursor-pointer transition-colors disabled:opacity-40 disabled:pointer-events-none"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Delete
          </button>

          <button
            type="button"
            onClick={() => addVideoInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/12 hover:bg-white/20 border border-white/15 text-xs font-medium cursor-pointer transition-colors"
          >
            <Film className="w-3.5 h-3.5" />
            + Video
          </button>

          <button
            type="button"
            onClick={() => addAudioInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/12 hover:bg-white/20 border border-white/15 text-xs font-medium cursor-pointer transition-colors"
          >
            <Music className="w-3.5 h-3.5" />
            + Sound / Music
          </button>

          {selectedClip && (
            <div className="flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-white/15">
              <button
                type="button"
                onClick={() =>
                  setClips((prev) =>
                    prev.map((c) => (c.id === selectedClip.id ? { ...c, muted: !c.muted } : c))
                  )
                }
                title={selectedClip.muted ? 'Unmute Sound' : 'Mute Sound'}
                className="text-white/90 hover:text-white cursor-pointer"
              >
                {selectedClip.muted || selectedClip.volume === 0 ? (
                  <VolumeX className="w-3.5 h-3.5 text-rose-400" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={1.5}
                step={0.05}
                value={selectedClip.muted ? 0 : selectedClip.volume}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  setClips((prev) =>
                    prev.map((c) =>
                      c.id === selectedClip.id ? { ...c, volume: val, muted: val === 0 } : c
                    )
                  );
                }}
                className="w-20 accent-[#1a6ef5] cursor-pointer"
              />
              <span className="font-mono text-[11px] text-white/75 w-8 text-right tabular-nums">
                {selectedClip.muted ? '0%' : `${Math.round(selectedClip.volume * 100)}%`}
              </span>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={handleExport}
          disabled={exportProgress !== null}
          className="px-4 py-1.5 rounded-full bg-white text-slate-900 text-xs font-semibold hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-60 shrink-0"
        >
          {exportProgress !== null ? `Exporting ${exportProgress}%` : 'Export'}
        </button>
      </div>

      {statusNote && (
        <div className="self-center px-3 py-1 rounded-full bg-slate-900/90 border border-white/15 text-xs text-white/90">
          {statusNote}
        </div>
      )}

      {/* Video Stage + Transport */}
      <div className="flex-1 min-h-0 flex flex-col items-center justify-center py-3 gap-2.5">
        <div
          className="relative w-full max-w-2xl max-h-[38vh] bg-slate-950 rounded-xl overflow-hidden border border-white/12 shadow-2xl flex items-center justify-center"
          style={{ aspectRatio: `${stageSize.w} / ${stageSize.h}` }}
        >
          <canvas
            ref={previewCanvasRef}
            width={stageSize.w}
            height={stageSize.h}
            className="w-full h-full object-contain"
          />
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setPlayhead(0);
            }}
            className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 cursor-pointer"
            title="Jump to start"
          >
            <SkipBack className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setIsPlaying((p) => !p)}
            className="w-8 h-8 rounded-full bg-[#1a6ef5] hover:bg-blue-500 flex items-center justify-center cursor-pointer shadow-lg"
            title="Play / Pause (Space)"
          >
            {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
          </button>
          <span className="font-mono text-xs text-white/80 tabular-nums">
            {formatTime(playhead)} / {formatTime(contentEnd)}
          </span>
        </div>
      </div>

      {/* Multi-Line Timeline */}
      <div className="bg-slate-900/85 border border-white/15 rounded-2xl overflow-hidden flex flex-col max-h-[34vh]">
        <div className="flex items-center justify-between px-3.5 py-2 border-b border-white/10 text-[11px] text-white/65">
          <span>Drag clips back &amp; forth · Trim edges · Press Cut (S) at playhead</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleAddTrack('video')}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/10 hover:bg-white/20 text-white/85 cursor-pointer"
            >
              <Plus className="w-3 h-3" /> Video Line
            </button>
            <button
              type="button"
              onClick={() => handleAddTrack('audio')}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/10 hover:bg-white/20 text-white/85 cursor-pointer"
            >
              <Plus className="w-3 h-3" /> Audio Line
            </button>
          </div>
        </div>

        <div className="flex flex-1 min-h-0 overflow-hidden">
          {/* Track Headers Column */}
          <div className="w-32 shrink-0 border-r border-white/10 bg-slate-950/40 flex flex-col">
            <div className="h-6 border-b border-white/10 px-2.5 flex items-center text-[10px] font-mono text-white/45">
              TRACKS
            </div>
            {tracks.map((tr) => (
              <div
                key={tr.id}
                className="h-12 border-b border-white/10 px-2.5 flex items-center justify-between gap-1 text-xs"
              >
                <div className="flex items-center gap-1.5 truncate">
                  {tr.kind === 'video' ? (
                    <Film className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                  ) : (
                    <Music className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  )}
                  <span className="truncate font-medium text-white/85">{tr.name}</span>
                </div>
                {tracks.length > 1 && (
                  <button
                    type="button"
                    onClick={() => handleDeleteTrack(tr.id)}
                    title={`Delete ${tr.name}`}
                    className="p-0.5 rounded text-white/40 hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            ))}
          </div>

          {/* Scrollable Tracks & Playhead */}
          <div ref={timelineScrollRef} className="flex-1 overflow-x-auto overflow-y-auto relative">
            <div className="relative" style={{ width: totalWidthPx }}>
              {/* Clickable Time Ruler */}
              <div
                onPointerDown={(e) => {
                  setIsPlaying(false);
                  setScrubbing(true);
                  scrubToClientX(e.clientX);
                }}
                className="h-6 border-b border-white/10 bg-slate-950/30 relative cursor-ew-resize"
              >
                {Array.from({ length: tickCount }).map((_, sec) => (
                  <div
                    key={sec}
                    style={{ left: sec * PX_PER_SEC }}
                    className="absolute top-0 bottom-0 border-l border-white/15 pl-1 flex items-center text-[10px] font-mono text-white/45"
                  >
                    {sec}s
                  </div>
                ))}
              </div>

              {/* Track Lanes */}
              {tracks.map((tr) => {
                const laneClips = clips.filter((c) => c.trackId === tr.id);
                const siblingTracks = tr.kind === 'video' ? videoTracks : audioTracks;

                return (
                  <div
                    key={tr.id}
                    onClick={() => setSelectedClipId(null)}
                    className="h-12 border-b border-white/10 relative bg-slate-900/40"
                  >
                    {laneClips.map((clip) => {
                      const dur = Math.max(MIN_CLIP_DUR, clip.trimEnd - clip.trimStart);
                      const isSelected = selectedClipId === clip.id;
                      const bgClass =
                        clip.kind === 'video'
                          ? isSelected
                            ? 'bg-blue-600/90 border-white'
                            : 'bg-blue-600/60 border-blue-300/40 hover:bg-blue-600/75'
                          : isSelected
                            ? 'bg-emerald-600/90 border-white'
                            : 'bg-emerald-600/55 border-emerald-300/40 hover:bg-emerald-600/70';

                      return (
                        <div
                          key={clip.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedClipId(clip.id);
                          }}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            setSelectedClipId(clip.id);
                            const siblingIdx = siblingTracks.findIndex((st) => st.id === tr.id);
                            setDragAction({
                              clipId: clip.id,
                              mode: 'move',
                              startX: e.clientX,
                              startY: e.clientY,
                              origStart: clip.startTime,
                              origTrackIndex: Math.max(0, siblingIdx),
                              origTrimStart: clip.trimStart,
                              origTrimEnd: clip.trimEnd,
                            });
                          }}
                          style={{
                            left: clip.startTime * PX_PER_SEC,
                            width: Math.max(26, dur * PX_PER_SEC),
                          }}
                          className={`absolute top-1.5 bottom-1.5 rounded-lg border px-2 flex items-center justify-between gap-1 cursor-grab active:cursor-grabbing overflow-hidden ${bgClass}`}
                        >
                          {/* Left Trim Handle */}
                          <div
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              setSelectedClipId(clip.id);
                              setDragAction({
                                clipId: clip.id,
                                mode: 'trim-left',
                                startX: e.clientX,
                                startY: e.clientY,
                                origStart: clip.startTime,
                                origTrackIndex: 0,
                                origTrimStart: clip.trimStart,
                                origTrimEnd: clip.trimEnd,
                              });
                            }}
                            className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-white/40"
                          />

                          <span className="text-[11px] font-medium truncate pl-1 pointer-events-none">
                            {clip.label}
                          </span>

                          <div className="flex items-center gap-1 shrink-0">
                            {clip.muted && <VolumeX className="w-3 h-3 text-rose-200" />}
                            {siblingTracks.length > 1 && isSelected && (
                              <select
                                value={clip.trackId}
                                onClick={(e) => e.stopPropagation()}
                                onPointerDown={(e) => e.stopPropagation()}
                                onChange={(e) => moveClipToTrack(clip.id, e.target.value)}
                                className="bg-slate-950/60 text-[10px] rounded px-1 py-0.5 border border-white/20 cursor-pointer"
                              >
                                {siblingTracks.map((st) => (
                                  <option key={st.id} value={st.id}>
                                    {st.name}
                                  </option>
                                ))}
                              </select>
                            )}
                            <span className="font-mono text-[10px] text-white/75 pointer-events-none">
                              {dur.toFixed(1)}s
                            </span>
                          </div>

                          {/* Right Trim Handle */}
                          <div
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              setSelectedClipId(clip.id);
                              setDragAction({
                                clipId: clip.id,
                                mode: 'trim-right',
                                startX: e.clientX,
                                startY: e.clientY,
                                origStart: clip.startTime,
                                origTrackIndex: 0,
                                origTrimStart: clip.trimStart,
                                origTrimEnd: clip.trimEnd,
                              });
                            }}
                            className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-white/40"
                          />
                        </div>
                      );
                    })}
                  </div>
                );
              })}

              {/* Playhead Line */}
              <div
                style={{ left: playhead * PX_PER_SEC }}
                className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_8px_rgba(255,255,255,0.9)] pointer-events-none z-20"
              >
                <div className="w-2.5 h-2.5 -ml-[4px] bg-white rotate-45 rounded-[1px]" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
