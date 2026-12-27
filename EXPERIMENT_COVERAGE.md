# JavaLab 实验覆盖与核验依据

本表由 `node scripts/verify-lessons.mjs --write` 根据课件、[录制清单](recordings/index.json) 和 [官方来源核验凭据](scripts/verify-lessons/references.json) 生成。统计的是专题和教学材料，不能用来推断 Java 或 TypeScript 的分支覆盖率。

## 本轮结果

- 62 个专题均有 Java 源码、步骤、结论、问答和误区讲解。59 个专题有子 JVM 录制数据，占 95.2%。其余 3 个专题只作教学模拟，分别是标记清除、复制算法、标记整理。
- 在 JDK `21.0.13.1+2-LTS` 上编译 91 份示例，包含 62 份默认源码、5 套线程池参数和 12 个集合实验各两组边界参数。检查使用 JavaCompiler、`--release 21` 和 `-proc:none`，仅编译界面示例，不加载或运行生成的类。
- Codex Cloud · Linux · 21.0.13.1+2-LTS 于 `2026-12-27T01:57:33.142Z` 开始录制。已校验 63 份文件的 SHA-256、环境信息和 757 个事件。其中 740 个事件定位到带讲解的代码行，17 个编译、反汇编、索引或 JFR 事件属于整个程序，行号为 0。
- 模拟共 602 步，均有代码行定位。线程池计入 5 套预设，AQS 计入独占和共享两条演示路径。交互中由用户额外创建的路径不计入固定步骤数。
- 44 个 Java 源码引用同时匹配了 JDK 的 `lib/src.zip`。6 个 HotSpot C++ 锚点和 12 个官方规范锚点按已核验的来源记录检查。源码位置固定使用 OpenJDK `jdk-21+35`，补丁版可能移动同一声明，表中另列本次编译环境对应行。

## 阅读方法

每行的录制数是文件份数，事件数包含完整的采样与工具事件。模拟列与录制列独立计数。讲解列统计默认示例里有注释的非空代码行，忽略仅有括号、逗号或分号的行。问答和误区按条计数。

字节码、栈帧、局部变量、操作数栈、方法调用与返回这五项使用真实编译和反汇编，指令单步是有限的教学推演。AQS 节点图是对同步器观测的教学表达。GC Roots 图由示例埋点构建。线程饥饿及重排序使用有界实验，不保证观测到任何特定调度结果。

## 线程池（1）

