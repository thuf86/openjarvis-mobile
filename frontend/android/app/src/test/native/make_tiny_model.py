"""Write a tiny random llama GGUF: enough to exercise the engine, not to chat.

Usage: python make_tiny_model.py OUTPUT.gguf   (needs `pip install gguf numpy`)
"""

import sys

import gguf
import numpy as np

EMBD, HEADS, LAYERS, FF, CTX = 64, 4, 2, 128, 1024

tokens = [b"<unk>", b"<s>", b"</s>", b"<|im_start|>", b"<|im_end|>"]
types = [2, 3, 3, 3, 3]
tokens += [f"<0x{b:02X}>".encode() for b in range(256)]
types += [6] * 256
tokens += ["▁".encode()] + [bytes([c]) for c in range(33, 127)]
types += [1] * 95
VOCAB = len(tokens)

w = gguf.GGUFWriter(sys.argv[1], "llama")
w.add_name("tiny")
w.add_context_length(CTX)
w.add_embedding_length(EMBD)
w.add_block_count(LAYERS)
w.add_feed_forward_length(FF)
w.add_head_count(HEADS)
w.add_head_count_kv(HEADS)
w.add_layer_norm_rms_eps(1e-5)
w.add_rope_dimension_count(EMBD // HEADS)
w.add_vocab_size(VOCAB)
w.add_file_type(gguf.LlamaFileType.ALL_F32)
w.add_tokenizer_model("llama")
w.add_token_list(tokens)
w.add_token_scores([0.0] * VOCAB)
w.add_token_types(types)
w.add_bos_token_id(1)
w.add_eos_token_id(4)
w.add_add_space_prefix(False)
w.add_chat_template(
    "{% for m in messages %}<|im_start|>{{ m.role }}\n{{ m.content }}<|im_end|>\n{% endfor %}"
    "{% if add_generation_prompt %}<|im_start|>assistant\n{% endif %}"
)

rng = np.random.default_rng(7)


def tensor(name, *shape):
    w.add_tensor(name, rng.normal(0, 0.1, shape).astype(np.float32))


tensor("token_embd.weight", VOCAB, EMBD)
tensor("output.weight", VOCAB, EMBD)
w.add_tensor("output_norm.weight", np.ones(EMBD, np.float32))
for i in range(LAYERS):
    w.add_tensor(f"blk.{i}.attn_norm.weight", np.ones(EMBD, np.float32))
    w.add_tensor(f"blk.{i}.ffn_norm.weight", np.ones(EMBD, np.float32))
    for part in ("attn_q", "attn_k", "attn_v", "attn_output"):
        tensor(f"blk.{i}.{part}.weight", EMBD, EMBD)
    tensor(f"blk.{i}.ffn_gate.weight", FF, EMBD)
    tensor(f"blk.{i}.ffn_up.weight", FF, EMBD)
    tensor(f"blk.{i}.ffn_down.weight", EMBD, FF)

w.write_header_to_file()
w.write_kv_data_to_file()
w.write_tensors_to_file()
w.close()
