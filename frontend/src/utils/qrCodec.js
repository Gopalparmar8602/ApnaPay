import QRCode from 'qrcode';
import jsQR from 'jsqr';

/**
 * Generate a crisp high-contrast PNG Data URL QR code for any UPI URI or payment link
 */
export async function generateQrDataUrl(text, size = 320) {
  const payload = String(text || '').trim();
  if (!payload) return '';
  return QRCode.toDataURL(payload, {
    width: size,
    margin: 2,
    errorCorrectionLevel: 'H',
    color: {
      dark: '#050D1B',
      light: '#FFFFFF'
    }
  });
}

/**
 * Decode a QR code from a <video> or <canvas> frame using BarcodeDetector + jsQR fallback
 */
export async function decodeQrFromCanvas(canvas, ctx) {
  if (!canvas || !ctx || !canvas.width || !canvas.height) return null;

  // 1. Native BarcodeDetector when available
  if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
    try {
      const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      const codes = await detector.detect(canvas);
      if (codes && codes.length > 0 && codes[0].rawValue) {
        return String(codes[0].rawValue).trim();
      }
    } catch (_) { }
  }

  // 2. Pure-JS jsQR fallback (works across Firefox, Brave, Edge, Chrome, Safari)
  try {
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const decoded = jsQR(imgData.data, imgData.width, imgData.height, {
      inversionAttempts: 'attemptBoth'
    });
    if (decoded && decoded.data) {
      return String(decoded.data).trim();
    }
  } catch (_) { }

  return null;
}

/**
 * Decode a QR code from an uploaded File / Blob (multi-scale jsQR + BarcodeDetector)
 */
export async function decodeQrFromImageFile(file) {
  if (!file) return null;

  // Try native BarcodeDetector first on full bitmap
  if (typeof window !== 'undefined' && 'BarcodeDetector' in window && typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      const codes = await detector.detect(bitmap);
      if (codes && codes.length > 0 && codes[0].rawValue) {
        return String(codes[0].rawValue).trim();
      }
    } catch (_) { }
  }

  // Load via Image + HTMLCanvasElement across multiple scales for reliable PhonePe/GPay screenshot detection
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = objectUrl;
    });

    const maxDims = [1000, 640, 1400];
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    for (const targetDim of maxDims) {
      const scale = Math.min(1, targetDim / Math.max(img.width, img.height));
      const w = Math.max(100, Math.round(img.width * scale));
      const h = Math.max(100, Math.round(img.height * scale));
      canvas.width = w;
      canvas.height = h;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);

      const imgData = ctx.getImageData(0, 0, w, h);
      const decoded = jsQR(imgData.data, w, h, { inversionAttempts: 'attemptBoth' });
      if (decoded && decoded.data) {
        return String(decoded.data).trim();
      }
    }
  } finally {
    URL.revokeObjectURL(objectUrl);
  }

  return null;
}

/**
 * Instant client-side parse helper (paired with backend /api/v1/qr/resolve)
 */
export function parseRawQrPayload(rawValue) {
  const raw = String(rawValue || '').trim();
  if (!raw) return null;

  if (raw.toLowerCase().startsWith('upi://')) {
    try {
      const url = new URL(raw);
      const pa = decodeURIComponent(url.searchParams.get('pa') || '').trim().toLowerCase();
      const rawPn = url.searchParams.get('pn') || '';
      const pn = decodeURIComponent(rawPn.replace(/\+/g, ' ')).trim();
      const am = url.searchParams.get('am') || '';
      const tn = decodeURIComponent((url.searchParams.get('tn') || '').replace(/\+/g, ' ')).trim();
      const parsedAmt = am && !Number.isNaN(parseFloat(am)) && parseFloat(am) > 0 ? String(parseFloat(am)) : '';
      return {
        raw,
        recipient: pa,
        ownerName: pn || null,
        amount: parsedAmt,
        note: tn || ''
      };
    } catch (_) { }
  }

  const vpaMatch = raw.match(/([a-z0-9._-]{2,}@[a-z0-9]{2,})/i);
  if (vpaMatch) {
    return { raw, recipient: vpaMatch[1].toLowerCase(), ownerName: null, amount: '', note: '' };
  }

  return { raw, recipient: raw, ownerName: null, amount: '', note: '' };
}

/**
 * Render and trigger PNG download of a branded scannable ApnaPay QR card
 */
export async function downloadQrCardPng({
  qrDataUrl,
  ownerName,
  upiId,
  badgeText,
  filename = 'ApnaPay-QR.png'
}) {
  if (!qrDataUrl) return;
  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = reject;
    el.src = qrDataUrl;
  });

  const canvas = document.createElement('canvas');
  canvas.width = 560;
  canvas.height = 680;
  const ctx = canvas.getContext('2d');

  // Dark Navy card background
  const grad = ctx.createLinearGradient(0, 0, 560, 680);
  grad.addColorStop(0, '#071426');
  grad.addColorStop(1, '#0B1B32');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 560, 680);

  // Header brand
  ctx.fillStyle = '#00D5FF';
  ctx.font = 'bold 26px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('ApnaPay', 280, 56);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 22px sans-serif';
  ctx.fillText(String(ownerName || 'ApnaPay User').slice(0, 32), 280, 96);

  ctx.fillStyle = '#A9BDD7';
  ctx.font = 'bold 14px sans-serif';
  ctx.fillText(String(badgeText || 'BHIM UPI • PhonePe • GPay • Paytm'), 280, 124);

  // White QR container
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.roundRect(100, 152, 360, 360, 22);
  ctx.fill();

  ctx.drawImage(img, 120, 172, 320, 320);

  // UPI ID footer
  ctx.fillStyle = '#00D5FF';
  ctx.font = 'bold 18px monospace';
  ctx.fillText(String(upiId || ''), 280, 560);

  ctx.fillStyle = '#94A3B8';
  ctx.font = '14px sans-serif';
  ctx.fillText('Scan with any UPI app or ApnaPay Scanner', 280, 602);

  const link = document.createElement('a');
  link.href = canvas.toDataURL('image/png');
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
}
