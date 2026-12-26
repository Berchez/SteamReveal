import type { ReportOutcomeKey } from '@/@types/cheaterReportTypes';
import {
  isAllowedSteamAvatarUrl,
  OUTCOME_CARD_PALETTE,
  truncateText,
} from '@/lib/cheaterShareMeta';

export interface CheaterCardRenderInput {
  steamId: string;
  nickname: string;
  avatarUrl?: string | null;
  outcome: ReportOutcomeKey;
  verdictTitle: string;
  reasons: string[];
  footerUrl: string;
  subtitle: string;
}

export function pickTopShareReasons(
  outcome: ReportOutcomeKey,
  suspicionReasons: string[],
  innocenceReasons: string[],
  max = 3,
): string[] {
  if (max <= 0) return [];
  if (outcome === 'highlySuspect' || outcome === 'suspect') {
    return suspicionReasons.slice(0, max);
  }
  if (outcome === 'veryTrusted' || outcome === 'innocent') {
    return innocenceReasons.slice(0, max);
  }
  const picked: string[] = [];
  const suspicionTake = Math.min(2, suspicionReasons.length, max);
  picked.push(...suspicionReasons.slice(0, suspicionTake));
  const remaining = max - picked.length;
  picked.push(...innocenceReasons.slice(0, remaining));
  if (picked.length < max) {
    picked.push(
      ...suspicionReasons.slice(suspicionTake, suspicionTake + (max - picked.length)),
    );
  }
  return picked;
}

export function buildCheaterShareText(params: {
  nickname: string;
  verdictTitle: string;
  icon: string;
  reasons: string[];
  url: string;
}): string {
  const headerName = params.nickname.trim();
  const header = headerName
    ? `${params.icon} ${params.verdictTitle} — ${headerName}`
    : `${params.icon} ${params.verdictTitle}`;
  const bullets =
    params.reasons.length > 0
      ? `\n${params.reasons.map((reason) => `• ${reason}`).join('\n')}`
      : '';
  return `${header}${bullets}\n\n${params.url}`;
}

export function buildCheaterShortShareText(params: {
  nickname: string;
  verdictTitle: string;
  icon: string;
}): string {
  const name = params.nickname.trim();
  if (name) {
    return `${params.icon} ${name}: ${params.verdictTitle} — SteamReveal`;
  }
  return `${params.icon} ${params.verdictTitle} — SteamReveal`;
}

export function buildCheaterPngFilename(steamId: string): string {
  const safeId = steamId.replace(/[^a-zA-Z0-9_-]/g, '') || 'profile';
  return `steamreveal-cheater-${safeId}.png`;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';

  words.forEach((word) => {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  });
  if (current) lines.push(current);

  if (lines.length <= maxLines) return lines;
  const clipped = lines.slice(0, maxLines);
  clipped[maxLines - 1] = truncateText(
    clipped[maxLines - 1],
    Math.max(4, clipped[maxLines - 1].length - 1),
  );
  return clipped;
}

function loadCorsImage(
  url: string,
  timeoutMs = 1500,
): Promise<HTMLImageElement | null> {
  if (!isAllowedSteamAvatarUrl(url) || typeof Image === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let settled = false;
    let timer = 0;
    const finish = (img: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(img);
    };
    const img = new Image();
    img.crossOrigin = 'anonymous';
    timer = window.setTimeout(() => finish(null), timeoutMs);
    img.onload = () => finish(img);
    img.onerror = () => finish(null);
    img.src = url;
  });
}

