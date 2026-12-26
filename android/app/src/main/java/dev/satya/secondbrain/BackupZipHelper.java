package dev.satya.secondbrain;

import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.net.Uri;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;
import org.json.JSONArray;
import org.json.JSONObject;

final class BackupZipHelper {
    private BackupZipHelper() { }

    private static void extractDbFromBackupZip(Context context, Uri sourceUri, String dbName, File tempDb) throws IOException {
        boolean foundDb = false;
        try (InputStream rawIn = context.getContentResolver().openInputStream(sourceUri)) {
            if (rawIn == null) throw new IOException("No input stream");
            try (ZipInputStream zis = new ZipInputStream(rawIn)) {
                ZipEntry entry;
                final long maxBackupBytes = 256L * 1024L * 1024L;
                while ((entry = zis.getNextEntry()) != null) {
                    if (entry.getName().equals(dbName)) {
                        try (FileOutputStream fos = new FileOutputStream(tempDb)) {
                            byte[] buffer = new byte[8192];
                            long totalRead = 0L;
                            int read;
                            while ((read = zis.read(buffer)) != -1) {
                                totalRead += read;
                                if (totalRead > maxBackupBytes) {
                                    throw new IOException("Backup database exceeds maximum safe size");
                                }
                                fos.write(buffer, 0, read);
                            }
                        }
                        foundDb = true;
                        break;
                    }
                    zis.closeEntry();
                }
            }
        }
        if (!foundDb || tempDb.length() < 16) {
            throw new IOException("Backup zip does not contain " + dbName);
        }
    }

    private static void validateRestoredSqlite(File tempDb) throws IOException {
        byte[] header = new byte[16];
        try (FileInputStream check = new FileInputStream(tempDb)) {
            if (check.read(header) != 16) throw new IOException("Invalid SQLite file");
        }
        if (!"SQLite format 3\0".equals(new String(header, StandardCharsets.US_ASCII))) {
            throw new IOException("Invalid SQLite header");
        }
        SQLiteDatabase checkDb = SQLiteDatabase.openDatabase(
                tempDb.getPath(), null, SQLiteDatabase.OPEN_READWRITE | SQLiteDatabase.NO_LOCALIZED_COLLATORS);
        try {
            int backupVersion = checkDb.getVersion();
            if (backupVersion > DatabaseHelper.DATABASE_VERSION) {
                throw new IOException("Backup is from a newer app version");
            }
            try (Cursor c = checkDb.rawQuery("PRAGMA quick_check", null)) {
                if (!c.moveToFirst() || !"ok".equalsIgnoreCase(c.getString(0))) {
                    throw new IOException("Backup integrity check failed");
                }
            }
            String[] requiredTables = backupVersion >= 15
                    ? new String[]{"users", "tasks", "metrics", "metric_entries", "journal", "messages", "memories", "automations", "task_tracker_links", "reminders"}
                    : backupVersion >= 9
                    ? new String[]{"users", "tasks", "metrics", "metric_entries", "journal", "messages", "memories", "automations", "task_tracker_links"}
                    : backupVersion >= 7
                        ? new String[]{"users", "tasks", "metrics", "metric_entries", "journal", "messages", "memories", "automations"}
                        : new String[]{"users", "tasks", "metrics", "metric_entries", "journal", "messages", "memories"};
            for (String table : requiredTables) {
                try (Cursor tc = checkDb.rawQuery(
                        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=? LIMIT 1",
                        new String[]{table})) {
                    if (!tc.moveToFirst()) {
                        throw new IOException("Backup is missing required table: " + table);
                    }
                }
            }
            try (Cursor c = checkDb.rawQuery("PRAGMA wal_checkpoint(TRUNCATE)", null)) {
                c.moveToFirst();
            }
        } finally {
            checkDb.close();
        }
    }

    private static void moveOrCopy(File src, File dst) throws IOException {
        if (!src.renameTo(dst)) {
            copyFile(src, dst);
            src.delete();
        }
    }

