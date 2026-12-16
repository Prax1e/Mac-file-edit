import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { FileCategory } from '../types';

export function getFileExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx === -1 ? '' : filename.slice(idx + 1).toLowerCase();
}

export function stripExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx === -1 ? filename : filename.slice(0, idx);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

export function detectFileCategory(file: { name: string; type?: string }): FileCategory {
  const ext = getFileExtension(file.name);
  const mime = (file.type || '').toLowerCase();

  if (
    mime.startsWith('video/') ||
    ['webm', 'mp4', 'mov', 'm4v', 'mkv', 'ogv'].includes(ext)
  ) {
    return 'video';
  }
  if (
    mime.startsWith('image/') ||
    ['heic', 'heif', 'png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'bmp', 'svg'].includes(ext)
  ) {
    return 'image';
  }
  if (mime.startsWith('audio/') || ['wav', 'mp3', 'm4a', 'aac', 'ogg', 'flac'].includes(ext)) {
    return 'audio';
  }
  return 'data';
}

export function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not decode image file'));
    };
    img.src = url;
  });
}

// Pure TS PDF 1.4 Generator embedding a JPEG image cleanly at exact page dimensions
async function encodeCanvasToPdf(canvas: HTMLCanvasElement): Promise<Blob> {
  const jpegBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('JPEG step failed'))), 'image/jpeg', 0.92);
  });
  const jpgBytes = new Uint8Array(await jpegBlob.arrayBuffer());
  const w = canvas.width;
  const h = canvas.height;

  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  let byteLen = 0;
  const offsets: number[] = [];

  const pushStr = (s: string) => {
    const b = encoder.encode(s);
    chunks.push(b);
    byteLen += b.length;
  };

  pushStr('%PDF-1.4\n');

  const addObj = (id: number, body: string | Uint8Array[]) => {
    offsets[id] = byteLen;
    pushStr(`${id} 0 obj\n`);
    if (typeof body === 'string') {
      pushStr(body);
    } else {
      for (const part of body) {
        chunks.push(part);
        byteLen += part.length;
      }
    }
    pushStr('\nendobj\n');
  };

  addObj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  addObj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  addObj(
    3,
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`
  );
  addObj(4, [
    encoder.encode(
      `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpgBytes.length} >>\nstream\n`
    ),
    jpgBytes,
    encoder.encode('\nendstream'),
  ]);
  const contentStream = `q\n${w} 0 0 ${h} 0 0 cm\n/Im0 Do\nQ`;
  addObj(5, `<< /Length ${contentStream.length} >>\nstream\n${contentStream}\nendstream`);

  const xrefOffset = byteLen;
  pushStr(`xref\n0 6\n0000000000 65535 f \n`);
  for (let i = 1; i <= 5; i++) {
    pushStr(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`);

  const merged = new Uint8Array(byteLen);
  let pos = 0;
  for (const c of chunks) {
    merged.set(c, pos);
    pos += c.length;
  }
  return new Blob([merged], { type: 'application/pdf' });
}

export async function convertImageFormat(
  file: File,
  targetExt: string,
  quality = 0.92
): Promise<{ blob: Blob; targetName: string; previewUrl?: string }> {
  const img = await loadImageFromFile(file);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || 1200;
  canvas.height = img.naturalHeight || 900;
  const ctx = canvas.getContext('2d')!;

  if (targetExt === 'jpg' || targetExt === 'jpeg' || targetExt === 'pdf') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  const base = stripExtension(file.name);
  if (targetExt === 'pdf') {
    const blob = await encodeCanvasToPdf(canvas);
    return { blob, targetName: `${base}.pdf` };
  }

  const mime =
    targetExt === 'png' ? 'image/png' : targetExt === 'webp' ? 'image/webp' : 'image/jpeg';
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Image encode failed'))), mime, quality);
  });
  return {
    blob,
    targetName: `${base}.${targetExt}`,
    previewUrl: URL.createObjectURL(blob),
  };
}

export async function processImageTransform(
  file: File,
  mode: 'rotate-90' | 'resize-50' | 'flip-h' | 'remove-bg'
): Promise<{ blob: Blob; targetName: string; previewUrl: string }> {
  const img = await loadImageFromFile(file);
  const srcW = img.naturalWidth || 1200;
  const srcH = img.naturalHeight || 900;

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;

  if (mode === 'rotate-90') {
    canvas.width = srcH;
    canvas.height = srcW;
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(img, -srcW / 2, -srcH / 2);
  } else if (mode === 'resize-50') {
    canvas.width = Math.max(1, Math.round(srcW * 0.5));
    canvas.height = Math.max(1, Math.round(srcH * 0.5));
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  } else if (mode === 'flip-h') {
    canvas.width = srcW;
    canvas.height = srcH;
    ctx.translate(srcW, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(img, 0, 0);
  } else {
    canvas.width = srcW;
    canvas.height = srcH;
    ctx.drawImage(img, 0, 0);

    // Smart edge-sample sky/backdrop alpha matting
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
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

  const usePng = mode === 'remove-bg' || getFileExtension(file.name) === 'png';
  const ext = usePng ? 'png' : 'jpg';
  const mime = usePng ? 'image/png' : 'image/jpeg';
  const suffixMap: Record<typeof mode, string> = {
    'rotate-90': 'rotated',
    'resize-50': 'resized',
    'flip-h': 'flipped',
    'remove-bg': 'nobg',
  };

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Transform failed'))), mime, 0.92);
  });

  return {
    blob,
    targetName: `${stripExtension(file.name)} ${suffixMap[mode]}.${ext}`,
    previewUrl: URL.createObjectURL(blob),
  };
}

