#include "CAudioRT.h"

#include <dispatch/dispatch.h>
#include <stdatomic.h>
#include <stdlib.h>
#include <string.h>

// ── 环形缓冲 ──
// 读写位置是一直递增的 64 位计数，取模靠掩码；生产者只改 written，消费者只改 read。

struct ar_ring {
    float *buffer;
    uint32_t capacity;
    uint32_t mask;
    _Atomic uint64_t written;
    _Atomic uint64_t read;
};

static uint32_t next_power_of_two(uint32_t value) {
    uint32_t v = value < 2 ? 2 : value;
    v--;
    v |= v >> 1; v |= v >> 2; v |= v >> 4; v |= v >> 8; v |= v >> 16;
    return v + 1;
}

ar_ring *ar_ring_create(uint32_t min_capacity) {
    if (min_capacity == 0 || min_capacity > (1u << 30)) return NULL;
    ar_ring *ring = calloc(1, sizeof(ar_ring));
    if (!ring) return NULL;
    ring->capacity = next_power_of_two(min_capacity);
    ring->mask = ring->capacity - 1;
    ring->buffer = calloc(ring->capacity, sizeof(float));
    if (!ring->buffer) { free(ring); return NULL; }
    atomic_init(&ring->written, 0);
    atomic_init(&ring->read, 0);
    return ring;
}

void ar_ring_destroy(ar_ring *ring) {
    if (!ring) return;
    free(ring->buffer);
    free(ring);
}

uint32_t ar_ring_capacity(const ar_ring *ring) { return ring->capacity; }

uint32_t ar_ring_write(ar_ring *ring, const float *src, uint32_t count) {
    uint64_t w = atomic_load_explicit(&ring->written, memory_order_relaxed);
    uint64_t r = atomic_load_explicit(&ring->read, memory_order_acquire);
    uint64_t space = ring->capacity - (w - r);
    uint32_t n = count < space ? count : (uint32_t)space;
    if (n == 0) return 0;
    uint32_t start = (uint32_t)(w & ring->mask);
    uint32_t first = ring->capacity - start;
    if (first > n) first = n;
    memcpy(ring->buffer + start, src, first * sizeof(float));
    if (n > first) memcpy(ring->buffer, src + first, (n - first) * sizeof(float));
    atomic_store_explicit(&ring->written, w + n, memory_order_release);
    return n;
}

uint32_t ar_ring_read(ar_ring *ring, float *dst, uint32_t count) {
    uint64_t r = atomic_load_explicit(&ring->read, memory_order_relaxed);
    uint64_t w = atomic_load_explicit(&ring->written, memory_order_acquire);
    uint64_t available = w - r;
    uint32_t n = count < available ? count : (uint32_t)available;
    if (n == 0) return 0;
    uint32_t start = (uint32_t)(r & ring->mask);
    uint32_t first = ring->capacity - start;
    if (first > n) first = n;
    memcpy(dst, ring->buffer + start, first * sizeof(float));
    if (n > first) memcpy(dst + first, ring->buffer, (n - first) * sizeof(float));
    atomic_store_explicit(&ring->read, r + n, memory_order_release);
    return n;
}

uint32_t ar_ring_readable(const ar_ring *ring) {
    uint64_t w = atomic_load_explicit(&((ar_ring *)ring)->written, memory_order_acquire);
    uint64_t r = atomic_load_explicit(&((ar_ring *)ring)->read, memory_order_acquire);
    return (uint32_t)(w - r);
}

uint32_t ar_ring_writable(const ar_ring *ring) {
    return ring->capacity - ar_ring_readable(ring);
}

uint64_t ar_ring_total_written(const ar_ring *ring) {
    return atomic_load_explicit(&((ar_ring *)ring)->written, memory_order_acquire);
}

uint64_t ar_ring_total_read(const ar_ring *ring) {
    return atomic_load_explicit(&((ar_ring *)ring)->read, memory_order_acquire);
}

void ar_ring_reset(ar_ring *ring) {
    atomic_store_explicit(&ring->written, 0, memory_order_relaxed);
    atomic_store_explicit(&ring->read, 0, memory_order_relaxed);
    atomic_thread_fence(memory_order_seq_cst);
}

// ── 共享状态 ──

struct ar_io {
    ar_ring *mic;
    ar_ring *speaker;
    dispatch_semaphore_t wake;
    dispatch_semaphore_t kick;
    _Atomic bool kick_enabled;
    _Atomic bool output_active;

    _Atomic(AudioUnit) input_unit;
    float *scratch;
    uint32_t scratch_frames;
    AudioBufferList scratch_list;   // 一个缓冲（单声道），mData 指向 scratch

