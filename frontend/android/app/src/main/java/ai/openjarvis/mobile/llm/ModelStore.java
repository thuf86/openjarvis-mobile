package ai.openjarvis.mobile.llm;

import android.app.DownloadManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

/**
 * GGUF files in the app's own external folder. Downloads go through Android's
 * DownloadManager, so they survive the app being closed and resume by themselves.
 */
final class ModelStore {

    static final class Download {

        final String name;
        /** "queued", "downloading", "paused", "waiting-wifi" or "failed". */
        final String state;
        final long received;
        final long total;
        final int errorCode;

        Download(String name, String state, long received, long total, int errorCode) {
            this.name = name;
            this.state = state;
            this.received = received;
            this.total = total;
            this.errorCode = errorCode;
        }
    }

    interface CopyListener {
        void onCopied(long bytes);
    }

    private static final Pattern SAFE_NAME = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._-]{0,150}\\.gguf", Pattern.CASE_INSENSITIVE);
    private static final String PARTIAL = ".part";
    private static final String FOLDER = "models";

    private final Context context;
    private final DownloadManager manager;
    private final SharedPreferences downloads;

    ModelStore(Context context) {
        this.context = context.getApplicationContext();
        manager = (DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE);
        downloads = context.getSharedPreferences("model-downloads", Context.MODE_PRIVATE);
    }

    File folder() throws IOException {
        File dir = context.getExternalFilesDir(FOLDER);
        if (dir == null) throw new IOException("storage_unavailable");
        return dir;
    }

    /** Rejects anything that could escape the models folder. */
    static String requireSafeName(String name) {
        if (name == null || !SAFE_NAME.matcher(name).matches()) throw new IllegalArgumentException("invalid_name");
        return name;
    }

    /** Best-effort file name for a document picked by the user. */
    static String safeName(String displayName) {
        String base = displayName == null ? "" : displayName.replaceAll("(?i)\\.gguf$", "");
        base = base.replaceAll("[^A-Za-z0-9._-]+", "-").replaceAll("^[^A-Za-z0-9]+", "");
        if (base.length() > 140) base = base.substring(0, 140);
        return (base.isEmpty() ? "modelo" : base) + ".gguf";
    }

    File file(String name) throws IOException {
        return new File(folder(), requireSafeName(name));
    }

    List<File> installed() throws IOException {
        List<File> out = new ArrayList<>();
        File[] files = folder().listFiles();
        if (files != null) {
            for (File f : files) if (f.isFile() && SAFE_NAME.matcher(f.getName()).matches()) out.add(f);
        }
        return out;
    }

    void delete(String name) throws IOException {
        File target = file(name);
        if (target.exists() && !target.delete()) throw new IOException("delete_failed");
    }

    void startDownload(String url, String name, boolean wifiOnly) throws IOException {
        requireSafeName(name);
        Uri uri = Uri.parse(url);
        if (!"https".equalsIgnoreCase(uri.getScheme())) throw new IllegalArgumentException("https_required");
        if (file(name).exists()) throw new IOException("already_installed");
        if (downloads.contains(name)) return;
        File partial = new File(folder(), name + PARTIAL);
        if (partial.exists()) partial.delete();
        DownloadManager.Request request = new DownloadManager.Request(uri)
            .setTitle(name)
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE)
            .setAllowedOverMetered(!wifiOnly)
            .setAllowedOverRoaming(false)
            .setDestinationInExternalFilesDir(context, FOLDER, name + PARTIAL);
        downloads.edit().putLong(name, manager.enqueue(request)).apply();
    }

    void cancelDownload(String name) {
        long id = downloads.getLong(requireSafeName(name), -1);
        downloads.edit().remove(name).apply();
        if (id != -1) manager.remove(id);
    }

    /**
     * Current downloads. Finished ones are checked and moved into place here, so
     * a download completed while the app was closed shows up on the next call.
     */
    synchronized List<Download> downloads() throws IOException {
        List<Download> out = new ArrayList<>();
        for (String name : new ArrayList<>(downloads.getAll().keySet())) {
            long id = downloads.getLong(name, -1);
            try (Cursor row = manager.query(new DownloadManager.Query().setFilterById(id))) {
                if (row == null || !row.moveToFirst()) {
                    // Removed from the system's own download list.
                    downloads.edit().remove(name).apply();
                    continue;
                }
                int status = number(row, DownloadManager.COLUMN_STATUS);
                int reason = number(row, DownloadManager.COLUMN_REASON);
                long received = row.getLong(row.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
                long total = row.getLong(row.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
                if (status == DownloadManager.STATUS_SUCCESSFUL) {
                    if (!finish(name, id, total)) out.add(new Download(name, "failed", received, total, 0));
                } else if (status == DownloadManager.STATUS_FAILED) {
                    out.add(new Download(name, "failed", received, total, reason));
                } else {
                    String state = "queued";
                    if (status == DownloadManager.STATUS_RUNNING) state = "downloading";
                    else if (status == DownloadManager.STATUS_PAUSED) {
                        state = reason == DownloadManager.PAUSED_QUEUED_FOR_WIFI ? "waiting-wifi" : "paused";
                    }
                    out.add(new Download(name, state, received, total, 0));
                }
            }
        }
        return out;
    }

    private boolean finish(String name, long id, long total) throws IOException {
        File partial = new File(folder(), name + PARTIAL);
        File target = file(name);
        if (!partial.exists()) return target.exists() && forgetFinished(name, id);
        if ((total > 0 && partial.length() != total) || !isGguf(partial)) return false;
        return partial.renameTo(target) && forgetFinished(name, id);
    }

    private boolean forgetFinished(String name, long id) {
        downloads.edit().remove(name).apply();
        // The file was renamed, so this only clears the system's list entry.
        manager.remove(id);
        return true;
    }

    /** Copies a document chosen by the user into the models folder. */
    File importDocument(Uri source, String displayName, CopyListener listener) throws IOException {
        String name = safeName(displayName);
        File target = file(name);
        if (target.exists()) throw new IOException("already_installed");
        File partial = new File(folder(), name + ".import");
        try {
            try (InputStream in = context.getContentResolver().openInputStream(source);
                 FileOutputStream out = new FileOutputStream(partial)) {
                if (in == null) throw new IOException("unreadable_file");
                byte[] buffer = new byte[1 << 20];
                long copied = 0;
                boolean first = true;
                for (int read; (read = in.read(buffer)) > 0; ) {
                    // Reject a wrong file before copying gigabytes of it.
                    if (first && read >= 4 && !hasMagic(buffer)) throw new IOException("not_gguf");
                    first = false;
                    out.write(buffer, 0, read);
                    copied += read;
                    listener.onCopied(copied);
                }
            }
            if (!isGguf(partial)) throw new IOException("not_gguf");
            if (!partial.renameTo(target)) throw new IOException("import_failed");
            return target;
        } finally {
            if (partial.exists()) partial.delete();
        }
    }

    static boolean isGguf(File file) throws IOException {
        byte[] head = new byte[4];
        try (FileInputStream in = new FileInputStream(file)) {
            return in.read(head) == 4 && hasMagic(head);
        }
    }

    private static boolean hasMagic(byte[] head) {
        return head[0] == 'G' && head[1] == 'G' && head[2] == 'U' && head[3] == 'F';
    }

    private static int number(Cursor row, String column) {
        return row.getInt(row.getColumnIndexOrThrow(column));
    }
}
