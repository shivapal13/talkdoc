import { api } from "./api";

const POLL_INTERVAL_MS = 1500;
const MAX_ATTEMPTS = 60;

async function computeFileSha256(file) {
  if (!window.crypto?.subtle) {
    throw new Error("Your browser context does not support SHA-256 hashing.");
  }
  const buffer = await file.arrayBuffer();
  const digest = await window.crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function wait(milliseconds, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("The operation was aborted.", "AbortError"));
      return;
    }

    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, milliseconds);

    function abort() {
      clearTimeout(timer);
      reject(new DOMException("The operation was aborted.", "AbortError"));
    }

    signal?.addEventListener("abort", abort, { once: true });
  });
}

export async function uploadAndWaitForDocument(file, { onStatus, signal } = {}) {
  onStatus?.("Preparing upload...");
  const contentHash = await computeFileSha256(file);
  const ticket = await api.requestUploadUrl(
    {
      filename: file.name,
      fileSize: file.size,
      contentHash,
      contentType: file.type,
    },
    { signal }
  );

  onStatus?.("Uploading document...");
  await api.uploadFileToS3(ticket.upload_url, file, ticket.content_type, {
    signal,
  });

  onStatus?.("Starting processing...");
  const upload = await api.confirmUpload(ticket.upload_token, { signal });
  if (!upload?.document_id) {
    throw new Error("The server did not return a document ID.");
  }

  onStatus?.("Preparing document...");
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    await wait(POLL_INTERVAL_MS, signal);
    const document = await api.getDocument(upload.document_id, { signal });

    if (document.status === "COMPLETED") return document;
    if (document.status === "FAILED") {
      throw new Error(document.error_message || "Document processing failed.");
    }
  }

  throw new Error("Document processing timed out. Please try again.");
}
