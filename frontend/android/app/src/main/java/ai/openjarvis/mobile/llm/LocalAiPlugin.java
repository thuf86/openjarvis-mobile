package ai.openjarvis.mobile.llm;

import android.app.Activity;
import android.app.ActivityManager;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.StatFs;
import android.provider.OpenableColumns;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/** On-device models for the web layer; the JS side is src/lib/mobile/local-ai.ts. */
@CapacitorPlugin(name = "LocalAi")
public class LocalAiPlugin extends Plugin {

    /** Loading and generating share one model, so they share one thread. */
    private final ExecutorService engineThread = Executors.newSingleThreadExecutor();
    private final ExecutorService fileThread = Executors.newSingleThreadExecutor();
    private ModelStore store;
    private LocalEngine engine;
    private volatile String activeRequest;
    private volatile String cancelledRequest;

    @Override
    public void load() {
        store = new ModelStore(getContext());
    }

    @Override
    protected void handleOnDestroy() {
        LocalEngine current = engine;
        if (current != null) {
            current.cancel();
            engineThread.execute(current::unload);
        }
        engineThread.shutdown();
        fileThread.shutdown();
    }

    @PluginMethod
    public void deviceInfo(PluginCall call) {
        run(fileThread, call, () -> {
            ActivityManager.MemoryInfo memory = new ActivityManager.MemoryInfo();
            ((ActivityManager) getContext().getSystemService(Context.ACTIVITY_SERVICE)).getMemoryInfo(memory);
            StatFs disk = new StatFs(store.folder().getPath());
            JSObject out = new JSObject();
            out.put("model", Build.MANUFACTURER + " " + Build.MODEL);
            out.put("totalRam", memory.totalMem);
            out.put("availableRam", memory.availMem);
            out.put("freeStorage", disk.getAvailableBytes());
            out.put("supported", supported());
            return out;
        });
    }

    private static boolean supported() {
        for (String abi : Build.SUPPORTED_64_BIT_ABIS) if (abi.equals("arm64-v8a") || abi.equals("x86_64")) return true;
        return false;
    }

    @PluginMethod
    public void listModels(PluginCall call) {
        run(fileThread, call, () -> {
            JSArray active = new JSArray();
            for (ModelStore.Download d : store.downloads()) {
                JSObject item = new JSObject();
                item.put("name", d.name);
                item.put("state", d.state);
                item.put("received", d.received);
                item.put("total", d.total);
                item.put("errorCode", d.errorCode);
                active.put(item);
            }
            JSArray models = new JSArray();
            for (File file : store.installed()) {
                JSObject item = new JSObject();
                item.put("name", file.getName());
                item.put("size", file.length());
                models.put(item);
            }
            JSObject out = new JSObject();
            out.put("models", models);
            out.put("downloads", active);
            return out;
        });
    }

    @PluginMethod
    public void startDownload(PluginCall call) {
        run(fileThread, call, () -> {
            store.startDownload(call.getString("url", ""), call.getString("name"), call.getBoolean("wifiOnly", true));
            return new JSObject();
        });
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        run(fileThread, call, () -> {
            store.cancelDownload(call.getString("name"));
            return new JSObject();
        });
    }

    @PluginMethod
    public void deleteModel(PluginCall call) {
        // On the engine thread: the file must not vanish under a running reply.
        run(engineThread, call, () -> {
            File file = store.file(call.getString("name"));
            if (engine != null && file.getPath().equals(engine.loadedPath())) engine.unload();
            store.delete(file.getName());
            return new JSObject();
        });
    }

    @PluginMethod
    public void importModel(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
        startActivityForResult(call, intent, "importPicked");
    }

