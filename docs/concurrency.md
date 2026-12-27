# 并发与线程池实验指南

## 从三个问题开始

1. **为什么有两个线程各加一次，最后可能只得到 1？** 打开「AtomicInteger 原子自增」，先停在两次读取。两个线程保存了相同的旧值，普通写回会覆盖。换到「CAS 比较与交换」，观察 B 用旧快照提交失败、重新读取和更新成功的三个时刻。
2. **为什么有的等待显示 BLOCKED，有的显示 WAITING？** 单步播放「线程状态转换」，把监视器进入和闸门等待对起来。再看「ReentrantLock 可重入锁」，等待同步器通常会停泊。比较时要观察阻塞原因，也要观察 Java 的状态分类。
3. **为什么较晚提交的任务反而可能先完成？** 在线程池突发流量中寻找第一个超出核心线程数、直接获得新工作线程的任务。它会成为新线程的首个任务。队列里的旧任务需要等到有工作线程再次取任务。

实测模式按采样时间记录事件。教学模拟采用有意选择的操作顺序。单步前进、回退和暂停只移动显示位置，不能把真实线程的执行倒退，也不保证下一次实测的调度完全相同。

## 哪些内容来自实际运行

| 实验 | 实际采集 | 控制条件与边界 |
| --- | --- | --- |
| 线程创建与状态 | Thread.getState、isAlive、重启失败异常 | 用监视器和两个闸门延长观察窗口。六帧之间可能还有短暂的可运行状态 |
| synchronized、ReentrantLock、公平性 | holdsLock、getHoldCount、等待线程、实际获得锁的顺序 | 让 A 先排队、B 后排队。定时 tryLock(0, NANOSECONDS) 遵守公平策略，无参 tryLock 可以插队 |
| CAS、ABA、AtomicInteger | 真正的 CAS 返回值、引用身份、版本戳与计数结果 | 通过闸门或 join 固定部分交错顺序，实际比较由 JDK 执行 |
| volatile、happens-before | 普通字段发布、start 与正常终止后的读值 | 在读取标志和读取数据之间不插入采集。调度时间无法替代同步关系 |
| 指令重排序 | 普通字段和 volatile 字段各 3,072 轮，统计 00、01、10、11 | 每轮前后使用两方 Phaser 会合。00 在普通组可能一次也没有，实验无法定位机器指令或确定某次优化 |
| AQS、Condition、LockSupport | 自定义同步器的 state、所有者、等待线程、条件队列转移、停泊对象 | 不读取私有节点，不推测许可位。队列接口是瞬时观察，教学图使用抽象节点 |
| CountDownLatch、CyclicBarrier、Semaphore | 剩余计数、到达索引、屏障代数、可用许可 | 闸门控制部分执行顺序。参与者均为有界任务，可观察同步工具自身的真实状态 |
| ThreadLocal、CompletableFuture | 同一工作线程上的残留值、remove 后的默认值，异步结果与异常 | 单线程执行器展示复用，异步编排显式使用两线程执行器。残留示例不等于长期内存泄漏证明 |
| 死锁 | 两条相反等待边、两个平台线程的锁拥有者、恢复结果 | ThreadMXBean.findDeadlockedThreads 检测成功后中断 A 的可中断获取，finally 释放第一把锁 |
| 活锁、饥饿 | 两线程真实执行 6 轮有界让路协议，另一个场景记录 5 次实际限时获取失败 | 屏障和锁安排不利时序，演示对称退让与短时间内资源无法取得。不声称观测到永久饥饿 |
| 生产者与消费者、虚拟线程 | 容量为 2 的阻塞队列、最终接收列表，4 个虚拟线程的状态和身份 | 队列操作之后的日志顺序可能变化。虚拟线程用保留的 Thread 句柄采样，JDK 21 的 ThreadMXBean 仅监控平台线程 |

## 线程池的事件与指标

[PoolLab.java](../worker/src/main/java/lab/worker/PoolLab.java) 使用 ThreadPoolExecutor.execute。一个轻量包装器把队列操作交给真实的 ArrayBlockingQueue、指定容量的 LinkedBlockingQueue 或 SynchronousQueue。工作线程工厂记录创建与退出，任务包装器记录开始、复用、完成与异常。拒绝回调委托给所选的四种 JDK 内置策略。

