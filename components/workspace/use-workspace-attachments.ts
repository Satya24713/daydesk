"use client";

import { useCallback, useState } from "react";
import { toast } from "sonner";
import { renderPdfAttachment } from "@/lib/client";
import {
  MAX_ATTACHED_FILES,
  MAX_PDF_PAGES,
  classifyAttachmentFile,
  validatePdfAttachment,
  validateTextAttachment,
  type AttachedFileItem,
} from "@/lib/attachments";
import { validateEncodedImageAttachment } from "@/lib/validation";
import { MAX_ATTACHED_IMAGES } from "@/lib/workspace-helpers";
import type { AttachedImage } from "@/components/product/chat-drawer";
import { compressAttachedImageFile } from "./workspace-utils";

export function useWorkspaceAttachments() {
  const [attachedImages, setAttachedImages] = useState<AttachedImage[]>([]);
  const [attachedFiles, setAttachedFiles] = useState<AttachedFileItem[]>([]);

  const handleAddImages = useCallback((files: FileList) => {
    const allowed = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
    const picked = Array.from(files);

    const compressImage = compressAttachedImageFile;

    void (async () => {
      for (const file of picked) {
        if (!allowed.has(file.type)) {
          toast.error("Use JPEG, PNG, WebP, or GIF images.");
          continue;
        }
        if (file.size > 20 * 1024 * 1024) {
          toast.error(`${file.name} is too large (max 20 MB).`);
          continue;
        }
        const encoded = await compressImage(file);
        if (!encoded) {
          toast.error(`Could not read ${file.name}.`);
          continue;
        }
        const check = validateEncodedImageAttachment(encoded.mimeType, encoded.data, file.name);
        if (!check.ok) {
          toast.error(check.error);
          continue;
        }
        setAttachedImages((prev) => {
          if (prev.length >= MAX_ATTACHED_IMAGES) return prev;
          return [
            ...prev,
            {
              id: crypto.randomUUID(),
              name: file.name,
              mimeType: encoded.mimeType,
              data: encoded.data,
              previewUrl: encoded.previewUrl,
            },
          ];
        });
      }
    })();
  }, []);

  const handleDetachImage = useCallback((id: string) => {
    setAttachedImages((prev) => {
      const target = prev.find((img) => img.id === id);
      if (target?.previewUrl.startsWith("blob:")) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((img) => img.id !== id);
    });
  }, []);

  const handleAddFiles = useCallback((files: FileList) => {
    const picked = Array.from(files);
    const readAsBase64 = (file: File): Promise<string> =>
      new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
        reader.onload = () => {
          const raw = typeof reader.result === "string" ? reader.result : "";
          const idx = raw.indexOf(",");
          resolve(idx >= 0 ? raw.slice(idx + 1) : raw);
        };
        reader.readAsDataURL(file);
      });

    void (async () => {
      for (const file of picked) {
        const kind = classifyAttachmentFile(file.name, file.type);
        if (kind === "image") {
          const dt = new DataTransfer();
          dt.items.add(file);
          handleAddImages(dt.files);
          continue;
        }
        if (kind === "unsupported") {
          toast.error(`${file.name} is not a supported text, code, or PDF file.`);
          continue;
        }
        if (kind === "text") {
          try {
            const text = await file.text();
            const check = validateTextAttachment(file.name, text, file.size);
            if (!check.ok) {
              toast.error(check.error);
              continue;
            }
            setAttachedFiles((prev) => {
              if (prev.length >= MAX_ATTACHED_FILES) return prev;
              return [
                ...prev,
                {
                  id: crypto.randomUUID(),
                  name: check.name,
                  kind: "text",
                  mimeType: file.type || "text/plain",
                  sizeBytes: check.sizeBytes,
                  textContent: check.content,
                },
              ];
            });
          } catch {
            toast.error(`Could not read ${file.name}.`);
          }
          continue;
        }
        const pdfCheck = validatePdfAttachment(file.name, file.size);
        if (!pdfCheck.ok) {
          toast.error(pdfCheck.error);
          continue;
        }
        try {
          const base64 = await readAsBase64(file);
          const rendered = await renderPdfAttachment(base64, MAX_PDF_PAGES);
          if (!rendered.pages.length) {
            toast.error(`Could not render any pages from ${pdfCheck.name}.`);
            continue;
          }
          if (rendered.pageCount > rendered.renderedPages) {
            toast.info(
              `${pdfCheck.name}: attached first ${rendered.renderedPages} of ${rendered.pageCount} pages.`,
            );
          }
          setAttachedFiles((prev) => {
            if (prev.length >= MAX_ATTACHED_FILES) return prev;
            return [
              ...prev,
              {
                id: crypto.randomUUID(),
                name: pdfCheck.name,
                kind: "pdf",
                mimeType: "application/pdf",
                sizeBytes: file.size,
                pageCount: rendered.renderedPages,
                renderedPages: rendered.pages,
              },
            ];
          });
        } catch (err) {
          toast.error((err as Error).message || `Could not attach ${pdfCheck.name}.`);
        }
      }
    })();
  }, [handleAddImages]);

  const handleDetachFile = useCallback((id: string) => {
    setAttachedFiles((prev) => prev.filter((f) => f.id !== id));
  }, []);

  return {
    attachedImages,
    setAttachedImages,
    attachedFiles,
    setAttachedFiles,
    handleAddImages,
    handleDetachImage,
    handleAddFiles,
    handleDetachFile,
  };
}
