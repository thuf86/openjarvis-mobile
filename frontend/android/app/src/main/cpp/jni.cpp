// JNI bridge for ai.openjarvis.mobile.llm.LlamaNative.
//
// Text crosses the boundary as UTF-8 byte arrays: JNI's own string functions
// use modified UTF-8, which mangles emoji.
#include <jni.h>

#include <cstdio>
#include <mutex>
#include <stdexcept>
#include <string>
#include <vector>

#include "engine.h"
#include "ggml-backend.h"

#ifdef __ANDROID__
#include <android/log.h>
#endif

namespace {

struct JavaException {};

std::string to_string(JNIEnv * env, jbyteArray bytes) {
    if (!bytes) return {};
    const jsize size = env->GetArrayLength(bytes);
    std::string out(static_cast<size_t>(size), '\0');
    env->GetByteArrayRegion(bytes, 0, size, reinterpret_cast<jbyte *>(out.data()));
    return out;
}

jbyteArray to_bytes(JNIEnv * env, const std::string & text) {
    jbyteArray out = env->NewByteArray(static_cast<jsize>(text.size()));
    if (!out) throw JavaException{};
    env->SetByteArrayRegion(out, 0, static_cast<jsize>(text.size()),
                            reinterpret_cast<const jbyte *>(text.data()));
    return out;
}

void raise(JNIEnv * env, const char * message) {
    if (env->ExceptionCheck()) return;
    env->ThrowNew(env->FindClass("java/lang/IllegalStateException"), message);
}

oj::Engine * engine(jlong handle) { return reinterpret_cast<oj::Engine *>(handle); }

void log_line(ggml_log_level level, const char * text, void *) {
    if (level != GGML_LOG_LEVEL_WARN && level != GGML_LOG_LEVEL_ERROR) return;
#ifdef __ANDROID__
    __android_log_write(level == GGML_LOG_LEVEL_ERROR ? ANDROID_LOG_ERROR : ANDROID_LOG_WARN, "llama", text);
#else
    std::fputs(text, stderr);
#endif
}

}  // namespace

extern "C" {

JNIEXPORT void JNICALL
Java_ai_openjarvis_mobile_llm_LlamaNative_init(JNIEnv * env, jclass, jbyteArray library_dir) {
    static std::once_flag once;
    const std::string dir = to_string(env, library_dir);
    std::call_once(once, [&] {
        llama_log_set(log_line, nullptr);
        // Picks the CPU build that matches this phone (dotprod, i8mm, SVE...).
        if (!dir.empty()) ggml_backend_load_all_from_path(dir.c_str());
        llama_backend_init();
    });
}

JNIEXPORT jlong JNICALL
Java_ai_openjarvis_mobile_llm_LlamaNative_load(JNIEnv * env, jclass, jbyteArray path, jint n_ctx,
                                               jint n_threads, jobject listener) {
    try {
        jmethodID on_progress = nullptr;
        if (listener) {
            on_progress = env->GetMethodID(env->GetObjectClass(listener), "onProgress", "(F)V");
            if (!on_progress) return 0;
        }
        auto progress = [&](float value) {
            if (listener) env->CallVoidMethod(listener, on_progress, value);
            return !env->ExceptionCheck();
        };
        return reinterpret_cast<jlong>(new oj::Engine(to_string(env, path), n_ctx, n_threads, progress));
    } catch (const std::exception & e) {
        raise(env, e.what());
    }
    return 0;
}

JNIEXPORT void JNICALL
Java_ai_openjarvis_mobile_llm_LlamaNative_free(JNIEnv *, jclass, jlong handle) {
    delete engine(handle);
}

JNIEXPORT void JNICALL
Java_ai_openjarvis_mobile_llm_LlamaNative_cancel(JNIEnv *, jclass, jlong handle) {
    if (handle) engine(handle)->cancel();
}

JNIEXPORT jint JNICALL
Java_ai_openjarvis_mobile_llm_LlamaNative_contextSize(JNIEnv *, jclass, jlong handle) {
    return engine(handle)->context_size();
}

JNIEXPORT jbyteArray JNICALL
Java_ai_openjarvis_mobile_llm_LlamaNative_describe(JNIEnv * env, jclass, jlong handle) {
    try {
        return to_bytes(env, engine(handle)->description());
    } catch (const JavaException &) {
        return nullptr;
    }
}

// Returns {promptTokens, cachedTokens, completionTokens, promptMs, generationMs, finish}.
JNIEXPORT jlongArray JNICALL
Java_ai_openjarvis_mobile_llm_LlamaNative_generate(JNIEnv * env, jclass, jlong handle,
                                                   jobjectArray roles, jobjectArray contents,
                                                   jfloat temperature, jint max_tokens,
                                                   jobject listener) {
    try {
        std::vector<oj::Message> messages;
        const jsize count = env->GetArrayLength(roles);
        for (jsize i = 0; i < count; ++i) {
            auto role = static_cast<jbyteArray>(env->GetObjectArrayElement(roles, i));
            auto content = static_cast<jbyteArray>(env->GetObjectArrayElement(contents, i));
            messages.push_back({to_string(env, role), to_string(env, content)});
            env->DeleteLocalRef(role);
            env->DeleteLocalRef(content);
        }
        jmethodID on_text = env->GetMethodID(env->GetObjectClass(listener), "onText", "([B)Z");
        if (!on_text) return nullptr;
        const oj::Result r = engine(handle)->generate(
            messages, temperature, max_tokens, [&](const std::string & text) {
                jbyteArray bytes = to_bytes(env, text);
                const jboolean go_on = env->CallBooleanMethod(listener, on_text, bytes);
                env->DeleteLocalRef(bytes);
                return !env->ExceptionCheck() && go_on;
            });
        if (env->ExceptionCheck()) return nullptr;
        const jlong values[] = {r.prompt_tokens, r.cached_tokens, r.completion_tokens,
                                r.prompt_ms, r.generation_ms, static_cast<jlong>(r.finish)};
        jlongArray out = env->NewLongArray(6);
        if (out) env->SetLongArrayRegion(out, 0, 6, values);
        return out;
    } catch (const JavaException &) {
        // The pending Java exception is the error.
    } catch (const std::exception & e) {
        raise(env, e.what());
    }
    return nullptr;
}

}  // extern "C"