export async function renderCheaterCardPng(
  input: CheaterCardRenderInput,
): Promise<Blob> {
  const width = 1200;
  const height = 630;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable');
  }

  const palette = OUTCOME_CARD_PALETTE[input.outcome];
  const displayName = truncateText(input.nickname.trim() || input.steamId, 28);
  const avatarImg = input.avatarUrl
    ? await loadCorsImage(input.avatarUrl, 1500)
    : null;

  // Background
  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, '#11111d');
  bg.addColorStop(0.55, '#1c1430');
  bg.addColorStop(1, '#12182b');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Outer accent border
  drawRoundedRect(ctx, 8, 8, width - 16, height - 16, 20);
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 6;
  ctx.stroke();

  // Avatar or monogram
  const avatarX = 64;
  const avatarY = 56;
  const avatarSize = 104;
  const drawMonogram = () => {
    const monoGrad = ctx.createLinearGradient(
      avatarX,
      avatarY,
      avatarX + avatarSize,
      avatarY + avatarSize,
    );
    monoGrad.addColorStop(0, '#6d28d9');
    monoGrad.addColorStop(1, '#4c1d95');
    drawRoundedRect(ctx, avatarX, avatarY, avatarSize, avatarSize, 20);
    ctx.fillStyle = monoGrad;
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 46px Roboto, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      (displayName.charAt(0) || 'S').toUpperCase(),
      avatarX + avatarSize / 2,
      avatarY + avatarSize / 2 + 2,
    );
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  };

  if (avatarImg) {
    ctx.save();
    drawRoundedRect(ctx, avatarX, avatarY, avatarSize, avatarSize, 20);
    ctx.clip();
    try {
      ctx.drawImage(avatarImg, avatarX, avatarY, avatarSize, avatarSize);
    } catch {
      ctx.restore();
      drawMonogram();
    }
    ctx.restore();
  } else {
    drawMonogram();
  }

  drawRoundedRect(ctx, avatarX, avatarY, avatarSize, avatarSize, 20);
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 3;
  ctx.stroke();

  // Nickname & SteamID
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 44px Roboto, Arial, sans-serif';
  ctx.fillText(displayName, 196, 102);
  ctx.fillStyle = '#c4b5fd';
  ctx.font = '22px Roboto, Arial, sans-serif';
  ctx.fillText(`SteamID: ${truncateText(input.steamId, 28)}`, 196, 140);

  // Top-right brand pill
  drawRoundedRect(ctx, width - 252, 68, 188, 52, 26);
  ctx.fillStyle = 'rgba(139, 92, 246, 0.22)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(196, 181, 253, 0.45)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#e9d5ff';
  ctx.font = 'bold 22px Roboto, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('SteamReveal', width - 158, 95);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  // Center verdict box
  const boxX = 64;
  const boxY = 198;
  const boxW = width - 128;
  const boxH = 338;
  drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 22);
  ctx.fillStyle = 'rgba(20, 18, 36, 0.88)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Accent bar on left
  drawRoundedRect(ctx, boxX, boxY, 10, boxH, 6);
  ctx.fillStyle = palette.accent;
  ctx.fill();

  // Verdict title + subtitle
  ctx.fillStyle = palette.badgeText;
  ctx.font = 'bold 42px Roboto, Arial, sans-serif';
  ctx.fillText(truncateText(input.verdictTitle, 40), boxX + 42, boxY + 68);

  ctx.fillStyle = '#9ca3af';
  ctx.font = '21px Roboto, Arial, sans-serif';
  ctx.fillText(truncateText(input.subtitle, 70), boxX + 42, boxY + 102);

  // Up to 3 wrapped reason bullets
  ctx.fillStyle = '#e5e7eb';
  ctx.font = '24px Roboto, Arial, sans-serif';
  let cursorY = boxY + 156;
  const maxReasonWidth = boxW - 92;
  input.reasons.slice(0, 3).forEach((reason) => {
    const lines = wrapLines(ctx, reason, maxReasonWidth, 2);
    lines.forEach((line, idx) => {
      if (cursorY > boxY + boxH - 22) return;
      const prefix = idx === 0 ? '• ' : '  ';
      ctx.fillText(`${prefix}${line}`, boxX + 42, cursorY);
      cursorY += 32;
    });
    cursorY += 10;
  });

  // Footer
  ctx.fillStyle = '#9ca3af';
  ctx.font = '21px Roboto, Arial, sans-serif';
  ctx.fillText(truncateText(input.footerUrl, 74), 64, height - 40);
  ctx.fillStyle = '#a78bfa';
  ctx.font = 'bold 21px Roboto, Arial, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('OSINT • CS2', width - 64, height - 40);
  ctx.textAlign = 'left';

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error('Failed to export canvas PNG blob'));
      }
    }, 'image/png');
  });
}

export function canCopyImageToClipboard(): boolean {
  return (
    typeof ClipboardItem !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.clipboard?.write === 'function'
  );
}

export async function copyPngToClipboard(blob: Blob): Promise<boolean> {
  if (!canCopyImageToClipboard()) return false;
  try {
    const item = new ClipboardItem({ 'image/png': blob });
    await navigator.clipboard.write([item]);
    return true;
  } catch {
    return false;
  }
}

export function downloadPngBlob(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}
