#ifndef CAUDIORT_H
#define CAUDIORT_H

// 实时线程上跑的那一小段：两个单生产者单消费者的环形缓冲，加上 Core Audio 的两个回调。
//
// 为什么用 C 写：设备回调跑在实时线程上，不许分配内存、不许拿锁、不许做任何可能阻塞的事。
// Swift 在这里没有保证（SDK 里新的实时安全接口直接对 Swift 标了不可用），所以回调里只做三件事：
// 拷贝采样、更新原子计数、叫醒工作线程。其余所有逻辑都在工作线程上的 Swift 里。
//
//   麦克风回调 ──写──▶ mic 环 ──读──▶ 工作线程（切帧、上送）
//   工作线程（播放队列）──写──▶ speaker 环 ──读──▶ 扬声器回调
//
// 文件设备的时钟线程也调用同样的 ar_io_push_input / ar_io_pull_output，所以测试走的是同一条路。

#include <stdbool.h>
#include <stdint.h>
#include <AudioToolbox/AudioToolbox.h>

#ifdef __cplusplus
extern "C" {
#endif

#pragma clang assume_nonnull begin

// ── 环形缓冲 ──

typedef struct ar_ring ar_ring;

/// 容量向上取到 2 的幂。失败返回 NULL。
ar_ring *_Nullable ar_ring_create(uint32_t min_capacity);
void ar_ring_destroy(ar_ring *_Nullable ring);
uint32_t ar_ring_capacity(const ar_ring *ring);
/// 生产者调用。返回实际写进去的个数（空间不够时少于 count）。
uint32_t ar_ring_write(ar_ring *ring, const float *src, uint32_t count);
/// 消费者调用。返回实际读到的个数。
uint32_t ar_ring_read(ar_ring *ring, float *dst, uint32_t count);
uint32_t ar_ring_readable(const ar_ring *ring);
uint32_t ar_ring_writable(const ar_ring *ring);
/// 从创建（或上次 reset）起一共写了、读了多少个。
uint64_t ar_ring_total_written(const ar_ring *ring);
uint64_t ar_ring_total_read(const ar_ring *ring);
/// 只能在两端都没有人在用的时候调用（设备停着）。
void ar_ring_reset(ar_ring *ring);

// ── 设备和工作线程之间的共享状态 ──

typedef struct ar_io ar_io;

/// max_callback_frames：输入回调里预先分配的缓冲有多大；一次回调超过它就丢掉那一段并记数。
ar_io *_Nullable ar_io_create(uint32_t mic_capacity, uint32_t speaker_capacity, uint32_t max_callback_frames);
void ar_io_destroy(ar_io *_Nullable io);
ar_ring *ar_io_mic(ar_io *io);
ar_ring *ar_io_speaker(ar_io *io);

/// 设备停着时调用：清空两个环和计数（叫醒用的信号量不动）。
void ar_io_reset(ar_io *io);

/// 输入回调里要对哪个音频单元调用 AudioUnitRender（语音处理单元，或者只负责输入的 HAL 单元）。
void ar_io_set_input_unit(ar_io *io, AudioUnit _Nullable unit);

/// 设备一侧：送进一段麦克风采样 / 取走一段要播放的采样（不够时补零并记欠载）。都会叫醒工作线程。
void ar_io_push_input(ar_io *io, const float *samples, uint32_t count);
void ar_io_pull_output(ar_io *io, float *out, uint32_t count);

/// 工作线程一侧：等设备回调或命令叫醒。返回 true 表示被叫醒，false 表示超时。
bool ar_io_wait(ar_io *io, uint64_t timeout_ns);
/// 叫醒工作线程（命令到达时也用它）。
void ar_io_signal(ar_io *io);
/// 把积攒的叫醒次数清掉，避免醒来之后连续空转。
void ar_io_drain_signals(ar_io *io);

/// 工作线程 → 文件设备（只在尽快跑的模式下用）：每处理完一轮发一次。
void ar_io_set_kick_enabled(ar_io *io, bool enabled);
void ar_io_kick(ar_io *io);
bool ar_io_wait_kick(ar_io *io, uint64_t timeout_ns);
/// 播放队列此刻有没有能放出来的声音（尽快跑的文件设备据此决定时钟要不要往前走）。
void ar_io_set_output_active(ar_io *io, bool active);
bool ar_io_output_active(const ar_io *io);

// ── 计数（诊断、看门狗、测试用） ──

uint64_t ar_io_input_callbacks(const ar_io *io);
uint64_t ar_io_output_callbacks(const ar_io *io);
uint64_t ar_io_input_frames(const ar_io *io);
uint64_t ar_io_underrun_frames(const ar_io *io);
uint64_t ar_io_overflow_frames(const ar_io *io);
uint32_t ar_io_max_output_callback_frames(const ar_io *io);
/// 输入回调里 AudioUnitRender 最近一次失败的错误码，0 表示没有失败过。
int32_t ar_io_last_render_error(const ar_io *io);

// ── Core Audio 回调（AURenderCallback 形态，refCon 是 ar_io*） ──

/// 输入回调：对 ar_io_set_input_unit 设的单元调用 AudioUnitRender，把单声道浮点采样写进 mic 环。
OSStatus ar_input_proc(void *_Nonnull ref_con, AudioUnitRenderActionFlags *_Nonnull flags, const AudioTimeStamp *_Nonnull timestamp,
                       UInt32 bus, UInt32 frames, AudioBufferList *_Nullable data);
/// 播放回调：从 speaker 环取单声道浮点采样填进 data（多个缓冲时每个都填同样的内容）。
OSStatus ar_render_proc(void *_Nonnull ref_con, AudioUnitRenderActionFlags *_Nonnull flags, const AudioTimeStamp *_Nonnull timestamp,
                        UInt32 bus, UInt32 frames, AudioBufferList *_Nullable data);

#pragma clang assume_nonnull end

#ifdef __cplusplus
}
#endif

#endif