    private static void swapDatabaseFiles(DatabaseHelper dbHelper, File dbFile, File stagedDb, File backupOld) throws Exception {
        synchronized (dbHelper) {
            try (Cursor c = dbHelper.getWritableDatabase().rawQuery("PRAGMA wal_checkpoint(TRUNCATE)", null)) {
                c.moveToFirst();
            }
            dbHelper.close();
            if (backupOld.exists()) backupOld.delete();
            new File(dbFile.getPath() + "-wal").delete();
            new File(dbFile.getPath() + "-shm").delete();
            boolean movedOld = false;
            if (dbFile.exists()) {
                moveOrCopy(dbFile, backupOld);
                movedOld = true;
            }
            try {
                moveOrCopy(stagedDb, dbFile);
                dbHelper.getWritableDatabase();
                if (backupOld.exists()) backupOld.delete();
            } catch (Exception e) {
                dbHelper.close();
                new File(dbFile.getPath() + "-wal").delete();
                new File(dbFile.getPath() + "-shm").delete();
                if (dbFile.exists()) dbFile.delete();
                if (movedOld && backupOld.exists()) moveOrCopy(backupOld, dbFile);
                throw e;
            } finally {
                if (stagedDb.exists()) stagedDb.delete();
            }
        }
    }

    static void restoreBackupZip(Context context, DatabaseHelper dbHelper, AndroidBridge bridge, Uri sourceUri) throws Exception {
        String dbName = dbHelper.getDatabaseName();
        File tempDb = new File(context.getCacheDir(), "restore-" + System.currentTimeMillis() + ".db");
        try {
            extractDbFromBackupZip(context, sourceUri, dbName, tempDb);
            validateRestoredSqlite(tempDb);
            if (bridge != null) bridge.cancelAiRequest();

            File dbFile = context.getDatabasePath(dbName);
            File dbDir = dbFile.getParentFile();
            if (dbDir != null && !dbDir.exists()) dbDir.mkdirs();
            File baseDir = dbDir != null ? dbDir : context.getCacheDir();
            File stagedDb = new File(baseDir, dbName + ".restore-staging");
            File backupOld = new File(baseDir, dbName + ".pre-restore");
            copyFile(tempDb, stagedDb);

            AndroidBridge.ThrowingRunnable swapTask = () -> {
                swapDatabaseFiles(dbHelper, dbFile, stagedDb, backupOld);
                dbHelper.clearAllVectorChunks();
            };
            if (bridge != null) bridge.runSerializedDbTask(swapTask);
            else swapTask.run();
        } finally {
            if (tempDb.exists()) tempDb.delete();
            new File(tempDb.getPath() + "-wal").delete();
            new File(tempDb.getPath() + "-shm").delete();
        }
    }

    private static void copyFile(File src, File dst) throws IOException {
        try (FileInputStream in = new FileInputStream(src);
             FileOutputStream out = new FileOutputStream(dst)) {
            byte[] buf = new byte[8192];
            int read;
            while ((read = in.read(buf)) != -1) {
                out.write(buf, 0, read);
            }
            out.flush();
            try {
                out.getFD().sync();
            } catch (IOException ignored) { }
        }
    }

    private static int optArrayLen(JSONObject obj, String key) {
        JSONArray arr = obj.optJSONArray(key);
        return arr != null ? arr.length() : 0;
    }

    private static JSONObject buildBackupManifest(JSONObject workspace) throws Exception {
        JSONObject manifest = new JSONObject();
        manifest.put("app", "Daydesk");
        manifest.put("format_version", 1);
        SimpleDateFormat exportedFmt = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
        exportedFmt.setTimeZone(TimeZone.getTimeZone("UTC"));
        manifest.put("exported_at", exportedFmt.format(new Date()));
        manifest.put("includes_api_key", false);
        JSONObject counts = new JSONObject();
        counts.put("tasks", optArrayLen(workspace, "tasks"));
        counts.put("journal", optArrayLen(workspace, "journal"));
        counts.put("messages", optArrayLen(workspace, "messages"));
        counts.put("metrics", optArrayLen(workspace, "metrics"));
        counts.put("metric_entries", optArrayLen(workspace, "metricEntries"));
        counts.put("memories", optArrayLen(workspace, "memories"));
        manifest.put("counts", counts);
        return manifest;
    }