    _Atomic uint64_t input_callbacks;
    _Atomic uint64_t output_callbacks;
    _Atomic uint64_t input_frames;
    _Atomic uint64_t underrun_frames;
    _Atomic uint64_t overflow_frames;
    _Atomic uint32_t max_output_frames;
    _Atomic int32_t last_render_error;
};

ar_io *ar_io_create(uint32_t mic_capacity, uint32_t speaker_capacity, uint32_t max_callback_frames) {
    ar_io *io = calloc(1, sizeof(ar_io));
    if (!io) return NULL;
    io->mic = ar_ring_create(mic_capacity);
    io->speaker = ar_ring_create(speaker_capacity);
    io->scratch_frames = max_callback_frames ? max_callback_frames : 8192;
    io->scratch = calloc(io->scratch_frames, sizeof(float));
    io->wake = dispatch_semaphore_create(0);
    io->kick = dispatch_semaphore_create(0);
    if (!io->mic || !io->speaker || !io->scratch || !io->wake || !io->kick) {
        ar_io_destroy(io);
        return NULL;
    }
    io->scratch_list.mNumberBuffers = 1;
    io->scratch_list.mBuffers[0].mNumberChannels = 1;
    io->scratch_list.mBuffers[0].mDataByteSize = io->scratch_frames * sizeof(float);
    io->scratch_list.mBuffers[0].mData = io->scratch;
    atomic_init(&io->input_unit, NULL);
    atomic_init(&io->kick_enabled, false);
    atomic_init(&io->output_active, false);
    ar_io_reset(io);
    return io;
}

void ar_io_destroy(ar_io *io) {
    if (!io) return;
    ar_ring_destroy(io->mic);
    ar_ring_destroy(io->speaker);
    free(io->scratch);
    // 信号量在 ARC 之外：用 dispatch_release 的等价物。C 文件不开 ARC，dispatch 对象按 OS_OBJECT 规则手动释放。
#if !OS_OBJECT_USE_OBJC
    if (io->wake) dispatch_release(io->wake);
    if (io->kick) dispatch_release(io->kick);
#endif
    free(io);
}

ar_ring *ar_io_mic(ar_io *io) { return io->mic; }
ar_ring *ar_io_speaker(ar_io *io) { return io->speaker; }

void ar_io_reset(ar_io *io) {
    ar_ring_reset(io->mic);
    ar_ring_reset(io->speaker);
    atomic_store(&io->input_callbacks, 0);
    atomic_store(&io->output_callbacks, 0);
    atomic_store(&io->input_frames, 0);
    atomic_store(&io->underrun_frames, 0);
    atomic_store(&io->overflow_frames, 0);
    atomic_store(&io->max_output_frames, 0);
    atomic_store(&io->last_render_error, 0);
}

void ar_io_set_input_unit(ar_io *io, AudioUnit unit) {
    atomic_store_explicit(&io->input_unit, unit, memory_order_release);
}

void ar_io_push_input(ar_io *io, const float *samples, uint32_t count) {
    atomic_fetch_add_explicit(&io->input_callbacks, 1, memory_order_relaxed);
    atomic_fetch_add_explicit(&io->input_frames, count, memory_order_relaxed);
    uint32_t written = ar_ring_write(io->mic, samples, count);
    if (written < count) atomic_fetch_add_explicit(&io->overflow_frames, count - written, memory_order_relaxed);
    dispatch_semaphore_signal(io->wake);
}

void ar_io_pull_output(ar_io *io, float *out, uint32_t count) {
    atomic_fetch_add_explicit(&io->output_callbacks, 1, memory_order_relaxed);
    uint32_t seen = atomic_load_explicit(&io->max_output_frames, memory_order_relaxed);
    if (count > seen) atomic_store_explicit(&io->max_output_frames, count, memory_order_relaxed);
    uint32_t got = ar_ring_read(io->speaker, out, count);
    if (got < count) {
        memset(out + got, 0, (count - got) * sizeof(float));
        atomic_fetch_add_explicit(&io->underrun_frames, count - got, memory_order_relaxed);
    }
    dispatch_semaphore_signal(io->wake);
}

bool ar_io_wait(ar_io *io, uint64_t timeout_ns) {
    return dispatch_semaphore_wait(io->wake, dispatch_time(DISPATCH_TIME_NOW, (int64_t)timeout_ns)) == 0;
}

void ar_io_signal(ar_io *io) { dispatch_semaphore_signal(io->wake); }

