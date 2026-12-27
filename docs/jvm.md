# JVM 实验室

## 从调用栈到 GC Roots

初次学习可以先用**云端回放**。它直接读取本机随附的记录，暂停、回退和拖动时间轴都不会启动实验 JVM。打开「实验来源与执行环境」可查看录制系统、JDK、堆上限和收集器。切换到**本机实测**并启动实验才会新建子进程。**原理模拟**使用可逆的教学步骤，时间间隔服务于阅读。

1. 打开「虚拟机栈」，停在 `sum(1)` 准备返回时。选中 `sum(3)`，先心算这层该返回多少，再点「预测这层的返回值」。点击下方帧深条形图检查每个调用返回后的变化。整个实验只计算名为 `sum` 的示例帧，最大深度 4，调用者收到 10。
2. 打开「GC Roots」，观察静态字段与活动方法的两条强路径。移除静态字段后仍有 `local`。方法返回后，去看弱引用清除与队列通知两个独立指标。切到原理模拟，分别勾选静态字段和局部变量，可以独立试验回收前的强路径。重置或切换步骤可退出假设分支。
3. 打开「可达性分析」，观察两节点互相引用的环。断开入口后，环内的每个节点仍被另一个节点指向。尝试用从根出发的路径解释为什么它们可以成为回收候选。
4. 在「标记清除」「复制算法」「标记整理」的最后一步，各申请连续的 4 个槽。图中根只能到达 A、C、E。标记清除后有 5 个空槽，最长连续区间为 3。另两种模型重排后有 5 个连续空槽。比较时还要考虑复制目标区或移动对象、修正引用的代价。