    @ActivityCallback
    private void importPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri uri = result.getData() == null ? null : result.getData().getData();
        if (result.getResultCode() != Activity.RESULT_OK || uri == null) {
            call.reject("cancelled", "cancelled");
            return;
        }
        run(fileThread, call, () -> {
            String name = null;
            long size = -1;
            try (Cursor row = getContext().getContentResolver().query(uri, null, null, null, null)) {
                if (row != null && row.moveToFirst()) {
                    int nameColumn = row.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    int sizeColumn = row.getColumnIndex(OpenableColumns.SIZE);
                    if (nameColumn >= 0) name = row.getString(nameColumn);
                    if (sizeColumn >= 0 && !row.isNull(sizeColumn)) size = row.getLong(sizeColumn);
                }
            }
            final long total = size;
            final long[] reported = { 0 };
            File file = store.importDocument(uri, name, (copied) -> {
                if (copied - reported[0] < (16 << 20)) return;
                reported[0] = copied;
                JSObject event = new JSObject();
                event.put("received", copied);
                event.put("total", total);
                notifyListeners("importProgress", event);
            });
            JSObject out = new JSObject();
            out.put("name", file.getName());
            out.put("size", file.length());
            return out;
        });
    }

    @PluginMethod
    public void loadModel(PluginCall call) {
        run(engineThread, call, () -> {
            loadEngine(call.getString("name"), call.getInt("contextSize", 4096));
            return new JSObject();
        });
    }

    @PluginMethod
    public void unloadModel(PluginCall call) {
        if (engine != null) engine.cancel();
        run(engineThread, call, () -> {
            if (engine != null) engine.unload();
            return new JSObject();
        });
    }

    /** Streams "token" events tagged with the request id, then resolves with the totals. */
    @PluginMethod
    public void generate(PluginCall call) {
        final String id = call.getString("requestId", "");
        run(engineThread, call, () -> {
            activeRequest = id;
            try {
                if (id.equals(cancelledRequest)) throw new IllegalStateException("cancelled");
                loadEngine(call.getString("name"), call.getInt("contextSize", 4096));
                List<LocalEngine.Message> messages = new ArrayList<>();
                JSArray input = call.getArray("messages", new JSArray());
                for (int i = 0; i < input.length(); i++) {
                    JSONObject message = input.getJSONObject(i);
                    messages.add(new LocalEngine.Message(message.getString("role"), message.getString("content")));
                }
                // Loading takes seconds; the user may have given up meanwhile.
                if (id.equals(cancelledRequest)) throw new IllegalStateException("cancelled");
                LocalEngine.Result result = engine.generate(
                    messages,
                    call.getFloat("temperature", 0.7f),
                    call.getInt("maxTokens", 1024),
                    (text) -> {
                        JSObject event = new JSObject();
                        event.put("requestId", id);
                        event.put("text", text);
                        notifyListeners("token", event);
                        if (id.equals(cancelledRequest)) engine.cancel();
                    }
                );
                JSObject out = new JSObject();
                out.put("promptTokens", result.promptTokens);
                out.put("completionTokens", result.completionTokens);
                out.put("promptMs", result.promptMs);
                out.put("generationMs", result.generationMs);
                out.put("finishReason", result.finishReason);
                return out;
            } finally {
                activeRequest = null;
            }
        });
    }

    @PluginMethod
    public void cancelGeneration(PluginCall call) {
        String id = call.getString("requestId", "");
        cancelledRequest = id;
        if (id.equals(activeRequest) && engine != null) engine.cancel();
        call.resolve();
    }

    /** Engine thread only. */
    private void loadEngine(String name, int contextSize) throws Exception {
        if (!supported()) throw new IllegalStateException("unsupported_cpu");
        File file = store.file(name);
        if (!file.exists()) throw new IllegalStateException("model_missing");
        if (engine == null) engine = new LocalEngine(getContext().getApplicationInfo().nativeLibraryDir);
        final int[] last = { -1 };
        engine.load(file, contextSize, (fraction) -> {
            int percent = Math.round(fraction * 100);
            if (percent == last[0]) return;
            last[0] = percent;
            JSObject event = new JSObject();
            event.put("percent", percent);
            notifyListeners("loadProgress", event);
        });
    }

    private interface Task {
        JSObject run() throws Exception;
    }

    private static void run(ExecutorService thread, PluginCall call, Task task) {
        thread.execute(() -> {
            try {
                call.resolve(task.run());
            } catch (Exception | LinkageError e) {
                String code = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
                call.reject(code, code, e instanceof Exception ? (Exception) e : new IllegalStateException(e));
            }
        });
    }
}
