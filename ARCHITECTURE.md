# JavaLab 架构

设计目标是让一台性能有限的电脑可以反复检查**同一次运行**。采集与回放使用相同的事件结构，重放只读已记录的状态。用户选择真实执行时，服务再为单次请求创建子 JVM。

## 进程与数据流

```mermaid
flowchart LR
    E[Electron 主进程] -->|启动与关闭| S[Spring Boot 本机服务]
    E -->|隔离的 preload| R[React 渲染进程]
    R <-->|本机 HTTP| S
    R <-->|WebSocket 事件| S
    S <-->|笔记与偏好| DB[(SQLite)]
    S -->|读取| B[内置回放与校验清单]
    S -->|固定参数与标准输入| W[受限实验子 JVM]
    W -->|事件与 MXBean 采样| S
    S -->|可选 GC.heap_info| J[jcmd]
    J --> W
    R --> M[可逆教学模型]
    R --> V[Monaco / SVG / Canvas / ECharts]
    F[外部 ZIP 或 JSON] -->|内存校验| R
```

| 模块 | 入口 | 主要职责 |
| --- | --- | --- |
| 桌面外壳 | [main.cjs](desktop/main.cjs)、[preload.cjs](desktop/preload.cjs) | 单实例、随机会话、启动反馈、窗口状态、权限、退出及桌面验证 |
| 本机服务 | [JavaLab.java](server/src/main/java/lab/server/JavaLab.java)、[WebConfig.java](server/src/main/java/lab/server/WebConfig.java) | 仅监听回环地址的随机端口，同源静态资源、API 和 WebSocket |
| 实验调度 | [ExperimentPlan](server/src/main/java/lab/server/ExperimentPlan.java)、[ExperimentRunner](server/src/main/java/lab/server/ExperimentRunner.java) | 白名单、进程预算、终止、输出限制、GC 日志解析与清理 |
| 观测 | [WorkerMain](worker/src/main/java/lab/worker/WorkerMain.java)、[Trace](worker/src/main/java/lab/worker/Trace.java)、[Telemetry](worker/src/main/java/lab/worker/Telemetry.java) | 运行单次固定模板，将实验事件、环境与采样写入协议流 |
| 状态与回放 | [useLab.ts](ui/src/useLab.ts)、[recording.ts](ui/src/recording.ts)、[service.ts](ui/src/service.ts) | 标签会话、播放位置、来源区分、参数恢复、导入、实时批处理 |
| 显示与课程 | [App.tsx](ui/src/App.tsx)、[views](ui/src/views)、[lessons](ui/src/lessons)、[models](ui/src/models) | 数据结构与状态图、可操作模型、讲解、代码行、日志与曲线 |
| 云端证据 | [record.mjs](scripts/record.mjs)、[verify-lessons.mjs](scripts/verify-lessons.mjs)、[deliver.mjs](scripts/deliver.mjs) | 逐个录制、课件编译、源码对照、实测报告、归档与校验值 |

## 启动与信任边界

Electron 为每次启动生成 32 个随机字节，使用环境变量交给服务。服务在输出就绪标记前完成端口绑定。渲染进程只能通过隔离的 preload 取得当前窗口所需能力，主进程校验消息的窗口、主框架和本次服务地址。Node 集成、WebView 和任意新窗口均关闭。内容安全策略限制脚本、工作线程、字体、图片与网络来源。外部资料只允许通过指定官方域名在系统浏览器打开。

服务同时检查 Host、Origin 和 API 会话头。WebSocket 在首次请求中验证会话。服务不接受外部类名、JVM 参数、系统命令或任意文件路径。内置回放、字体、编辑器与图表均可从发行目录读取。SQLite 中的学习记录只通过受会话保护的接口访问。

Windows 版携带独立的 JDK 21，运行时目录包含工具、模块、法律声明与 `lib/src.zip`。当安装路径或数据目录含有非 ASCII 字符、分号或路径过长时，[Windows 适配层](desktop/windows-paths.cjs)会在符合要求的临时目录创建 NTFS 目录联接。校验联接目标后，以同一条兼容路径启动 Java、查找依赖和调用诊断工具。退出时只移除本次创建的联接与空目录。这样可处理 JDK 21 Windows 启动器的 ANSI 路径限制。

## 接口

| 请求 | 行为 |
| --- | --- |
| GET /recordings/index.json | 随包录制清单，含 key、字节数、事件数、时长和 SHA-256 |
| GET /recordings/{key}.json | 只读的完整单次运行记录 |
| GET /api/notebook | 读取专题笔记和收藏 |
| PUT /api/notebook/{id} | 已登记实验的笔记与星标，使用 SQLite 参数化语句 |
| GET 或 PUT /api/notebook/settings | 读取或写入主题、字号、面板布局、节奏及标签页 |
| GET /api/source | 按白名单 Java 路径读取运行时源码压缩包中的 java.base 条目 |
| WS /events | 提交一次受控实验，接收流式结果。运行中发送 stop 可请求取消 |

WebSocket 首帧包含 `token`、`experimentId` 和 `options`。服务端消息只有 `type` 和 `data` 两个顶层字段。已接受的会话通常依次收到 start、environment、event 和 sample 的交错序列、诊断信息、GC 行和 end。拒绝或忙碌请求可以直接收到 end。只有正常完整的结果才能导出为回放。

子 JVM 的 stdin 首部为大端四字节长度，接着传输 UTF-8 JSON 参数。参数写完后保持管道打开，子进程可借 EOF 感知父进程消失。stdout 每行以 `@JL` 加 JSON 编码，其他虚拟机或工具输出限量作为诊断保留。工作进程继承环境使用白名单，排除桌面会话、环境密钥与外部 JVM 选项。

