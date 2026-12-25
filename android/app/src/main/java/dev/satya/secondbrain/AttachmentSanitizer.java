package dev.satya.secondbrain;

import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

final class AttachmentSanitizer {
    private static final int MAX_ATTACHED_DOCS = 4;
    private static final int MAX_DOC_CONTENT_CHARS = 200_000;
    private static final int MAX_PDF_PAGES = 6;
    private static final int MAX_PDF_BYTES = 15 * 1024 * 1024;

    private AttachmentSanitizer() { }

    static JSONArray sanitizeImages(JSONArray raw) throws Exception {
        JSONArray out = new JSONArray();
        if (raw == null) return out;
        if (raw.length() > 8) throw new Exception("Attach up to 8 images/PDF pages at a time.");
        for (int i = 0; i < raw.length(); i++) {
            JSONObject img = raw.optJSONObject(i);
            if (img == null) continue;
            String mime = img.optString("mimeType", "").trim().toLowerCase(Locale.US);
            String data = img.optString("data", "").trim();
            if (!mime.equals("image/jpeg") && !mime.equals("image/png") && !mime.equals("image/webp") && !mime.equals("image/gif")) {
                throw new Exception("Only JPEG, PNG, WebP, or GIF images are supported.");
            }
            if (data.isEmpty() || data.length() > 6_000_000) {
                throw new Exception("Each image must be under 4 MB.");
            }
            out.put(new JSONObject().put("mimeType", mime).put("data", data));
        }
        return out;
    }

    static JSONArray sanitizeDocuments(JSONArray raw) throws Exception {
        JSONArray out = new JSONArray();
        if (raw == null) return out;
        if (raw.length() > MAX_ATTACHED_DOCS) {
            throw new Exception("Attach up to " + MAX_ATTACHED_DOCS + " files at a time.");
        }
        for (int i = 0; i < raw.length(); i++) {
            JSONObject doc = raw.optJSONObject(i);
            if (doc == null) continue;
            String name = doc.optString("name", "").trim();
            String content = doc.optString("content", "");
            if (name.isEmpty()) name = "attachment-" + (i + 1) + ".txt";
            if (name.length() > 160) name = name.substring(0, 160);
            if (content.length() > MAX_DOC_CONTENT_CHARS) {
                throw new Exception(name + " exceeds the 200 KB text limit.");
            }
            if (content.trim().isEmpty()) continue;
            out.put(new JSONObject().put("name", name).put("content", content));
        }
        return out;
    }

    static String renderPdf(JSONObject body, java.io.File cacheDir) throws Exception {
        String base64 = body.optString("data", "").trim();
        if (base64.isEmpty()) throw new Exception("Missing PDF data.");
        int requestedMax = body.optInt("maxPages", MAX_PDF_PAGES);
        int maxPages = Math.max(1, Math.min(requestedMax, MAX_PDF_PAGES));
        byte[] bytes;
        try {
            bytes = android.util.Base64.decode(base64, android.util.Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            throw new Exception("Invalid PDF encoding.");
        }
        if (bytes.length == 0 || bytes.length > MAX_PDF_BYTES) {
            throw new Exception("PDF must be under 15 MB.");
        }
        java.io.File tmp = java.io.File.createTempFile("daydesk_pdf_", ".pdf", cacheDir);
        try {
            try (java.io.FileOutputStream fos = new java.io.FileOutputStream(tmp)) {
                fos.write(bytes);
            }
            android.os.ParcelFileDescriptor pfd = android.os.ParcelFileDescriptor.open(
                    tmp, android.os.ParcelFileDescriptor.MODE_READ_ONLY);
            android.graphics.pdf.PdfRenderer renderer = null;
            try {
                renderer = new android.graphics.pdf.PdfRenderer(pfd);
                int totalPages = renderer.getPageCount();
                int count = Math.min(totalPages, maxPages);
                JSONArray pages = new JSONArray();
                final int maxLongEdge = 1280;
                for (int i = 0; i < count; i++) {
                    android.graphics.pdf.PdfRenderer.Page page = renderer.openPage(i);
                    android.graphics.Bitmap bmp = null;
                    try {
                        int pw = Math.max(1, page.getWidth());
                        int ph = Math.max(1, page.getHeight());
                        double scale = (double) maxLongEdge / Math.max(pw, ph);
                        int w = Math.max(1, Math.min(maxLongEdge, (int) Math.round(pw * scale)));
                        int h = Math.max(1, Math.min(maxLongEdge, (int) Math.round(ph * scale)));
                        bmp = android.graphics.Bitmap.createBitmap(w, h, android.graphics.Bitmap.Config.ARGB_8888);
                        bmp.eraseColor(android.graphics.Color.WHITE);
                        page.render(bmp, null, null, android.graphics.pdf.PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
                        java.io.ByteArrayOutputStream baos = new java.io.ByteArrayOutputStream();
                        bmp.compress(android.graphics.Bitmap.CompressFormat.JPEG, 82, baos);
                        String encoded = android.util.Base64.encodeToString(baos.toByteArray(), android.util.Base64.NO_WRAP);
                        pages.put(new JSONObject()
                                .put("page", i + 1)
                                .put("mimeType", "image/jpeg")
                                .put("data", encoded));
                    } finally {
                        if (bmp != null) bmp.recycle();
                        page.close();
                    }
                }
                return new JSONObject()
                        .put("pageCount", totalPages)
                        .put("renderedPages", count)
                        .put("pages", pages)
                        .toString();
            } finally {
                if (renderer != null) {
                    try { renderer.close(); } catch (Exception ignored) { }
                } else {
                    try { pfd.close(); } catch (Exception ignored) { }
                }
            }
        } finally {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
        }
    }
}