void ar_io_drain_signals(ar_io *io) {
    while (dispatch_semaphore_wait(io->wake, DISPATCH_TIME_NOW) == 0) {}
}

void ar_io_set_kick_enabled(ar_io *io, bool enabled) { atomic_store(&io->kick_enabled, enabled); }

void ar_io_kick(ar_io *io) {
    if (atomic_load_explicit(&io->kick_enabled, memory_order_relaxed)) dispatch_semaphore_signal(io->kick);
}

bool ar_io_wait_kick(ar_io *io, uint64_t timeout_ns) {
    return dispatch_semaphore_wait(io->kick, dispatch_time(DISPATCH_TIME_NOW, (int64_t)timeout_ns)) == 0;
}

void ar_io_set_output_active(ar_io *io, bool active) { atomic_store(&io->output_active, active); }
bool ar_io_output_active(const ar_io *io) { return atomic_load(&((ar_io *)io)->output_active); }

uint64_t ar_io_input_callbacks(const ar_io *io) { return atomic_load(&((ar_io *)io)->input_callbacks); }
uint64_t ar_io_output_callbacks(const ar_io *io) { return atomic_load(&((ar_io *)io)->output_callbacks); }
uint64_t ar_io_input_frames(const ar_io *io) { return atomic_load(&((ar_io *)io)->input_frames); }
uint64_t ar_io_underrun_frames(const ar_io *io) { return atomic_load(&((ar_io *)io)->underrun_frames); }
uint64_t ar_io_overflow_frames(const ar_io *io) { return atomic_load(&((ar_io *)io)->overflow_frames); }
uint32_t ar_io_max_output_callback_frames(const ar_io *io) { return atomic_load(&((ar_io *)io)->max_output_frames); }
int32_t ar_io_last_render_error(const ar_io *io) { return atomic_load(&((ar_io *)io)->last_render_error); }

// ── Core Audio 回调 ──

OSStatus ar_input_proc(void *_Nonnull ref_con, AudioUnitRenderActionFlags *_Nonnull flags, const AudioTimeStamp *_Nonnull timestamp,
                       UInt32 bus, UInt32 frames, AudioBufferList *_Nullable data) {
    (void)data;
    ar_io *io = (ar_io *)ref_con;
    AudioUnit unit = atomic_load_explicit(&io->input_unit, memory_order_acquire);
    if (!unit) return noErr;
    if (frames > io->scratch_frames) {
        // 一次给的比预先分配的还多：这一段丢掉，记数。不在实时线程上分配内存。
        atomic_fetch_add_explicit(&io->overflow_frames, frames, memory_order_relaxed);
        dispatch_semaphore_signal(io->wake);
        return noErr;
    }
    io->scratch_list.mNumberBuffers = 1;
    io->scratch_list.mBuffers[0].mNumberChannels = 1;
    io->scratch_list.mBuffers[0].mDataByteSize = frames * sizeof(float);
    io->scratch_list.mBuffers[0].mData = io->scratch;
    OSStatus status = AudioUnitRender(unit, flags, timestamp, bus, frames, &io->scratch_list);
    if (status != noErr) {
        atomic_store_explicit(&io->last_render_error, (int32_t)status, memory_order_relaxed);
        dispatch_semaphore_signal(io->wake);
        return noErr;
    }
    UInt32 got = io->scratch_list.mBuffers[0].mDataByteSize / sizeof(float);
    if (got > frames) got = frames;
    ar_io_push_input(io, io->scratch, got);
    return noErr;
}

OSStatus ar_render_proc(void *_Nonnull ref_con, AudioUnitRenderActionFlags *_Nonnull flags, const AudioTimeStamp *_Nonnull timestamp,
                        UInt32 bus, UInt32 frames, AudioBufferList *_Nullable data) {
    (void)flags; (void)timestamp; (void)bus;
    ar_io *io = (ar_io *)ref_con;
    if (!data || data->mNumberBuffers == 0) return noErr;
    float *first = (float *)data->mBuffers[0].mData;
    UInt32 capacity = data->mBuffers[0].mDataByteSize / sizeof(float);
    UInt32 n = frames < capacity ? frames : capacity;
    if (!first || n == 0) return noErr;
    ar_io_pull_output(io, first, n);
    for (UInt32 i = 1; i < data->mNumberBuffers; i++) {
        float *other = (float *)data->mBuffers[i].mData;
        UInt32 cap = data->mBuffers[i].mDataByteSize / sizeof(float);
        if (other) memcpy(other, first, (cap < n ? cap : n) * sizeof(float));
    }
    return noErr;
}
