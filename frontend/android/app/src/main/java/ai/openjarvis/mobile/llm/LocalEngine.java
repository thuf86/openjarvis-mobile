package ai.openjarvis.mobile.llm;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileReader;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;

/**
 * One loaded model at a time. {@link #load} and {@link #generate} must run on a
 * single worker thread; {@link #cancel} may be called from any thread.
 */
public final class LocalEngine {

    public interface ProgressListener {
        void onProgress(float fraction);
    }

    public interface TextListener {
        void onText(String text);
    }

    public static final class Message {

        final String role;
        final String content;

        public Message(String role, String content) {
            this.role = role;
            this.content = content;
        }
    }

    public static final class Result {

        public final long promptTokens;
        public final long completionTokens;
        public final long promptMs;
        public final long generationMs;
        /** "stop", "length" or "cancelled". */
        public final String finishReason;

        Result(long[] raw) {
            promptTokens = raw[0];
            completionTokens = raw[2];
            promptMs = raw[3];
            generationMs = raw[4];
            finishReason = raw[5] == 0 ? "stop" : raw[5] == 1 ? "length" : "cancelled";
        }
    }

    private final Object handleLock = new Object();
    private long handle;
    private String loadedPath;
    private int loadedContext;

    /** @param libraryDir where Android unpacked the per-CPU libraries. */
    public LocalEngine(String libraryDir) {
        System.loadLibrary("openjarvis_llm");
        LlamaNative.init(utf8(libraryDir));
    }

    public String loadedPath() {
        synchronized (handleLock) {
            return handle == 0 ? null : loadedPath;
        }
    }

    public void load(File model, int contextSize, ProgressListener listener) {
        synchronized (handleLock) {
            if (handle != 0 && model.getPath().equals(loadedPath) && contextSize == loadedContext) return;
        }
        unload();
        long loaded = LlamaNative.load(
            utf8(model.getPath()),
            contextSize,
            threadCount(),
            listener == null ? null : listener::onProgress
        );
        synchronized (handleLock) {
            handle = loaded;
            loadedPath = model.getPath();
            loadedContext = contextSize;
        }
    }

    public void unload() {
        synchronized (handleLock) {
            if (handle != 0) LlamaNative.free(handle);
            handle = 0;
            loadedPath = null;
        }
    }

    public Result generate(List<Message> messages, float temperature, int maxTokens, TextListener listener) {
        final long current;
        synchronized (handleLock) {
            current = handle;
        }
        if (current == 0) throw new IllegalStateException("no_model_loaded");
        byte[][] roles = new byte[messages.size()][];
        byte[][] contents = new byte[messages.size()][];
        for (int i = 0; i < roles.length; i++) {
            roles[i] = utf8(messages.get(i).role);
            contents[i] = utf8(messages.get(i).content);
        }
        return new Result(
            LlamaNative.generate(current, roles, contents, temperature, maxTokens, (bytes) -> {
                listener.onText(new String(bytes, StandardCharsets.UTF_8));
                return true;
            })
        );
    }

    public void cancel() {
        synchronized (handleLock) {
            if (handle != 0) LlamaNative.cancel(handle);
        }
    }

    /**
     * Fast cores only: a thread on an efficiency core makes every other thread
     * wait for it, so using all cores is slower than using the big ones.
     */
    static int threadCount() {
        int cores = Runtime.getRuntime().availableProcessors();
        long[] frequencies = new long[cores];
        for (int i = 0; i < cores; i++) {
            File file = new File("/sys/devices/system/cpu/cpu" + i + "/cpufreq/cpuinfo_max_freq");
            try (BufferedReader reader = new BufferedReader(new FileReader(file))) {
                frequencies[i] = Long.parseLong(reader.readLine().trim());
            } catch (IOException | RuntimeException e) {
                return clampThreads(cores / 2);
            }
        }
        return threadCount(frequencies);
    }

    static int threadCount(long[] maxFrequencies) {
        long slowest = Long.MAX_VALUE;
        for (long f : maxFrequencies) slowest = Math.min(slowest, f);
        int fast = 0;
        for (long f : maxFrequencies) if (f > slowest) fast++;
        // Every core equal: leave half for the system and the interface.
        return clampThreads(fast == 0 ? maxFrequencies.length / 2 : fast);
    }

    private static int clampThreads(int threads) {
        return Math.max(2, Math.min(6, threads));
    }

    private static byte[] utf8(String text) {
        return text.getBytes(StandardCharsets.UTF_8);
    }
}
