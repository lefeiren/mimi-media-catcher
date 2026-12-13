// Keep the Blob alive until Chrome completes or interrupts the download.
// This document has no content script, remote code, or network access.
const blobs = new Map();

function release(url) {
  if (!blobs.has(url)) return;
  clearTimeout(blobs.get(url));
  blobs.delete(url);
  URL.revokeObjectURL(url);
  if (!blobs.size) window.close();
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.target !== 'mp4_blob' || sender.id !== chrome.runtime.id ||
      sender.url !== chrome.runtime.getURL('background.js')) return;
  if (message.type === 'release') {
    reply({ ok: true });
    release(message.url);
  } else if (message.type === 'create' && message.file instanceof Blob && message.file.type === 'video/mp4') {
    const url = URL.createObjectURL(message.file);
    blobs.set(url, setTimeout(() => release(url), 10 * 60 * 1000));
    reply({ url });
  }
});
