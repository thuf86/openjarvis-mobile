#include "engine.h"

#include <algorithm>
#include <chrono>
#include <stdexcept>

#include "common.h"

namespace oj {

namespace {

constexpr int kBatch = 512;

using Clock = std::chrono::steady_clock;

int64_t elapsed_ms(Clock::time_point since) {
    return std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now() - since).count();
}

struct Cancelled {};

}  // namespace

std::string take_complete_utf8(std::string & pending) {
    // Walk back over at most three continuation bytes to the last lead byte
    // and hold it back when its sequence has not fully arrived yet.
    size_t keep = pending.size();
    for (size_t back = 1; back <= 4 && back <= pending.size(); ++back) {
        const auto byte = static_cast<unsigned char>(pending[pending.size() - back]);
        if ((byte & 0xC0) == 0x80) continue;
        const size_t need = byte < 0x80 ? 1 : (byte >> 5) == 0x6 ? 2 : (byte >> 4) == 0xE ? 3
                          : (byte >> 3) == 0x1E ? 4 : 1;
        if (need > back) keep = pending.size() - back;
        break;
    }
    std::string ready = pending.substr(0, keep);
    pending.erase(0, keep);
    return ready;
}

Engine::Engine(const std::string & path, int n_ctx, int n_threads, const ProgressSink & progress) {
    llama_model_params mp = llama_model_default_params();
    mp.n_gpu_layers = 0;
    ProgressSink sink = progress;
    if (sink) {
        mp.progress_callback = [](float value, void * data) {
            return (*static_cast<ProgressSink *>(data))(value);
        };
        mp.progress_callback_user_data = &sink;
    }
    model_ = llama_model_load_from_file(path.c_str(), mp);
    if (!model_) throw std::runtime_error("model_load_failed");
    vocab_ = llama_model_get_vocab(model_);

    llama_context_params cp = llama_context_default_params();
    const int trained = llama_model_n_ctx_train(model_);
    cp.n_ctx = static_cast<uint32_t>(trained > 0 ? std::min(n_ctx, trained) : n_ctx);
    cp.n_batch = kBatch;
    cp.n_ubatch = kBatch;
    cp.n_seq_max = 1;
    cp.n_threads = n_threads;
    cp.n_threads_batch = n_threads;
    cp.no_perf = true;
    ctx_ = llama_init_from_model(model_, cp);
    if (!ctx_) {
        llama_model_free(model_);
        model_ = nullptr;
        throw std::runtime_error("context_alloc_failed");
    }
    llama_set_abort_callback(
        ctx_, [](void * data) { return static_cast<Engine *>(data)->cancelled_.load(); }, this);
    try {
        templates_ = common_chat_templates_init(model_, "");
    } catch (const std::exception &) {
        // A template llama.cpp cannot parse: ChatML is the common ground.
        templates_ = common_chat_templates_init(model_, "chatml");
    }
}

Engine::~Engine() {
    templates_.reset();
    if (ctx_) llama_free(ctx_);
    if (model_) llama_model_free(model_);
}

std::string Engine::description() const {
    char buffer[256] = {0};
    llama_model_desc(model_, buffer, sizeof(buffer));
    return buffer;
}

Engine::Prompt Engine::render(const std::vector<Message> & messages) const {
    common_chat_templates_inputs inputs;
    for (const auto & message : messages) {
        common_chat_msg msg;
        msg.role = message.role;
        msg.content = message.content;
        inputs.messages.push_back(std::move(msg));
    }
    inputs.add_generation_prompt = true;
    // Long hidden reasoning is unusably slow on a phone CPU.
    inputs.enable_thinking = false;
    // The template drops its own BOS when we are the ones adding it.
    inputs.add_bos = llama_vocab_get_add_bos(vocab_);

    Prompt prompt;
    if (inputs.add_bos) prompt.tokens.push_back(llama_vocab_bos(vocab_));
    const auto params = common_chat_templates_apply(templates_.get(), inputs);
    for (const auto & part : params.prompt.parts) {
        // Text typed by the user must never turn into control tokens.
        const auto tokens = common_tokenize(vocab_, part.text, /*add_special=*/false,
                                            /*parse_special=*/!part.is_input());
        prompt.tokens.insert(prompt.tokens.end(), tokens.begin(), tokens.end());
        prompt.tail = part.text;
    }
    return prompt;
}

void Engine::forget() {
    llama_memory_clear(llama_get_memory(ctx_), true);
    history_.clear();
}

