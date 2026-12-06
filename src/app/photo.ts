/**
 * Simulated "camera": draws a doorstep photo with realistic texture so the
 * JPEG is about the size a phone camera would upload (~250-400 KB).
 */
export async function capturePhoto(orderId: string): Promise<Blob> {
  const w = 1280;
  const h = 960;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas not available');

  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#c9b79c');
  sky.addColorStop(1, '#7a6a55');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  // Door
  ctx.fillStyle = '#5b3a24';
  ctx.fillRect(w * 0.35, h * 0.12, w * 0.3, h * 0.8);
  ctx.fillStyle = '#d4a24c';
  ctx.beginPath();
  ctx.arc(w * 0.6, h * 0.55, 12, 0, Math.PI * 2);
  ctx.fill();

  // Parcel
  ctx.fillStyle = '#b5824f';
  ctx.fillRect(w * 0.42, h * 0.7, w * 0.16, h * 0.16);
  ctx.strokeStyle = '#e9d3a8';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(w * 0.5, h * 0.7);
  ctx.lineTo(w * 0.5, h * 0.86);
  ctx.stroke();

  // Sensor noise: what makes real photos big.
  const img = ctx.getImageData(0, 0, w, h);
  let seed = hash(orderId);
  for (let i = 0; i < img.data.length; i += 4) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const n = ((seed >>> 24) & 31) - 16;
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);

  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(0, h - 70, w, 70);
  ctx.fillStyle = '#fff';
  ctx.font = '600 34px system-ui, sans-serif';
  ctx.fillText(`Proof of delivery · ${orderId} · ${new Date().toLocaleTimeString()}`, 28, h - 24);

  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Photo capture failed'))), 'image/jpeg', 0.85),
  );
}

function hash(s: string): number {
  let x = 2166136261;
  for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 16777619) >>> 0;
  return x;
}
