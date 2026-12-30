package ai.openjarvis.mobile.llm;

/** Raw JNI surface of {@code libopenjarvis_llm}. Use {@link LocalEngine} instead. */
final class LlamaNative {

    interface ProgressListener {
        void onProgress(float fraction);
    }

    interface TextListener {
        /** @param utf8 whole UTF-8 sequences. Return false to stop generating. */
        boolean onText(byte[] utf8);
    }

    private LlamaNative() {}

    static native void init(byte[] libraryDir);

    static native long load(byte[] path, int contextSize, int threads, ProgressListener listener);

    static native void free(long handle);

    static native void cancel(long handle);

    static native int contextSize(long handle);

    static native byte[] describe(long handle);

    static native long[] generate(
        long handle,
        byte[][] roles,
        byte[][] contents,
        float temperature,
        int maxTokens,
        TextListener listener
    );
}
