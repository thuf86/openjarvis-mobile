// On-device chat engine: a thin layer over llama.cpp with no Android or JNI
// dependency, so the same code runs in the host tests (see cpp/tests).
#pragma once

#include <atomic>
#include <cstdint>
#include <functional>
#include <memory>
#include <string>
#include <vector>

#include "chat.h"
#include "llama.h"

namespace oj {

struct Message {
    std::string role;
    std::string content;
};

enum class Finish { Stop = 0, Length = 1, Cancelled = 2 };

struct Result {
    int32_t prompt_tokens = 0;      // whole prompt, cached part included
    int32_t cached_tokens = 0;      // prompt tokens reused from the last turn
    int32_t completion_tokens = 0;
    int64_t prompt_ms = 0;
    int64_t generation_ms = 0;
    Finish finish = Finish::Stop;
};

// Receives complete UTF-8 sequences only. Return false to stop.
using TokenSink = std::function<bool(const std::string &)>;
using ProgressSink = std::function<bool(float)>;

class Engine {
  public:
    // Throws std::runtime_error with a readable reason.
    Engine(const std::string & path, int n_ctx, int n_threads, const ProgressSink & progress);
    ~Engine();
    Engine(const Engine &) = delete;
    Engine & operator=(const Engine &) = delete;

    // Not re-entrant: callers serialise generate(); cancel() is thread-safe.
    Result generate(const std::vector<Message> & messages, float temperature, int max_tokens,
                    const TokenSink & sink);
    void cancel() { cancelled_ = true; }

    int context_size() const { return static_cast<int>(llama_n_ctx(ctx_)); }
    std::string description() const;

  private:
    struct Prompt {
        std::vector<llama_token> tokens;
        std::string tail;  // last piece of template text
    };
    Prompt render(const std::vector<Message> & messages) const;
    void forget();
    void decode_prompt(const std::vector<llama_token> & prompt, int32_t & cached);

    llama_model * model_ = nullptr;
    llama_context * ctx_ = nullptr;
    const llama_vocab * vocab_ = nullptr;
    common_chat_templates_ptr templates_;
    std::vector<llama_token> history_;  // tokens currently held in the KV cache
    std::atomic<bool> cancelled_{false};
};

// Splits off the longest prefix of `pending` made of whole UTF-8 sequences.
std::string take_complete_utf8(std::string & pending);

}  // namespace oj