[栈采集](../worker/src/main/java/lab/worker/JvmStack.java) 通过 [StackWalker.walk](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/lang/StackWalker.java#L577) 获取方法和执行位置。参数值由实验代码单独记录。画面中的 BCI 是带观测代码的方法内字节码偏移，源码行高亮对应精简教学示例。栈深指当前调用链中的示例方法数，不能用来推算栈已用字节数。

[根路径实验](../worker/src/main/java/lab/worker/JvmObjects.java) 跟踪示例中的赋值关系。静态字段这一节点简写了经由可达类及其加载器到字段的路径。图中没有枚举整个 JVM 的根集。[Reference.reachabilityFence](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/lang/ref/Reference.java#L622) 保证方法内的局部引用在指定位置前保持强可达。弱引用是否清除由 `refersTo(null)` 检查。同一事件的日志、变量和图共享这次检查结果。方法返回后最多请求四次 GC，每次调用 `ReferenceQueue.remove(50)` 等待通知。清除之后入队可能稍有延迟，未等到通知也保留观察结果。两种信号都不能证明对象占用的字节何时被再次分配。

## 读懂自己的字节码

进入「字节码执行」的本机实测，在右侧编辑完整的 Java 类，点击「编译分析」。也可以直接看默认云端回放，跟踪 `(3 + 4) × 2` 的推演。

```java
class Example {
    static int square(int x) {
        return x * x;
    }
    static int run() {
        int a = 3;
        int b = 4;
        return square(a) + square(b);
    }
}
```

- 「执行推演」高亮刚处理的指令，箭头指向下一条。点击有记录的指令跳转，循环里再次点击可找下次到达的位置。在第二次进入 `square` 时，点上方调用链中的 `run`，查看暂停帧。调用前栈中有 9、4，实参 4 已交给 `square`，留下的 9 等待与 16 相加。暂停帧由模型的调用前记录和参数描述符推得。
- 「局部变量表」展示 `javac -g` 产生的调试信息。表中有效范围按字节码偏移计，含起点、不含终点。不同源码变量可在不重叠的范围复用同一槽。值由教学模型计算。槽值划线表示该槽已离开先前变量的调试范围，模型仍保存上次写入的值。
- 「javap 原文」保留 `javap -c -l -p -s -v` 的输出，隐藏临时文件路径，长内容显示截断标记。ASM 读取真实指令的 BCI，推演列表可能归一化宽指令的助记符或缩短长名称。核对原始常量池和字节码编码请看反汇编页。

[编译器](../worker/src/main/java/lab/worker/JvmCompiler.java) 在子 JVM 内调用 JDK 编译工具，指定 `--release 21 -g -proc:none -implicit:none`，清空应用类路径与源路径。学生源码只参与编译、反汇编和有界推演。示例类不进入定义加载器，模型跳过类初始化和外部调用。[真实运行和类加载专题](../worker/src/main/java/lab/worker/JvmLoading.java) 仅加载内置固定类，例如 `HelloLab.run()` 的实测返回值为 42。

| 阶段 | 能力与上限 |
| --- | --- |
| 输入与编译 | 单个 UTF-8 源文件至多 16 KiB，最多 8 条错误、16 个生成类、256 KiB 累计编译输出。多类时优先分析名称不含 `$` 的公开类。 |
| [反汇编](../worker/src/main/java/lab/worker/JvmBytecode.java) | 对一个选中的类生成至多约 24,000 字符的反汇编。写入随机命名的临时 class 文件，用完删除。 |
| [结构索引](../worker/src/main/java/lab/worker/JvmProgram.java) | 每个选中类至多 24 个方法、360 条指令、128 项局部变量表记录。超过上限保留已有的反汇编结果。 |
| [推演入口](../worker/src/main/java/lab/worker/JvmInterpreter.java) | 依次优先选择静态无参 `run()`、静态 `main(String[])`、其他静态无参方法、参数全为 `int` 的静态方法。最后一种入口依次提供示例值 1、2、3 等。 |
| 推演范围 | 支持常见整数算术与位运算、局部槽、条件分支、两种整数 switch、同类的静态整数参数调用及返回、部分常量和模拟的 `System.out.println`。默认示例含嵌套调用，测试还覆盖同类静态方法的递归调用。 |
| 停止条件 | 最多 240 步、16 层调用、每帧 32 个局部槽及 32 个操作数槽。遇到不支持的指令、整数除零或达到上限会报告停止原因。对象分配、一般库调用、动态调用和异常处理表等不在推演范围内。 |

[JVMS 21 的栈帧](https://docs.oracle.com/javase/specs/jvms/se21/html/jvms-2.html#jvms-2.6)、[Code 属性](https://docs.oracle.com/javase/specs/jvms/se21/html/jvms-4.html#jvms-4.7.3)、[LocalVariableTable](https://docs.oracle.com/javase/specs/jvms/se21/html/jvms-4.html#jvms-4.7.13) 和 [JVM 指令](https://docs.oracle.com/javase/specs/jvms/se21/html/jvms-6.html#jvms-6.5) 分别说明抽象执行状态、方法体存储、调试范围和指令语义。

## 观测边界与事件

25 个专题都有带逐行注释的 Java 示例和原理模拟。22 个专题另有云端记录并可启动子 JVM，其中 5 个字节码相关专题采用真实编译和模型推演。另 3 个 GC 算法专题仅提供可逆模型。

| 专题 | 记录与解释 |
| --- | --- |
| Java 文件编译与运行、类加载、双亲委派 | `pipeline` 展示调用阶段。记录 `findClass` 计数、实际定义加载器与静态初始化回调。[ClassLoader.loadClass](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/lang/ClassLoader.java#L570) 描述默认委派过程。[类初始化规范](https://docs.oracle.com/javase/specs/jvms/se21/html/jvms-5.html#jvms-5.5) 允许分开观察加载与初始化。显式发起链接请求不能证明此前没有链接。 |
| 字节码、栈帧、局部变量表、操作数栈、方法调用与返回 | `disassemble` 和 `code-index` 记录工具输出。`model-start`、`model-step`、`model-complete` 或 `model-stop` 标明推演阶段。切换调用帧后，槽位和操作数栈展示新活动帧的状态。 |
| 虚拟机栈 | `frame-push`、`frame-resume`、`frame-return` 分别表示进入、下层返回后继续执行和即将返回。 |
| 对象创建、对象引用、可达性、GC Roots、强软弱虚引用 | `graph` 中连线依据代码构造。对象同一性用 `==` 验证，身份哈希可能碰撞。四种引用使用独立目标，虚引用的 `get()` 恒为 null，清除和入队时机取决于本轮运行。 |
| 对象内存布局 | `layout-region` 根据 JOL 0.17 读取的偏移绘制对象头、字段与空隙。禁用 JOL 自行附加诊断工具，浅大小与对齐属于估算，引用指向的对象另计。可点击字节核对区间。参考 [HotSpot oopDesc](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/hotspot/share/oops/oop.hpp#L52)。 |
| 运行时数据区、内存泄漏、分代回收、G1 | `memory` 显示按顺序读取的 MXBean 快照。静态缓存最多保留 8 MiB 数组载荷。分代和 G1 各分 10 批累计分配 45 MiB 数组载荷，每批只长期保留 96 KiB。内存池的增减不能定位单个对象。 |
| 标记清除、复制、标记整理 | [算法模型](../ui/src/lessons/jvmModel.ts) 使用 8 个等长槽。可对照 [Serial 标记](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/hotspot/share/gc/serial/markSweep.cpp#L187)、[Serial 复制](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/hotspot/share/gc/serial/defNewGeneration.cpp#L921) 和 [G1 Full GC](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/hotspot/share/gc/g1/g1FullCollector.cpp#L204) 的相关阶段。这些链接分别对应不同收集器及阶段，简化模型省略具体堆布局、并发屏障和转发表。 |
| OOM、StackOverflowError | 只在有工作进程标志的隔离 JVM 内触发。OOM 使用 32 MiB 堆，额外拒绝堆上限超过 48 MiB 的调用。最多尝试 256 个 256 KiB 数组，先逐项释放引用再序列化结果。递归示例使用 512 KiB 栈、十万层硬上限。若先达到上限就记录实际停止原因。 |
| JIT | `jit-warmup` 按 8 组共 400,000 次调用预热 `hot`，累计编译时间覆盖整个进程。`jdk.Compilation` 报告编译尝试，旧版回放可能未记录成功标记。 |

## 监控与再现

[定时采集](../worker/src/main/java/lab/worker/Telemetry.java) 在开始、结束和运行期间以约 200 ms 的固定延迟记录堆、非堆、平台线程、类加载及 GC 计数。平台线程数会含采集线程，无法由此数出虚拟线程。线程上限 4 指实验工作线程。JVM 自身线程和诊断线程另计。每次实验最多 15 秒，默认最大堆 128 MiB，单次输出总限 8 MiB、每行 256 KiB、实验事件最多 1,500 条。堆上限不等于进程的全量内存。

[诊断实现](../worker/src/main/java/lab/worker/JvmDiagnostics.java) 在 G1 和 JIT 专题创建 JFR 录制，配置 8 MiB 录制上限，完成后读取事件并清理临时文件。G1 关注 `jdk.GarbageCollection`、`jdk.GCHeapSummary`、`jdk.G1HeapSummary`、`jdk.G1GarbageCollection` 和 `jdk.GCPhasePause`。JIT 关注 `jdk.Compilation`。最后一条 `jfr` 事件内含 UTC 开始时间、毫秒时长和详情。匹配总数与实际展示数分别记录，最多保留 100 行详情。新的 G1 录制优先保留开始时间最近的事件。选择「GC 编号」可精确对照同一轮的各类记录，截断时仍可能缺少部分阶段。新的 JIT 录制优先保留目标方法的记录，再按时间排序。

在 JIT 的事件表中搜索 `JvmDiagnostics.hot` 可核对编译器、级别和结果。OpenJDK 21 的 [JFR 元数据](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/hotspot/share/jfr/metadata/metadata.xml#L600) 明确将 `jdk.Compilation` 定义为编译尝试，成功标记的字段拼作 `succeded`。云端也可用 `jfr metadata --events jdk.Compilation` 确认实际字段。旧记录若未保存该标记，界面只统计尝试次数，不会用编译器名称或生成代码大小猜测成败。

回放保存应用记录的事件、样本、诊断文本和 GC 日志。JFR 页展示已筛选的事件详情，压缩包不保留完整二进制 JFR 文件。[启动器](../server/src/main/java/lab/server/ExperimentRunner.java) 对 G1、JIT、运行时数据区和内存泄漏尝试调用 `jcmd GC.heap_info`，进程提前退出或附加受限时会缺少堆快照。关联数据时需区分实验相对时间、GC 日志中的 JVM 启动时长与 JFR 的 UTC 时间。

### 云端复核

已安装 Node 24、JDK 21 并执行 `npm ci` 后可在云端仓库根目录运行以下检查。

```bash
./gradlew :worker:installDist :worker:test --tests 'lab.worker.Jvm*'
npm run typecheck
npm test -- --run test/jvm.test.ts test/jvmViews.test.ts
node scripts/verify-lessons.mjs --group jvm
```

- 本轮 Linux x64、Eclipse Adoptium 21.0.13.1+2-LTS 上，JVM 专项 44 项 JUnit 与 15 项前端测试通过。课件核验通过 25 份 Java 示例编译、22 份真实回放、209 个录制事件、130 步模拟，匹配运行时 `src.zip` 中 11 处声明。
- 另用正式 `WorkerMain` 在独立、限堆、限时的子 JVM 逐项运行 22 个专题，检查最终事件计数。一次独立复测中，G1 匹配 62 条 JFR 事件，JIT 匹配 139 条，其中 2 条为目标方法，递归末次进入深度为 6,840。另做 20 次连续 OOM 复测，均收到 `oom-recovered`。这些复测数据与随包回放分开。
- 云端无头 Chromium 在 630×380、400×270、850×520 三种面板尺寸分别检查 339 个回放或模拟画面，并验证 BCI 跳转、槽位复用、暂停帧推演、栈帧预测、根路径撤销、JFR 编号筛选和跨专题筛选重置。未观察到水平溢出，较矮面板允许纵向滚动。
- 源码讲解使用 OpenJDK `jdk-21+35` GA 与 JVMS 21。实际录制和安装包可采用不同更新版本，请查看具体运行记录。Linux 与 Windows 的栈保护页、编译时机、内存分配和诊断工具附加条件都可能不同。上面的 Linux 测量值不作为 Windows 验收阈值。Windows 启动和打包结果见[总测试报告](../TEST_REPORT.md)。