| 指标 | 含义 |
| --- | --- |
| active | 正在执行实验任务的池内线程数，不包含代跑任务的提交者 |
| core、max | 配置的核心和最大工作线程数。核心线程没有固定身份 |
| poolSize | 已通过线程工厂创建、退出观察尚未完成的包装线程数。异常退出与替补创建可能短暂重叠 |
| queued | 当前实际队列快照长度。SynchronousQueue 不保存元素，长度始终为零 |
| submitted | 发起的任务编号数。队首丢弃策略对同一个编号的重试不重复计数 |
| rejected | 触发拒绝处理器的次数。被拒绝后仍可能由提交者执行或经重试入队 |
| completed、failed | 已结束的任务总数及其中的异常结束数。完成包含提交者代跑和抛出异常的任务 |
| dropped | 没有完成执行的丢弃任务数。丢弃队首时，被丢弃的编号通常不同于触发拒绝的编号 |
| avgWaitMs | 已启动任务从调用 execute 之前到进入任务的平均耗时，包含创建、排队、调度和部分采集开销 |
| throughput | 已结束任务数除以首个提交至当前事件的秒数，全部任务结算后固定在最后一次结算时刻 |

每个事件保留变量、任务编号、工作线程与队列快照。快照描述观测时刻，无法保证跨线程的所有字段都在同一个机器时钟周期读出。例如 offer 成功后，另一线程可能已经 take，此时队列能显示为空。真实调度、JIT 和事件采集都会影响时间，实验结果不宜作为微基准。

### 建议的五次对照

- **突发流量**。对比先入队的任务和后来触发扩容的任务。观察任务复用与空闲回收。
- **慢任务**。调高任务耗时，再看平均等待时间和丢弃数量。对比更大的队列是否真的提升服务能力。
- **队列饱和**。使用 CallerRunsPolicy，找到提交者代跑的时间段。对比触发拒绝次数和实际丢弃数。
- **线程异常**。若一号任务实际启动，它会在 execute 路径抛出异常。工作线程可能异常退出并发生替补创建。
- **优雅关闭**。执行约一半提交后调用 shutdown。观察已接收任务继续完成、后续新提交被拒绝。

[PoolConfig.java](../worker/src/main/java/lab/worker/PoolConfig.java) 独立校验参数。最大池内并行任务为 4。CallerRunsPolicy 可占用已有的主提交线程。场景只提交 1 至 32 个任务，间隔 0 至 500 ms，单任务耗时 20 至 1,000 ms，空闲时间 0 至 1,500 ms。允许核心超时时空闲时间必须为正。SynchronousQueue 没有可移除的队首，禁止与递归重试的 DiscardOldestPolicy 搭配。

为了给子进程启动、计时误差和清理留出余量，参数预检采用以下保守估计，所有时间均为毫秒。

```text
(任务数 - 1) × 提交间隔 + 向上取整(任务数 / max(1, 核心数)) × 任务耗时 + 空闲时间 ≤ 9,500 ms
```

这是输入预算。父进程另有 15 秒硬超时、8 MiB 输出上限和同一时刻只接受一个实验的限制。OOM 实验堆上限为 32 MiB，此处其余实验子进程为 128 MiB。线程数限制针对实验工作线程，排除控制线程、JVM 内部线程及监测线程。

## OpenJDK 21 对照阅读

教学源码锚定 OpenJDK 标签 `jdk-21+35`。实际运行的补丁版本在记录的 `environment.java` 中。应用的示例程序保留核心操作，省略输出协议、状态采样与部分收尾逻辑。完整代码位于 [worker](../worker/src/main/java/lab/worker/)。