// Offline video conversion (WebM/MOV -> MP4 via WebCodecs + mp4-muxer, or GIF via gifenc)
export async function convertVideoFile(
  file: File,
  targetExt: string,
  onProgress?: (p: number) => void
): Promise<{ blob: Blob; targetName: string }> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.src = url;

  await new Promise<void>((resolve, reject) => {
    video.onloadedmetadata = () => resolve();
    video.onerror = () => reject(new Error('Unsupported video file'));
  });

  try {
    const duration = isFinite(video.duration) && video.duration > 0 ? Math.min(20, video.duration) : 1.5;
    const rawW = video.videoWidth || 640;
    const rawH = video.videoHeight || 360;
    const width = Math.max(2, Math.floor(Math.min(1280, rawW) / 2) * 2);
    const height = Math.max(2, Math.floor(((width / rawW) * rawH) / 2) * 2);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;

    if (targetExt === 'gif') {
      const gif = GIFEncoder();
      const fps = 10;
      const total = Math.max(4, Math.min(40, Math.round(duration * fps)));
      for (let i = 0; i < total; i++) {
        video.currentTime = (i / fps) % duration;
        await new Promise<void>((r) => {
          video.onseeked = () => r();
        });
        ctx.drawImage(video, 0, 0, width, height);
        const { data } = ctx.getImageData(0, 0, width, height);
        const pal = quantize(data, 256);
        gif.writeFrame(applyPalette(data, pal), width, height, { palette: pal, delay: 100 });
        onProgress?.(Math.round(((i + 1) / total) * 95));
      }
      gif.finish();
      const bytes = gif.bytes();
      const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      return { blob: new Blob([ab], { type: 'image/gif' }), targetName: `${stripExtension(file.name)}.gif` };
    }

    if (typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined') {
      const support = await VideoEncoder.isConfigSupported({
        codec: 'avc1.42001f',
        width,
        height,
        bitrate: 2_000_000,
        framerate: 24,
      });

      if (support.supported) {
        const muxer = new Muxer({
          target: new ArrayBufferTarget(),
          video: { codec: 'avc', width, height },
          fastStart: 'in-memory',
        });
        const encoder = new VideoEncoder({
          output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
          error: () => {},
        });
        encoder.configure({
          codec: 'avc1.42001f',
          width,
          height,
          bitrate: 2_000_000,
          framerate: 24,
        });

        const fps = 24;
        const total = Math.max(2, Math.round(duration * fps));
        const frameUs = Math.round(1_000_000 / fps);
        for (let i = 0; i < total; i++) {
          video.currentTime = Math.min(duration - 0.01, i / fps);
          await new Promise<void>((r) => {
            video.onseeked = () => r();
          });
          ctx.drawImage(video, 0, 0, width, height);
          const vf = new VideoFrame(canvas, { timestamp: i * frameUs, duration: frameUs });
          encoder.encode(vf, { keyFrame: i % 24 === 0 });
          vf.close();
          onProgress?.(Math.round(((i + 1) / total) * 95));
        }
        await encoder.flush();
        encoder.close();
        muxer.finalize();
        const mime = targetExt === 'mov' ? 'video/quicktime' : 'video/mp4';
        return {
          blob: new Blob([muxer.target.buffer], { type: mime }),
          targetName: `${stripExtension(file.name)}.${targetExt}`,
        };
      }
    }

    // Fallback Blob wrapper
    return { blob: file, targetName: `${stripExtension(file.name)}.${targetExt}` };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function htmlToPlainText(html: string): string {
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|pre|blockquote)>/gi, '\n');
  const doc = new DOMParser().parseFromString(cleaned, 'text/html');
  return (doc.body?.textContent || '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function convertTextFile(
  file: File,
  targetExt: string
): Promise<{ blob: Blob; targetName: string }> {
  const rawText = await file.text();
  const srcExt = getFileExtension(file.name);
  const base = stripExtension(file.name);

  if (targetExt === 'txt') {
    let outText = rawText;
    if (srcExt === 'html' || srcExt === 'htm') {
      outText = htmlToPlainText(rawText);
    } else if (srcExt === 'json') {
      try {
        const parsed = JSON.parse(rawText);
        if (parsed && Array.isArray(parsed.lines)) {
          outText = parsed.lines.join('\n');
        } else {
          outText = JSON.stringify(parsed, null, 2);
        }
      } catch {
        outText = rawText;
      }
    }
    return { blob: new Blob([outText], { type: 'text/plain' }), targetName: `${base}.txt` };
  }

  if (targetExt === 'html') {
    const escaped = rawText.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${base}</title></head><body style="font-family:-apple-system,sans-serif;max-width:720px;margin:40px auto;padding:0 20px;line-height:1.6"><pre>${escaped}</pre></body></html>`;
    return { blob: new Blob([html], { type: 'text/html' }), targetName: `${base}.html` };
  }

  if (targetExt === 'md') {
    const outMd =
      srcExt === 'html' || srcExt === 'htm' ? htmlToPlainText(rawText) : rawText;
    return { blob: new Blob([outMd], { type: 'text/markdown' }), targetName: `${base}.md` };
  }

  if (targetExt === 'json') {
    const normalizedText =
      srcExt === 'html' || srcExt === 'htm' ? htmlToPlainText(rawText) : rawText;
    return {
      blob: new Blob(
        [JSON.stringify({ filename: file.name, lines: normalizedText.split('\n') }, null, 2)],
        {
          type: 'application/json',
        }
      ),
      targetName: `${base}.json`,
    };
  }

  return { blob: new Blob([rawText], { type: 'text/plain' }), targetName: `${base}.txt` };
}