void Engine::decode_prompt(const std::vector<llama_token> & prompt, int32_t & cached) {
    size_t common = 0;
    while (common < history_.size() && common < prompt.size() && history_[common] == prompt[common]) {
        ++common;
    }
    // At least one token must be decoded again to get fresh logits.
    if (common == prompt.size()) --common;
    if (common < history_.size() || common == 0) {
        // Recurrent and hybrid models cannot rewind; they start over.
        if (common == 0 ||
            !llama_memory_seq_rm(llama_get_memory(ctx_), 0, static_cast<llama_pos>(common), -1)) {
            forget();
            common = 0;
        } else {
            history_.resize(common);
        }
    }
    cached = static_cast<int32_t>(common);
    for (size_t at = common; at < prompt.size();) {
        const size_t count = std::min<size_t>(kBatch, prompt.size() - at);
        llama_batch batch = llama_batch_get_one(const_cast<llama_token *>(prompt.data() + at),
                                                static_cast<int32_t>(count));
        const int status = llama_decode(ctx_, batch);
        if (status != 0) {
            forget();
            if (cancelled_) throw Cancelled{};
            throw std::runtime_error("decode_failed");
        }
        history_.insert(history_.end(), prompt.begin() + at, prompt.begin() + at + count);
        at += count;
    }
}

Result Engine::generate(const std::vector<Message> & input, float temperature, int max_tokens,
                        const TokenSink & sink) {
    cancelled_ = false;
    Result result;
    const int n_ctx = context_size();
    // Room kept for the answer; the rest is available to the conversation.
    const int reserve = std::clamp(max_tokens, 64, std::max(64, n_ctx / 3));

    std::vector<Message> messages = input;
    Prompt prompt = render(messages);
    while (static_cast<int>(prompt.tokens.size()) > n_ctx - reserve) {
        // Drop the oldest turn, never the system prompt nor the last message.
        const size_t first = !messages.empty() && messages.front().role == "system" ? 1 : 0;
        if (messages.size() <= first + 1) throw std::runtime_error("prompt_too_long");
        messages.erase(messages.begin() + first);
        // Templates expect the conversation to start with the user.
        while (messages.size() > first + 1 && messages[first].role != "user") {
            messages.erase(messages.begin() + first);
        }
        prompt = render(messages);
    }
    if (prompt.tokens.empty()) throw std::runtime_error("empty_prompt");
    result.prompt_tokens = static_cast<int32_t>(prompt.tokens.size());

    auto started = Clock::now();
    try {
        decode_prompt(prompt.tokens, result.cached_tokens);
    } catch (const Cancelled &) {
        result.prompt_ms = elapsed_ms(started);
        result.finish = Finish::Cancelled;
        return result;
    }
    result.prompt_ms = elapsed_ms(started);

    llama_sampler * chain = llama_sampler_chain_init(llama_sampler_chain_default_params());
    std::unique_ptr<llama_sampler, decltype(&llama_sampler_free)> sampler(chain, llama_sampler_free);
    llama_sampler_chain_add(chain, llama_sampler_init_penalties(llama_vocab_n_tokens(vocab_), 64, 1.05f, 0.0f, 0.0f));
    if (temperature <= 0.0f) {
        llama_sampler_chain_add(chain, llama_sampler_init_greedy());
    } else {
        llama_sampler_chain_add(chain, llama_sampler_init_top_k(40));
        llama_sampler_chain_add(chain, llama_sampler_init_top_p(0.95f, 1));
        llama_sampler_chain_add(chain, llama_sampler_init_min_p(0.05f, 1));
        llama_sampler_chain_add(chain, llama_sampler_init_temp(temperature));
        llama_sampler_chain_add(chain, llama_sampler_init_dist(LLAMA_DEFAULT_SEED));
    }

    started = Clock::now();
    // Always-reasoning models open the block inside the prompt; reopen it in
    // the reply so the interface can tell reasoning from the answer.
    const std::string & tail = prompt.tail;
    const size_t last = tail.find_last_not_of(" \n");
    if (last != std::string::npos && last >= 6 && tail.compare(last - 6, 7, "<think>") == 0) {
        sink("<think>\n");
    }
    std::string pending;
    while (true) {
        if (cancelled_) { result.finish = Finish::Cancelled; break; }
        if (result.completion_tokens >= max_tokens || static_cast<int>(history_.size()) >= n_ctx) {
            result.finish = Finish::Length;
            break;
        }
        llama_token token = llama_sampler_sample(chain, ctx_, -1);
        if (llama_vocab_is_eog(vocab_, token)) break;
        ++result.completion_tokens;
        pending += common_token_to_piece(vocab_, token, /*special=*/false);
        const std::string ready = take_complete_utf8(pending);
        if (!ready.empty() && !sink(ready)) { result.finish = Finish::Cancelled; break; }
        if (llama_decode(ctx_, llama_batch_get_one(&token, 1)) != 0) {
            forget();
            if (cancelled_) { result.finish = Finish::Cancelled; break; }
            throw std::runtime_error("decode_failed");
        }
        history_.push_back(token);
    }
    result.generation_ms = elapsed_ms(started);
    return result;
}

}  // namespace oj
