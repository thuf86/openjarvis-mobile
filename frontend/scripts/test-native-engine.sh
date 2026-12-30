#!/usr/bin/env bash
# Build the on-device engine for this computer and drive it through JNI.
# Usage: LLAMA_CPP_DIR=/path/to/llama.cpp scripts/test-native-engine.sh
set -euo pipefail
app="$(cd "$(dirname "$0")/../android/app" && pwd)"
out="${BUILD_DIR:-$(mktemp -d)}"
cmake -S "$app/src/main/cpp" -B "$out" -G Ninja -DCMAKE_BUILD_TYPE=Release \
  -DLLAMA_CPP_DIR="${LLAMA_CPP_DIR:-}" > /dev/null
ninja -C "$out" openjarvis_llm
python3 "$app/src/test/native/make_tiny_model.py" "$out/tiny.gguf"
javac -d "$out/classes" "$app/src/main/java/ai/openjarvis/mobile/llm/LlamaNative.java" \
  "$app/src/test/native/ai/openjarvis/mobile/llm/EngineCheck.java"
java -cp "$out/classes" ai.openjarvis.mobile.llm.EngineCheck "$out/libopenjarvis_llm.so" "$out/tiny.gguf"
