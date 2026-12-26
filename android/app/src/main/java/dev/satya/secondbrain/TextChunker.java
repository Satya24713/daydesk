package dev.satya.secondbrain;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Heading-aware Markdown & Journal chunker for on-device EmbeddingGemma 2 indexing.
 * Splits long Brain pages on ## / ### headings first, then into ~320-word overlapping windows,
 * attaching a deterministic SHA-256 content hash so unchanged chunks skip re-embedding.
 */
final class TextChunker {
    static final int DEFAULT_MAX_WORDS = 320;
    static final int DEFAULT_OVERLAP_WORDS = 40;
    private static final int SNIPPET_MAX_CHARS = 320;
    private static final Pattern HEADING_SPLIT = Pattern.compile("(?m)(?=^#{1,3}\\s+)");
    private static final Pattern WHITESPACE = Pattern.compile("\\s+");

    private TextChunker() {}

    static final class Chunk {
        final int index;
        final String heading;
        final String text;
        final String snippet;
        final String contentHash;

        Chunk(int index, String heading, String text, String snippet, String contentHash) {
            this.index = index;
            this.heading = heading;
            this.text = text;
            this.snippet = snippet;
            this.contentHash = contentHash;
        }
    }

    static List<Chunk> chunkDocument(String title, String summary, String body) {
        return chunkDocument(title, summary, body, DEFAULT_MAX_WORDS, DEFAULT_OVERLAP_WORDS);
    }

    static List<Chunk> chunkDocument(
            String title,
            String summary,
            String body,
            int maxWords,
            int overlapWords) {
        List<Chunk> out = new ArrayList<>();
        String cleanTitle = title == null ? "" : title.trim();
        String cleanSummary = summary == null ? "" : summary.trim();
        String cleanBody = body == null ? "" : body.trim();
        if (cleanBody.isEmpty() && cleanSummary.isEmpty() && cleanTitle.isEmpty()) {
            return out;
        }

        int safeMax = Math.max(40, maxWords);
        int safeOverlap = Math.max(0, Math.min(overlapWords, safeMax / 3));

        // Combine summary + body when body is short, or prepend summary to the first section
        String combined = cleanBody;
        if (!cleanSummary.isEmpty() && !cleanBody.toLowerCase(Locale.US).startsWith(cleanSummary.toLowerCase(Locale.US))) {
            combined = cleanBody.isEmpty() ? cleanSummary : (cleanSummary + "\n\n" + cleanBody);
        }
        if (combined.trim().isEmpty()) {
            combined = cleanTitle;
        }

        String[] sections = HEADING_SPLIT.split(combined);
        int idx = 0;
        for (String rawSection : sections) {
            String section = rawSection == null ? "" : rawSection.trim();
            if (section.isEmpty()) continue;

            String sectionHeading = "";
            int nl = section.indexOf('\n');
            String firstLine = nl >= 0 ? section.substring(0, nl).trim() : section;
            if (firstLine.startsWith("#")) {
                sectionHeading = firstLine.replaceFirst("^#{1,6}\\s*", "").trim();
            }

            String[] words = WHITESPACE.split(section);
            if (words.length <= safeMax) {
                String hash = sha256Hex(cleanTitle + "\n" + section);
                out.add(new Chunk(idx++, sectionHeading, section, makeSnippet(section), hash));
            } else {
                int start = 0;
                while (start < words.length) {
                    int end = Math.min(words.length, start + safeMax);
                    StringBuilder sb = new StringBuilder();
                    for (int w = start; w < end; w++) {
                        if (w > start) sb.append(' ');
                        sb.append(words[w]);
                    }
                    String piece = sb.toString().trim();
                    if (!piece.isEmpty()) {
                        String hash = sha256Hex(cleanTitle + "\n" + sectionHeading + "\n" + piece);
                        out.add(new Chunk(idx++, sectionHeading, piece, makeSnippet(piece), hash));
                    }
                    if (end >= words.length) break;
                    start = Math.max(start + 1, end - safeOverlap);
                }
            }
        }
        return out;
    }

    static String makeSnippet(String text) {
        if (text == null) return "";
        String compact = WHITESPACE.matcher(text.trim()).replaceAll(" ");
        if (compact.length() <= SNIPPET_MAX_CHARS) return compact;
        return compact.substring(0, SNIPPET_MAX_CHARS - 1).trim() + "…";
    }

    static String sha256Hex(String input) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest((input == null ? "" : input).getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(digest.length * 2);
            for (byte b : digest) {
                sb.append(Character.forDigit((b >> 4) & 0xF, 16));
                sb.append(Character.forDigit(b & 0xF, 16));
            }
            return sb.toString();
        } catch (Exception e) {
            return Integer.toHexString(input == null ? 0 : input.hashCode());
        }
    }
}