    private static void collectBackupMemories(DatabaseHelper dbHelper, JSONObject workspace, ArrayList<String[]> memoryEntries) throws Exception {
        JSONArray memories = workspace.optJSONArray("memories");
        if (memories == null) return;
        for (int i = 0; i < memories.length(); i++) {
            JSONObject meta = memories.optJSONObject(i);
            if (meta == null) continue;
            String id = meta.optString("id", "");
            String name = meta.optString("filename", id + ".md");
            if (id.isEmpty() || name.contains("..") || name.contains("/")) continue;
            JSONObject full = dbHelper.getMemory(id);
            memoryEntries.add(new String[]{name, full.optString("content", "")});
        }
    }

    static void writeBackupZip(Context context, DatabaseHelper dbHelper, AndroidBridge bridge, Uri targetUri) throws Exception {
        final String dbName = dbHelper.getDatabaseName();
        final File snapshotDb = new File(context.getCacheDir(), "backup-snap-" + System.currentTimeMillis() + ".db");
        final JSONObject[] workspaceHolder = new JSONObject[1];
        final ArrayList<String[]> memoryEntries = new ArrayList<>();
        try {
            AndroidBridge.ThrowingRunnable snapshotTask = () -> {
                synchronized (dbHelper) {
                    try (Cursor c = dbHelper.getWritableDatabase().rawQuery("PRAGMA wal_checkpoint(TRUNCATE)", null)) {
                        c.moveToFirst();
                    }
                    File dbFile = context.getDatabasePath(dbName);
                    if (dbFile == null || !dbFile.exists()) {
                        throw new IOException("Database file not found");
                    }
                    JSONObject workspace = dbHelper.getWorkspaceData(false);
                    workspaceHolder[0] = workspace;
                    collectBackupMemories(dbHelper, workspace, memoryEntries);
                    copyFile(dbFile, snapshotDb);
                }
            };
            if (bridge != null) bridge.runSerializedDbTask(snapshotTask);
            else snapshotTask.run();

            JSONObject manifest = buildBackupManifest(workspaceHolder[0]);
            try (OutputStream rawOut = context.getContentResolver().openOutputStream(targetUri)) {
                if (rawOut == null) throw new IOException("No output stream");
                try (ZipOutputStream zos = new ZipOutputStream(rawOut)) {
                    zos.putNextEntry(new ZipEntry("manifest.json"));
                    zos.write(manifest.toString(2).getBytes(StandardCharsets.UTF_8));
                    zos.closeEntry();

                    zos.putNextEntry(new ZipEntry(dbName));
                    try (FileInputStream fis = new FileInputStream(snapshotDb)) {
                        byte[] buffer = new byte[8192];
                        int read;
                        while ((read = fis.read(buffer)) != -1) {
                            zos.write(buffer, 0, read);
                        }
                    }
                    zos.closeEntry();

                    JSONObject exportedProfile = workspaceHolder[0] != null ? workspaceHolder[0].optJSONObject("profile") : null;
                    String profileMd = exportedProfile != null ? exportedProfile.optString("profile_md", "") : "";
                    if (!profileMd.isEmpty()) {
                        zos.putNextEntry(new ZipEntry("Profile.md"));
                        zos.write(profileMd.getBytes(StandardCharsets.UTF_8));
                        zos.closeEntry();
                    }

                    for (String[] entry : memoryEntries) {
                        zos.putNextEntry(new ZipEntry("memories/" + entry[0]));
                        zos.write(entry[1].getBytes(StandardCharsets.UTF_8));
                        zos.closeEntry();
                    }
                }
            }
        } finally {
            if (snapshotDb.exists()) snapshotDb.delete();
        }
    }
}