| 关注点 | 官方位置 |
| --- | --- |
| 线程状态分类、调用 start | [Thread.State](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/lang/Thread.java#L2664) · [Thread.start](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/lang/Thread.java#L1521) |
| 可见性与程序次序 | [JLS 21 §17.4 内存模型](https://docs.oracle.com/javase/specs/jls/se21/html/jls-17.html#jls-17.4) · [§17.4.5 happens-before](https://docs.oracle.com/javase/specs/jls/se21/html/jls-17.html#jls-17.4.5) |
| CAS 与版本戳 | [AtomicInteger.compareAndSet](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/atomic/AtomicInteger.java#L135) · [AtomicStampedReference.compareAndSet](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/atomic/AtomicStampedReference.java#L146) |
| 提交与扩容 | [ThreadPoolExecutor.execute](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/ThreadPoolExecutor.java#L1339) · [addWorker](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/ThreadPoolExecutor.java#L901) |
| 复用、回收、异常替换 | [runWorker](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/ThreadPoolExecutor.java#L1123) · [getTask](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/ThreadPoolExecutor.java#L1042) · [processWorkerExit](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/ThreadPoolExecutor.java#L997) |
| 拒绝后的四个分支 | [CallerRunsPolicy 至 DiscardOldestPolicy](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/ThreadPoolExecutor.java#L2038) |
| AQS 共有框架和队列 | [节点字段与状态位](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/locks/AbstractQueuedSynchronizer.java#L462) · [acquire](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/locks/AbstractQueuedSynchronizer.java#L670) · [cancelAcquire](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/locks/AbstractQueuedSynchronizer.java#L822) |
| 条件队列与通知 | [enableWait](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/locks/AbstractQueuedSynchronizer.java#L1559) · [doSignal](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/locks/AbstractQueuedSynchronizer.java#L1506) · [await](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/locks/AbstractQueuedSynchronizer.java#L1689) |
| 等待环检测与虚拟线程范围 | [ThreadMXBean.findDeadlockedThreads](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.management/share/classes/java/lang/management/ThreadMXBean.java#L668) · [JDK 21 ThreadMXBean API](https://docs.oracle.com/en/java/javase/21/docs/api/java.management/java/lang/management/ThreadMXBean.html) |

OpenJDK 21 GA 的 Node 使用 prev、next、waiter 和 status。状态位包括 WAITING、CANCELLED 和 COND。ExclusiveNode、SharedNode 和 ConditionNode 是不同节点类型。这里不使用早期实现的 waitStatus 与 SIGNAL 解释 21 GA。教学模型把队首、入队、阻塞、取消、转移和唤醒拆为可操作步骤，实际源码还涉及初始化、短暂自旋、重试和链接清理。

[ConcurrencyAqs.java](../worker/src/main/java/lab/worker/ConcurrencyAqs.java) 在真实子 JVM 中运行两个 AQS 实例。互斥器只接受 state 从 0 到 1 的 CAS，另一个实例用 state 记录剩余许可数。队列读取使用 getQueuedThreads 和 getWaitingThreads，前者不保证返回顺序，后者在持有独占锁时读取。受控时序使实测每个队列最多只有一个等待者。教学模式才允许手工安排多名竞争者。

注意区分两处同名的 WAITING。节点 status 中的 WAITING 是可接收通知的标志位，设置后还会重新检查获取条件。Thread.State.WAITING 是线程在一次实际采样中的状态。单凭节点已经入队无法断定该线程正在停泊。

[ConditionObject.await 的恢复路径](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/locks/AbstractQueuedSynchronizer.java#L1718) 会先重新获取保存的锁状态，再处理等待期间的中断。因此，已经进入重新获取阶段的条件等待者，不能像普通可中断获取那样直接丢弃队列节点并返回调用者。

### 两个写入、两个读取

重排序实验中 A 写 x 后读 y，B 写 y 后读 x。每一轮以 [Phaser](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/Phaser.java#L151) 的两次推进为边界。第一次在重置之后，第二次在双方读取之后。A 负责统计，B 先到下一轮也会等待重置完成。两个边界之间只有待测操作，不插入日志或额外同步。

会合时先做最多 128 次短暂自旋，再用 [awaitAdvanceInterruptibly](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/concurrent/Phaser.java#L780) 等待最多两秒。这允许两个工作线程接近同时进入待测区，同时给慢机器提供有时限的阻塞路径。关于分布，测试只断言计数守恒和两个 volatile 字段不出现 00，普通字段的任何合法分布都会保留。

对照用的[首轮云端样本](https://github.com/AsyncEchoX/JavaLab/blob/062f74ccfeef22ef65ecc35d2103fa9ae257193e/recordings/reordering.json) 在 2026-12-27 01:58:03 UTC 启动。按 00、01、10、11 排列，普通字段四种结果的次数分别为 689、1,012、1,369、2，volatile 字段为 0、2,513、326、233。两组各有 3,072 次观测，未根据某种结果是否出现筛选录制。该分布只描述这一批样本。

## 云端复核

### WebSocket 端到端压力回归

[压力脚本](../scripts/stress.mjs) 仅通过应用的正常 WebSocket 接口启动实验。每次脚本运行都由 Spring Boot 分配空闲端口，使用独立的 SQLite 与工作目录。除每轮一次故意提交的重叠请求外，所有试验都按顺序运行。脚本会等待服务返回结束帧，逐次检查子进程工作目录已被清空。

在有 Node 24、JDK 21 的云端构建机上从仓库根目录运行。默认执行 1 轮。传入 `--rounds=3` 运行三轮。附加 `--matrix` 会在全部常规轮次结束后，另跑一遍 66 种参数组合。每次启动产生独立的 `.cache/stress-随机目录/summary.json`，包含各个请求的状态和线程池统计，不写入内置回放目录。

```bash
./gradlew installDist
node scripts/stress.mjs --rounds=3 --matrix
```

本次 [Linux x64 云端测试记录](verification/concurrency-linux.json) 从 2026-12-27 02:28:22 UTC 开始，运行时为 Eclipse Adoptium 21.0.13.1+2-LTS、Node 24.22.3。三轮加一遍参数组合耗时 233.715 秒。脚本共发出 201 个请求，启动 195 个子 JVM，核验 6,487 条事件和 612 个监测样本，195 次清理检查全部通过。

| 协议结果 | 次数 | 预期行为 |
| --- | ---: | --- |
| completed | 183 | 24 个并发专题、线程池场景与边界、受限 OOM 和栈溢出、取消后与异常后的恢复，另含 66 个参数组合 |
| cancelled | 3 | 确认池内任务已开始后发送 stop，不能把取消伪装成正常终止 |
| busy | 3 | 另一个实验正在工作，重叠请求不能分配第二个实验目录或获得运行编号 |
| invalid | 3 | CAS 请求携带未授权参数，进入工作进程前直接拒绝 |
| failed | 9 | 故意传入最大工作线程数 5、无容量队列搭配丢弃队首策略、超出耗时预算。均由子 JVM 拒绝且无实验事件 |

附加组合遍历三种队列与四种拒绝策略，排除不支持的直接移交与丢弃队首组合。每组使用 0、1、4 三个核心线程配置，再分别打开和关闭核心超时。总计 11 × 3 × 2 = 66 组。每组将最大工作线程数设为 4，无间隔提交 16 个耗时 25 ms 的任务。共提交 1,056 个任务，完成 616 个，丢弃 440 个，拒绝回调 483 次。每个任务编号都恰好有一个最终结果。

下表汇总三轮默认情景，结果有变化时列出最小值与最大值。调度、机器负载和 JVM 版本都可能改变后续运行的结果。

| 情景 | 完成 | 拒绝回调 | 丢弃 | 异常 | 平均等待时间区间（ms） | 吞吐量区间（任务/秒） |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 突发流量 | 9 | 3 | 3 | 0 | 190.36–200.04 | 6.93–7.05 |
| 慢任务 | 6 | 2 | 2 | 0 | 737.55–770.98 | 1.91–1.92 |
| 队列饱和 | 10 | 2 | 0 | 0 | 302.56–313.39 | 4.12–4.16 |
| 线程异常 | 8 | 0 | 0 | 1 | 177.67–178.72 | 5.71–5.75 |
| 优雅关闭 | 5 | 5 | 5 | 0 | 267.30–269.09 | 3.28–3.29 |

四种策略另用相同配置测试。一个工作线程、一个排队位置、三个立即提交的任务，单任务耗时 450 ms。三轮都观察到第三个任务触发拒绝。AbortPolicy 与 DiscardPolicy 都丢弃第三个，CallerRunsPolicy 让提交者执行第三个，DiscardOldestPolicy 丢弃第二个并重试第三个。脚本也核验零核心时从队列启动、直接移交队列长度为零、允许核心超时后的自然退出。

### 快照一致性与课件

[独立快照测试](../scripts/stress/ConcurrencySnapshots.java) 在专用的受限云端测试 JVM 中串行复用探针，检查 Jackson 序列化、线程状态双重读数、AQS 条件等待与 signal 后的队列转移。共运行 2,130 次。21 项各 100 次，指令重排序、线程饥饿、LockSupport 三项各 10 次。初次测试、整理后的脚本复测，以及更换 Phaser 后的最终复测都通过。这里的 2,130 是测试方法调用次数，子 JVM 的独立启动、超时与清理另由端到端测试和服务端测试验证。

在云端 Linux 上完成 installDist 后，可用下面的命令复查。测试进程有独立堆限制，外层 timeout 覆盖整批重复调用，单项内部另有观察与退出上限。

```bash
mkdir -p .cache/snapshot-test
javac -J-Xmx128m --release 21 -encoding UTF-8 -cp 'worker/build/install/worker/lib/*' \
  -d .cache/snapshot-test scripts/stress/ConcurrencySnapshots.java
timeout 100s java -Xmx128m -XX:ActiveProcessorCount=2 -Djdk.virtualThreadScheduler.parallelism=2 \
  -cp '.cache/snapshot-test:worker/build/install/worker/lib/*' ConcurrencySnapshots
```

[并发测试](../worker/src/test/java/lab/worker/ConcurrencyLabTest.java) 与 [线程池测试](../worker/src/test/java/lab/worker/PoolLabTest.java) 分别通过 26、15 个 JUnit 用例。[课件测试](../ui/test/concurrency.test.ts) 通过 28 个 Vitest 用例。25 个默认 Java 示例还分别经过 javac --release 21 编译和独立进程运行，均正常退出。回放事件与教学步骤中的行号都映射到带中文讲解的有效示例行。

```bash
./gradlew :worker:test --tests lab.worker.ConcurrencyLabTest --tests lab.worker.PoolLabTest
npm test -- test/concurrency.test.ts
node scripts/verify-lessons.mjs --check
```

上述统计来自云端 Linux。Windows 的计时粒度、上下文切换、线程编号和竞争结果可能不同。跨平台验证应核对事件守恒、等待与恢复关系、退出状态和资源边界，不比较毫秒值是否逐一一致。
