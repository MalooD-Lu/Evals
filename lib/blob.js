// Vercel Blob storage helper
// Env: BLOB_READ_WRITE_TOKEN (set automatically by Vercel Blob when you add the integration)
import { put } from '@vercel/blob';

export async function uploadBuffer(key, buffer, contentType) {
  const blob = await put(key, buffer, {
    access: 'public',
    contentType,
    addRandomSuffix: false,
    allowOverwrite: true,
  });
  return blob.url;
}

export async function fetchText(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`fetch blob failed: ${res.status}`);
  return await res.text();
}
