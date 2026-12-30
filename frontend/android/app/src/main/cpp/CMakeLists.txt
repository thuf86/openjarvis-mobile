cmake_minimum_required(VERSION 3.22.1)
project(openjarvis_llm LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# llama.cpp is fetched at a pinned commit; point LLAMA_CPP_DIR at a local
# checkout to build offline.
set(LLAMA_CPP_DIR "" CACHE PATH "Local llama.cpp checkout")
set(LLAMA_CPP_COMMIT 2bbde6cd123cb9e344cb7fe4f58746c7f28a204d) # b13810

set(BUILD_SHARED_LIBS ON CACHE BOOL "" FORCE)
set(LLAMA_BUILD_COMMON ON CACHE BOOL "" FORCE)
foreach(part TESTS TOOLS EXAMPLES SERVER APP UI HTML)
    set(LLAMA_BUILD_${part} OFF CACHE BOOL "" FORCE)
endforeach()
set(LLAMA_OPENSSL OFF CACHE BOOL "" FORCE)
set(GGML_LLAMAFILE OFF CACHE BOOL "" FORCE)

if(ANDROID)
    # One library per CPU generation, chosen when the app starts.
    set(GGML_NATIVE OFF CACHE BOOL "" FORCE)
    set(GGML_BACKEND_DL ON CACHE BOOL "" FORCE)
    set(GGML_CPU_ALL_VARIANTS ON CACHE BOOL "" FORCE)
    set(GGML_OPENMP OFF CACHE BOOL "" FORCE)
    # Android 15+ devices may use 16 KB memory pages.
    add_link_options("-Wl,-z,max-page-size=16384")
    if(ANDROID_ABI STREQUAL "arm64-v8a")
        set(GGML_SYSTEM_ARCH "ARM")
    elseif(ANDROID_ABI STREQUAL "x86_64")
        set(GGML_SYSTEM_ARCH "x86")
    endif()
endif()

if(LLAMA_CPP_DIR)
    set(llama_src "${LLAMA_CPP_DIR}")
    add_subdirectory("${llama_src}" llama.cpp EXCLUDE_FROM_ALL)
else()
    include(FetchContent)
    FetchContent_Declare(llama_cpp
        URL https://github.com/ggml-org/llama.cpp/archive/${LLAMA_CPP_COMMIT}.tar.gz)
    FetchContent_MakeAvailable(llama_cpp)
    set(llama_src "${llama_cpp_SOURCE_DIR}")
endif()

add_library(openjarvis_llm SHARED engine.cpp jni.cpp)
target_include_directories(openjarvis_llm PRIVATE "${llama_src}/common" "${llama_src}/include" "${llama_src}/ggml/include")
target_link_libraries(openjarvis_llm PRIVATE llama-common llama ggml)
if(ANDROID)
    target_link_libraries(openjarvis_llm PRIVATE log)
else()
    find_package(JNI REQUIRED)
    target_include_directories(openjarvis_llm PRIVATE ${JNI_INCLUDE_DIRS})
endif()