| 专题 | 观测方式 | 录制 | 事件 | 模拟 | 讲解 | 问答 / 误区 | JDK 21 依据 | 运行时行 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| ThreadPoolExecutor 线程池 `pool` | 执行器事件 | [5](recordings/index.json) | 242 | 240 | 24 | 5 / 4 | [ThreadPoolExecutor.java L1339](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/ThreadPoolExecutor.java#L1339) | 1339 |

## AQS 专项（1）

| 专题 | 观测方式 | 录制 | 事件 | 模拟 | 讲解 | 问答 / 误区 | JDK 21 依据 | 运行时行 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| AQS 同步队列 `aqs` | AQS 子类观测 | [1](recordings/aqs.json) | 18 | 25 | 58 | 4 / 3 | [AbstractQueuedSynchronizer.java L670](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/locks/AbstractQueuedSynchronizer.java#L670) | 704 |

## 并发（23）

| 专题 | 观测方式 | 录制 | 事件 | 模拟 | 讲解 | 问答 / 误区 | JDK 21 依据 | 运行时行 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| 线程创建与生命周期 `thread-create` | 子 JVM 观测 | [1](recordings/thread-create.json) | 6 | 5 | 13 | 3 / 2 | [Thread.java L1521](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/lang/Thread.java#L1521) | 1521 |
| 线程状态转换 `thread-state` | 子 JVM 观测 | [1](recordings/thread-state.json) | 6 | 6 | 25 | 3 / 2 | [Thread.java L2664](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/lang/Thread.java#L2664) | 2665 |
| synchronized 监视器 `synchronized` | 子 JVM 观测 | [1](recordings/synchronized.json) | 5 | 5 | 15 | 2 / 2 | [JLS §17.1](https://docs.oracle.com/javase/specs/jls/se21/html/jls-17.html#jls-17.1) | — |
| ReentrantLock 可重入锁 `reentrant-lock` | 子 JVM 观测 | [1](recordings/reentrant-lock.json) | 7 | 7 | 22 | 2 / 2 | [ReentrantLock.java L172](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/locks/ReentrantLock.java#L172) | 172 |
| 公平锁与非公平锁 `fair-lock` | 子 JVM 观测 | [1](recordings/fair-lock.json) | 11 | 7 | 20 | 2 / 2 | [ReentrantLock.java L253](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/locks/ReentrantLock.java#L253) | 253 |
| CAS 比较与交换 `cas` | 子 JVM 观测 | [1](recordings/cas.json) | 8 | 7 | 25 | 3 / 2 | [AtomicInteger.java L135](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/atomic/AtomicInteger.java#L135) | 135 |
| ABA 问题与版本戳 `aba` | 子 JVM 观测 | [1](recordings/aba.json) | 5 | 5 | 16 | 3 / 2 | [AtomicStampedReference.java L146](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/atomic/AtomicStampedReference.java#L146) | 146 |
| AtomicInteger 原子自增 `atomic-integer` | 子 JVM 观测 | [1](recordings/atomic-integer.json) | 6 | 6 | 15 | 2 / 2 | [AtomicInteger.java L217](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/atomic/AtomicInteger.java#L217) | 217 |
| volatile 可见性 `volatile` | 子 JVM 观测 | [1](recordings/volatile.json) | 4 | 6 | 14 | 3 / 2 | [JLS §17.4.5](https://docs.oracle.com/javase/specs/jls/se21/html/jls-17.html#jls-17.4.5) | — |
| happens-before 先行发生 `happens-before` | 子 JVM 观测 | [1](recordings/happens-before.json) | 3 | 5 | 11 | 2 / 2 | [JLS §17.4.5](https://docs.oracle.com/javase/specs/jls/se21/html/jls-17.html#jls-17.4.5) | — |
| 指令重排序与内存模型 `reordering` | 有界采样 | [1](recordings/reordering.json) | 16 | 6 | 28 | 3 / 2 | [JLS §17.4](https://docs.oracle.com/javase/specs/jls/se21/html/jls-17.html#jls-17.4) | — |
| Condition 等待与通知 `condition` | 子 JVM 观测 | [1](recordings/condition.json) | 5 | 5 | 20 | 3 / 2 | [AbstractQueuedSynchronizer.java L1689](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/locks/AbstractQueuedSynchronizer.java#L1689) | 1728 |
| LockSupport 停泊与许可 `lock-support` | 子 JVM 观测 | [1](recordings/lock-support.json) | 5 | 6 | 19 | 2 / 2 | [LockSupport.java L176](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/locks/LockSupport.java#L176) | 176 |
| CountDownLatch 倒计时闸门 `count-down-latch` | 子 JVM 观测 | [1](recordings/count-down-latch.json) | 5 | 5 | 15 | 2 / 2 | [CountDownLatch.java L289](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/CountDownLatch.java#L289) | 289 |
| CyclicBarrier 循环屏障 `cyclic-barrier` | 子 JVM 观测 | [1](recordings/cyclic-barrier.json) | 12 | 7 | 14 | 2 / 2 | [CyclicBarrier.java L201](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/CyclicBarrier.java#L201) | 201 |
| Semaphore 并发许可 `semaphore` | 子 JVM 观测 | [1](recordings/semaphore.json) | 6 | 6 | 20 | 2 / 2 | [Semaphore.java L317](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/Semaphore.java#L317) | 317 |
| ThreadLocal 与线程复用 `thread-local` | 子 JVM 观测 | [1](recordings/thread-local.json) | 6 | 6 | 16 | 3 / 2 | [ThreadLocal.java L282](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/lang/ThreadLocal.java#L282) | 282 |
| CompletableFuture 异步编排 `completable-future` | 子 JVM 观测 | [1](recordings/completable-future.json) | 7 | 7 | 13 | 3 / 2 | [CompletableFuture.java L2239](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/CompletableFuture.java#L2239) | 2239 |
| 死锁检测与恢复 `deadlock` | 子 JVM 观测 | [1](recordings/deadlock.json) | 7 | 8 | 20 | 3 / 2 | [ThreadMXBean.java L668](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.management/share/classes/java/lang/management/ThreadMXBean.java#L668) | 668 |
| 活锁与对称退让 `livelock` | 子 JVM 观测 | [1](recordings/livelock.json) | 8 | 8 | 16 | 2 / 2 | [CyclicBarrier.java L201](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/CyclicBarrier.java#L201) | 201 |
| 线程饥饿与资源独占 `starvation` | 限时观察 | [1](recordings/starvation.json) | 9 | 8 | 20 | 2 / 2 | [ReentrantLock.java L477](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/locks/ReentrantLock.java#L477) | 477 |
| 生产者与消费者 `producer-consumer` | 子 JVM 观测 | [1](recordings/producer-consumer.json) | 9 | 7 | 19 | 3 / 2 | [ArrayBlockingQueue.java L364](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/ArrayBlockingQueue.java#L364) | 364 |
| 虚拟线程 `virtual-thread` | 子 JVM 观测 | [1](recordings/virtual-thread.json) | 11 | 5 | 16 | 3 / 2 | [VirtualThread.java L581](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/lang/VirtualThread.java#L581) | 585 |

## JVM（25）

| 专题 | 观测方式 | 录制 | 事件 | 模拟 | 讲解 | 问答 / 误区 | JDK 21 依据 | 运行时行 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| Java 编译与运行 `java-run` | 子 JVM 观测 | [1](recordings/java-run.json) | 5 | 5 | 4 | 2 / 2 | [JavaCompiler.java L909](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/jdk.compiler/share/classes/com/sun/tools/javac/main/JavaCompiler.java#L909) | 909 |
| 字节码执行 `bytecode` | 编译＋推演 | [1](recordings/bytecode.json) | 19 | 7 | 10 | 3 / 2 | [JVMS §4.7.3](https://docs.oracle.com/javase/specs/jvms/se21/html/jvms-4.html#jvms-4.7.3) | — |
| 类加载与初始化 `class-loading` | 子 JVM 观测 | [1](recordings/class-loading.json) | 5 | 5 | 10 | 2 / 2 | [JVMS §5.5](https://docs.oracle.com/javase/specs/jvms/se21/html/jvms-5.html#jvms-5.5) | — |
| 双亲委派 `delegation` | 子 JVM 观测 | [1](recordings/delegation.json) | 5 | 5 | 19 | 2 / 2 | [ClassLoader.java L570](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/lang/ClassLoader.java#L570) | 570 |
| 运行时数据区 `runtime-areas` | 子 JVM 观测 | [1](recordings/runtime-areas.json) | 6 | 5 | 10 | 2 / 2 | [JVMS §2.5](https://docs.oracle.com/javase/specs/jvms/se21/html/jvms-2.html#jvms-2.5) | — |
| 虚拟机栈 `jvm-stack` | StackWalker | [1](recordings/jvm-stack.json) | 13 | 8 | 7 | 3 / 2 | [StackWalker.java L577](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/lang/StackWalker.java#L577) | 577 |
| 栈帧 `stack-frame` | 编译＋推演 | [1](recordings/stack-frame.json) | 16 | 5 | 7 | 2 / 2 | [JVMS §2.6](https://docs.oracle.com/javase/specs/jvms/se21/html/jvms-2.html#jvms-2.6) | — |
| 局部变量表 `locals` | 编译＋推演 | [1](recordings/locals.json) | 20 | 5 | 8 | 2 / 2 | [JVMS §2.6.1](https://docs.oracle.com/javase/specs/jvms/se21/html/jvms-2.html#jvms-2.6.1) | — |
| 操作数栈 `operand-stack` | 编译＋推演 | [1](recordings/operand-stack.json) | 16 | 5 | 5 | 2 / 2 | [JVMS §2.6.2](https://docs.oracle.com/javase/specs/jvms/se21/html/jvms-2.html#jvms-2.6.2) | — |
| 方法调用与返回 `method-call` | 编译＋推演 | [1](recordings/method-call.json) | 22 | 6 | 7 | 2 / 2 | [JVMS §2.6.4](https://docs.oracle.com/javase/specs/jvms/se21/html/jvms-2.html#jvms-2.6.4) | — |
| 对象创建 `object-create` | 子 JVM 观测 | [1](recordings/object-create.json) | 4 | 4 | 10 | 2 / 2 | [JVMS §6.5.new](https://docs.oracle.com/javase/specs/jvms/se21/html/jvms-6.html#jvms-6.5.new) | — |
| 对象内存布局 `object-layout` | JOL 测量与估算 | [1](recordings/object-layout.json) | 6 | 6 | 10 | 2 / 2 | [oop.hpp L52](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/hotspot/share/oops/oop.hpp#L52) | — |
| 对象引用与别名 `references` | 子 JVM 观测 | [1](recordings/references.json) | 4 | 4 | 9 | 2 / 2 | [System.java L684](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/lang/System.java#L684) | 686 |
| 可达性分析 `reachability` | 子 JVM 观测 | [1](recordings/reachability.json) | 4 | 4 | 11 | 2 / 2 | [WeakReference.java L69](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/lang/ref/WeakReference.java#L69) | 69 |
| GC Roots `gc-roots` | 埋点＋引用通知 | [1](recordings/gc-roots.json) | 5 | 6 | 14 | 3 / 2 | [Reference.java L622](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/lang/ref/Reference.java#L622) | 629 |
| 强、软、弱、虚引用 `reference-types` | 子 JVM 观测 | [1](recordings/reference-types.json) | 5 | 4 | 12 | 2 / 2 | [Reference.java L374](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/lang/ref/Reference.java#L374) | 381 |
| 标记清除 `mark-sweep` | 仅教学模拟 | — | — | 8 | 10 | 2 / 2 | [markSweep.cpp L187](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/hotspot/share/gc/serial/markSweep.cpp#L187) | — |
| 复制算法 `copying` | 仅教学模拟 | — | — | 5 | 11 | 2 / 2 | [defNewGeneration.cpp L921](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/hotspot/share/gc/serial/defNewGeneration.cpp#L921) | — |
| 标记整理 `mark-compact` | 仅教学模拟 | — | — | 8 | 14 | 2 / 2 | [g1FullCollector.cpp L204](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/hotspot/share/gc/g1/g1FullCollector.cpp#L204) | — |
| 分代垃圾回收 `generational` | 子 JVM 观测 | [1](recordings/generational.json) | 12 | 4 | 10 | 2 / 2 | [defNewGeneration.cpp L727](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/hotspot/share/gc/serial/defNewGeneration.cpp#L727) | — |
| G1 与 JFR 事件 `g1` | G1 与 JFR | [1](recordings/g1.json) | 13 | 5 | 10 | 3 / 2 | [g1CollectedHeap.cpp L1731](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/hotspot/share/gc/g1/g1CollectedHeap.cpp#L1731) | — |
| 内存泄漏与缓存保留 `memory-leak` | 子 JVM 观测 | [1](recordings/memory-leak.json) | 11 | 4 | 9 | 2 / 2 | [ArrayList.java L731](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/ArrayList.java#L731) | 731 |
| OutOfMemoryError `oom` | 子 JVM 观测 | [1](recordings/oom.json) | 5 | 4 | 10 | 2 / 2 | [OutOfMemoryError.java L40](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/lang/OutOfMemoryError.java#L40) | 40 |
| StackOverflowError `stack-overflow` | 子 JVM 观测 | [1](recordings/stack-overflow.json) | 3 | 4 | 8 | 2 / 2 | [StackOverflowError.java L34](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/lang/StackOverflowError.java#L34) | 34 |
| JIT 即时编译 `jit` | 编译监控与 JFR | [1](recordings/jit.json) | 10 | 4 | 10 | 3 / 2 | [CompilationMXBean.java L100](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.management/share/classes/java/lang/management/CompilationMXBean.java#L100) | 100 |

## 集合（12）

| 专题 | 观测方式 | 录制 | 事件 | 模拟 | 讲解 | 问答 / 误区 | JDK 21 依据 | 运行时行 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| ArrayList 扩容 `arraylist` | 集合快照 | [1](recordings/arraylist.json) | 19 | 7 | 10 | 3 / 2 | [ArrayList.java L231](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/ArrayList.java#L231) | 231 |
| LinkedList 节点操作 `linkedlist` | 集合快照 | [1](recordings/linkedlist.json) | 5 | 5 | 10 | 3 / 2 | [LinkedList.java L166](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/LinkedList.java#L166) | 166 |
| HashMap 哈希定位 `hashmap` | 集合快照 | [1](recordings/hashmap.json) | 5 | 5 | 13 | 3 / 2 | [HashMap.java L336](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/HashMap.java#L336) | 336 |
| HashMap 冲突与查找 `hashmap-collision` | 集合快照 | [1](recordings/hashmap-collision.json) | 8 | 6 | 23 | 3 / 2 | [HashMap.java L631](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/HashMap.java#L631) | 631 |
| HashMap 扩容与分桶 `hashmap-resize` | 集合快照 | [1](recordings/hashmap-resize.json) | 7 | 5 | 12 | 3 / 2 | [HashMap.java L683](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/HashMap.java#L683) | 683 |
| HashMap 树化与退化 `hashmap-tree` | 集合快照 | [1](recordings/hashmap-tree.json) | 23 | 5 | 14 | 3 / 2 | [HashMap.java L761](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/HashMap.java#L761) | 761 |
| LinkedHashMap 访问顺序 `linkedhashmap` | 集合快照 | [1](recordings/linkedhashmap.json) | 8 | 5 | 13 | 3 / 2 | [LinkedHashMap.java L336](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/LinkedHashMap.java#L336) | 336 |
| LRU 缓存淘汰 `lru` | 集合快照 | [1](recordings/lru.json) | 7 | 5 | 14 | 3 / 2 | [LinkedHashMap.java L322](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/LinkedHashMap.java#L322) | 322 |
| ConcurrentHashMap 原子更新 `concurrenthashmap` | 集合快照 | [1](recordings/concurrenthashmap.json) | 6 | 4 | 25 | 3 / 2 | [ConcurrentHashMap.java L2026](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/ConcurrentHashMap.java#L2026) | 2026 |
| PriorityQueue 堆操作 `priorityqueue` | 集合快照 | [1](recordings/priorityqueue.json) | 9 | 6 | 12 | 3 / 2 | [PriorityQueue.java L655](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/PriorityQueue.java#L655) | 655 |
| TreeMap 红黑树 `treemap` | 集合快照 | [1](recordings/treemap.json) | 10 | 5 | 11 | 3 / 2 | [TreeMap.java L2611](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/TreeMap.java#L2611) | 2611 |
| ArrayDeque 环形数组 `arraydeque` | 集合快照 | [1](recordings/arraydeque.json) | 14 | 6 | 14 | 3 / 2 | [ArrayDeque.java L139](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/ArrayDeque.java#L139) | 139 |

## 复核

在云端检出同一提交后使用 Node.js 24 和带源码的 JDK 21。先执行 `npm ci` 与 `./gradlew :worker:installDist`。Windows 使用 `gradlew.bat`。

- `node scripts/verify-lessons.mjs` 默认离线核验。它也会核对每个目录 ID 与实际课件、模拟模式和录制清单的对应关系。
- `node scripts/verify-lessons.mjs --group collections` 或 `node scripts/verify-lessons.mjs --id hashmap-tree` 可以只检查一部分。
- `node scripts/verify-lessons.mjs --online` 访问固定的 OpenJDK 21 GA 原文件及 Oracle Java SE 21 规范，核对原文摘要、源码行和章节锚点。CI 无需联网执行这一步。
- `node scripts/verify-lessons.mjs --check` 逐字比对本表，适用于相同 JDK 补丁版本和同一批录制文件。更换录制批次后使用 `--write` 更新本表。核验不会替代对教学结论和跨平台行为的人工审阅。
