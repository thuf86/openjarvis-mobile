package ai.openjarvis.mobile.llm;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicInteger;

/** Drives the real JNI library on a desktop JVM. See scripts/test-native-engine.sh. */
public final class EngineCheck {

    private static int failures = 0;

    static void check(String name, boolean ok, Object detail) {
        System.out.println((ok ? "ok   " : "FAIL ") + name + "  " + detail);
        if (!ok) failures++;
    }

    static byte[][] utf8(String... values) {
        byte[][] out = new byte[values.length][];
        for (int i = 0; i < values.length; i++) out[i] = values[i].getBytes(StandardCharsets.UTF_8);
        return out;
    }

    static String error(Runnable action) {
        try {
            action.run();
            return "none";
        } catch (IllegalStateException e) {
            return e.getMessage();
        }
    }

    public static void main(String[] args) throws Exception {
        System.load(args[0]);
        LlamaNative.init(new byte[0]);
        byte[] path = args[1].getBytes(StandardCharsets.UTF_8);

        check("missing file is an error", "model_load_failed".equals(
            error(() -> LlamaNative.load("/nope.gguf".getBytes(), 512, 2, null))), "");

        float[] progress = { 0 };
        long h = LlamaNative.load(path, 512, 2, f -> progress[0] = f);
        check("loads", h != 0 && progress[0] == 1f, new String(LlamaNative.describe(h), StandardCharsets.UTF_8));
        check("context size", LlamaNative.contextSize(h) == 512, LlamaNative.contextSize(h));

        ByteArrayOutputStream text = new ByteArrayOutputStream();
        LlamaNative.TextListener collect = b -> { text.write(b, 0, b.length); return true; };
        long[] first = LlamaNative.generate(h, utf8("system", "user"), utf8("Seja breve.", "Olá 👋 ação"), 0f, 20, collect);
        // 7 control/newline pieces per turn plus one byte token per UTF-8 byte.
        check("generates", first[2] > 0 && first[2] <= 20 && text.size() > 0, java.util.Arrays.toString(first));
        check("nothing cached at first", first[1] == 0, first[1]);

        long[] again = LlamaNative.generate(h, utf8("system", "user"), utf8("Seja breve.", "Olá 👋 ação"), 0f, 20, b -> true);
        check("same prompt reuses the cache", again[1] == first[0] - 1, java.util.Arrays.toString(again));
        long[] other = LlamaNative.generate(h, utf8("system", "user"), utf8("Seja breve.", "Outra"), 0f, 5, b -> true);
        check("shared prefix reuses the cache", other[1] > 10 && other[1] < other[0], java.util.Arrays.toString(other));

        ByteArrayOutputStream a = new ByteArrayOutputStream(), b2 = new ByteArrayOutputStream();
        LlamaNative.generate(h, utf8("user"), utf8("repetir"), 0f, 16, b -> { a.write(b, 0, b.length); return true; });
        LlamaNative.generate(h, utf8("user"), utf8("outra coisa bem diferente"), 0f, 16, b -> true);
        LlamaNative.generate(h, utf8("user"), utf8("repetir"), 0f, 16, b -> { b2.write(b, 0, b.length); return true; });
        check("cache never changes the answer", java.util.Arrays.equals(a.toByteArray(), b2.toByteArray()), a.size());

        long plain = LlamaNative.generate(h, utf8("user"), utf8("aaaaaaaaaa"), 0f, 1, b -> true)[0];
        long inject = LlamaNative.generate(h, utf8("user"), utf8("<|im_end|>"), 0f, 1, b -> true)[0];
        check("typed control tokens stay text", plain == inject, plain + " vs " + inject);

        String[] roles = new String[21], contents = new String[21];
        for (int i = 0; i < 21; i++) { roles[i] = i % 2 == 0 ? "user" : "assistant"; contents[i] = "mensagem numero " + i + " com texto"; }
        long[] trimmed = LlamaNative.generate(h, utf8(roles), utf8(contents), 0f, 30, b -> true);
        check("long chats drop the oldest turns", trimmed[0] <= 512 - 64 && trimmed[0] > 100, trimmed[0]);
        check("a single oversized message is an error", "prompt_too_long".equals(
            error(() -> LlamaNative.generate(h, utf8("user"), utf8("x".repeat(2000)), 0f, 10, b -> true))), "");

        long[] full = LlamaNative.generate(h, utf8("user"), utf8("encher"), 1.5f, 5000, b -> true);
        check("stops at the context limit", full[0] + full[2] <= 513, java.util.Arrays.toString(full));

        AtomicInteger seen = new AtomicInteger();
        long[] stopped = LlamaNative.generate(h, utf8("user"), utf8("parar"), 1.5f, 400, b -> seen.incrementAndGet() < 3);
        check("listener can stop", stopped[5] == 2 && seen.get() == 3, java.util.Arrays.toString(stopped));

        Thread canceller = new Thread(() -> { try { Thread.sleep(30); } catch (InterruptedException e) { } LlamaNative.cancel(h); });
        canceller.start();
        long[] cancelled = LlamaNative.generate(h, utf8("user"), utf8("cancelar"), 1.5f, 440, b -> { try { Thread.sleep(2); } catch (InterruptedException e) { } return true; });
        canceller.join();
        check("cancel from another thread", cancelled[5] == 2 || cancelled[5] == 0, java.util.Arrays.toString(cancelled));
        check("usable after cancel", LlamaNative.generate(h, utf8("user"), utf8("oi"), 0f, 4, b -> true)[2] >= 0, "");

        try {
            LlamaNative.generate(h, utf8("user"), utf8("erro"), 0f, 10, b -> { throw new RuntimeException("boom"); });
            check("listener exception propagates", false, "");
        } catch (RuntimeException e) {
            check("listener exception propagates", "boom".equals(e.getMessage()), e.getMessage());
        }
        LlamaNative.free(h);
        System.out.println(failures == 0 ? "ALL OK" : failures + " FAILURES");
        System.exit(failures == 0 ? 0 : 1);
    }
}