## 时间轴与观测语义

- `seq` 从 1 开始，`atMs` 是相对于本次实验起点的单调时钟。Trace 在同一同步区内生成序号并序列化事件。观察本身有开销，事件顺序表达探针看到的先后。
- `kind`、`actor` 和 `message` 描述操作。变量和线程分别位于 `vars`、`threads`，`view` 携带专题快照。OOM 捕获帧和栈溢出帧可只携带标量，以避免在错误边界构造复杂对象。
- `line` 指向界面教学源码或输入类的行。0 表示编译、索引、反汇编、JFR 等作用于整体的事件。教学示例与含埋点的工作代码分别维护。校验脚本编译示例，检查真实事件、模拟帧、源码行、注释、结论、问题和误区。
- `samples` 独立采集堆、非堆、平台线程、类、累计 GC 和可用的进程 CPU 时间。开始和结束立即采样，期间使用约 200 ms 固定延迟。GC 日志使用 JVM uptime，JFR 使用 UTC 时间。事件时间和这些时钟的起点各自独立。
- G1 和 JIT 保存带类型、时间、时长和详情的 JFR 事件摘要。界面和报告说明选取规则。JIT 根据事件中的成功字段区分尝试与结果。未记录成功字段的旧数据不推断结果。
- 原始间隔按录制时间与单调时钟对齐。渲染稍慢时，下一帧会追到当前播放时间。同一刷新周期内的突发消息允许批量显示，单步仍能访问每条事件。教学节奏在 1× 时把间隔限制在 520 至 1,800 ms。暂停后取消计时器，拖动只改变当前帧索引。继续或变速从当前事件重新计时。
- 原理模拟的 `origin` 为 model。AQS 手动操作在当前帧处分叉，保留以前的历史。线程池使用离散事件时钟。GC 算法、对象边和字节码寄存器等教学视图分别说明抽象范围。

### 观测与开源版本

课件以 OpenJDK `jdk-21+35`、Java SE 21 JLS 与 JVMS 为准。[源码凭据](scripts/verify-lessons/references.json)保存官方文件摘要、行签名和规范锚点。联网核验可重新对照上游。内置 Java 源码面板在随包 JDK 中按内容匹配，显示实际版本和行号。AQS 的 await 重新获取逻辑还单独识别补丁版中的 reacquire。没有匹配时保留 GA 链接及当前源码，允许手动搜索。

### 回放归档

录制程序顺序创建隔离工作进程。只有成功退出、序号连续、环境和预算符合预期且专题检查通过的运行才写入清单。五个线程池预设分别保存，其余有实测的专题各保存一份。单份 JSON 含启动参数、来源、时间、事件、监控采样、诊断与日志。每个云端样本保留自己的实际结果，调度差异不做归一化。

内置回放先比对长度和 SHA-256。外部 ZIP 在内存中逐段解压，只收集允许的 JSON 名称，检查条目数量、展开大小、索引与每条记录。外部 JSON 直接执行结构校验。两者都标为 import。摘要只能检验内容与索引的一致性，外部环境声明不具有认证效力。导入不写入程序目录，数据在会话结束后释放。

## 实验边界与退出

| 项目 | 限制 |
| --- | --- |
| 同时运行 | 每个服务一个实验请求，资源清理结束后才可接收下一次 |
| 工作线程 | 实验模板最多 4 个，单独限制虚拟线程调度器，控制与 JVM 内部线程另计 |
| 子 JVM | 初始堆 16 MiB，最大堆 128 MiB，元空间 96 MiB，直接内存 32 MiB，G1 |
| 特例 | OOM 最大堆 32 MiB，StackOverflowError 使用 512 KiB 栈，JFR 录制配置 8 MiB 上限 |
| 超时与输出 | 15 秒，协议输出 8 MiB，单行 256 KiB，最多 1,500 个实验事件 |
| 日志 | 每段 GC 日志 512 KiB，保留一份轮转，解析至多 2,048 行。jcmd 最多等待 1.8 秒 |
| 用户输入 | Java 源码最大 16 KiB。使用 -proc:none 和受限编译选项，限制类、方法、步骤与栈深，不执行输入类 |
| 外部记录 | 选择文件最大 16 MiB，ZIP 内每项最多 8 MiB，解压总量最多 32 MiB |
| 本机数据 | 笔记每个专题 12,000 个 UTF-16 代码单元。设置和笔记不进入公共录制 |

截止计时器独立于标准输出读取和 WebSocket 写入。主动停止、断线或超时将取消对应票据并终止受管进程及其后代。服务停止时先封闭新请求入口，取消在途实验，限时等待清理结束，再关闭应用上下文。子进程使用独立临时目录。清理时对 Windows 短时文件占用作有限重试。Electron 超时未等到服务退出则强制终止服务，工作进程的父管道检测提供第二条退出路径。

## 如何增加专题

1. 在 [catalog.json](catalog.json) 注册唯一 ID。可实测的模板还要实现服务端参数校验和 worker 分派，编写受限的真实实验。只提供教学模型的课件进入 simulation 分组。
2. 在 ui/src/lessons 添加示例、逐行注释、结论、问答、误区、来源与模拟步骤。详细区分观测和推演。在 views 中实现画面及外部数据校验。
3. 添加 JUnit、Vitest 和必要的交互测试。云端生成真实记录后执行 `node scripts/verify-lessons.mjs --online --write`。新来源需要审阅上游变动后显式使用 `--online --refresh-references`。
4. 复核来源标签、回退、参数上下限和停止恢复。变更实验后更新覆盖表与文档，Windows 验证成功后才上传交付物。
