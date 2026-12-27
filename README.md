# JavaLab

面向 Java 后端初学者的简体中文桌面实验室。可以把线程池停在任务被拒绝的那一帧，点开任务路径，再沿时间轴回退，检查那一刻的队列长度、工作线程、变量和示例代码。

**Windows 11 x64**　·　**JDK 21 随包提供**　·　**62 个专题**　·　**63 份可离线回放的真实记录**

[下载发行版](https://github.com/AsyncEchoX/JavaLab/releases)　·　[GitHub Actions 构建](https://github.com/AsyncEchoX/JavaLab/actions/workflows/desktop.yml)　·　[逐项实验覆盖表](EXPERIMENT_COVERAGE.md)　·　[测试与限制](TEST_REPORT.md)

![线程池任务调度、源码和事件回放](docs/screenshots/pool.png)

## 在 Windows 上开始

1. 打开[发行页](https://github.com/AsyncEchoX/JavaLab/releases)，下载 **JavaLab-Setup-x64.exe**。也可以选 **JavaLab-Portable-x64.zip**，完整解压到本机目录后运行其中的 `JavaLab.exe`。请保留同目录的依赖与 resources 文件夹。
2. 对照同一发行版的 `SHA256SUMS.txt` 验证下载文件。安装包未进行商业代码签名。Windows 可能显示未知发布者提示，请遵守系统或学校的安全策略。
3. 启动 JavaLab，默认使用**云端回放**。程序已附带 JDK、编译器、诊断工具、源码编辑器和实验数据，学习时无需安装 Java、Node 或下载依赖。
4. 在「ThreadPoolExecutor」中点「回到起点」或按 Home，再点播放。默认会先展示一个有代表性的事件，便于直接看到实验现象。

在下载目录打开 PowerShell 可以核验安装包。校验值应与清单中的同名文件一致。

```powershell
Get-FileHash -Algorithm SHA256 .\JavaLab-Setup-x64.exe
```

### 性能有限的电脑怎么选

| 模式 | 什么时候用 | 屏幕上数据的含义 |
| --- | --- | --- |
| 云端回放 | 第一次学习、反复观察、低功耗使用 | 从磁盘读取云端子 JVM 记录。回退、拖动和倍速都只改变播放位置 |
| 本机实测 | 想检验一个小改动 | 点击运行后才创建受限的子 JVM。可随时停止，结束后仍可回看 |
| 原理模拟 | 想控制执行顺序或研究假设 | 根据教学规则推进。画面标注模型，不产生本机监控数据 |

点击模式旁的来源标识查看操作系统、JDK、堆限额、启动参数、录制时间和采样数量。教学节奏会把相近事件拉开，原始相对时间保留在每个事件上。切换到原始间隔即可按测量时差播放。

通过左下角「导入离线记录」打开 `Experiment-Recordings.zip` 或单份事件 JSON。外部文件只在本次会话使用，标为「导入回放」，原始环境由文件声明。可随时返回内置数据。安装后第一次打开即可使用全部内置记录。

## 建议先做这七个实验

| 实验 | 先试一个动作 | 观察问题 |
| --- | --- | --- |
| ThreadPoolExecutor | 在突发流量中单击队列任务，查看它的完整路径，再切换到队列饱和 | 为什么拒绝处理器被调用后，任务仍然可能完成？ |
| AQS | 在原理模拟中选择独占模式，观察 await 和 signal 两帧 | 收到通知后哪个线程还持有锁？ |
| CAS | 逐步观察 A 和 B 读取 0 后的两次比较 | B 为什么需要重新读取，失败的 CAS 修改了什么？ |
| 线程状态 | 在 BLOCKED、WAITING 与 TIMED_WAITING 之间回退 | 哪个线程在等监视器，哪个在等通知或超时？ |
| JVM 虚拟机栈 | 选择某个递归调用帧，再走到返回事件 | 递归在哪一层停止，调用者何时恢复？ |
| GC Roots | 比较清除静态引用和方法退出后的引用图 | 局部变量还保持着哪条强引用路径？ |
| HashMap 哈希定位 | 在哈希试算中改变原始哈希与容量 | 高位如何影响桶号，容量翻倍后会落在哪里？ |

![AQS 的条件队列与同步队列转移](docs/screenshots/aqs.png)

### 继续学习

- [并发与线程池指南](docs/concurrency.md) 涵盖线程池 5 个预设及 24 个并发专题，包括公平锁、ABA、volatile、happens-before、重排序、AQS、Condition、并发工具、虚拟线程与线程进展问题。
- [JVM 指南](docs/jvm.md) 涵盖 25 个专题，包括字节码、类加载、运行时数据区、对象与引用、GC、内存错误和 JIT。G1 与 JIT 实验附带 JFR 事件。标记清除、复制和标记整理使用可逆教学模型。
- [集合指南](docs/collections.md) 涵盖 12 个专题，包括数组与链表、四组 HashMap 实验、访问顺序、LRU、ConcurrentHashMap、堆、红黑树和双端队列。
- 每个实验都可以查看源码、逐行讲解、变量、线程、实验结论、面试问答与常见误区。单击源码中的语句查看解释，单击「JDK 源码」或「官方规范」核对出处。

![HashMap 的 32 位扰动、桶定位与深色主题](docs/screenshots/hashmap.png)

### 试一段自己的字节码

进入「字节码执行」→「本机实测」，在右侧编辑下面的 Java 类，再点「编译分析」。

```java
public class Trial {
    static int run() {
        int x = 7;
        return 6 * x;
    }
}
```

先看 `javap` 原文与局部变量表，再逐步观察 `iload`、`imul` 和 `ireturn`，最后应得到 42。输入会交给子 JVM 中的真实编译器。为避免意外执行用户代码，生成的类只做反汇编和有界指令推演，遇到不支持的指令会给出停止原因。[支持范围与上限](docs/jvm.md#读懂自己的字节码)

![输入 Java 类后的反汇编与指令推演](docs/screenshots/bytecode.png)

## 操作与数据

- `Ctrl+K` 查找实验。空格控制播放，方向键单步，Home 和 End 跳到两端。支持 0.25× 至 8×、事件点选、时间轴拖动和单击性能曲线定位。
- `Ctrl+Enter` 运行当前本机实验。`Ctrl+W` 关闭当前实验标签，F11 切换全屏。可拖动面板分隔条，通过设置切换深浅主题、字号和播放节奏。
- 右侧笔记可直接引用当前事件。星标、笔记、标签页和布局由本机 SQLite 保存。报告导出为独立 HTML，勾选后才包含个人笔记。完成的真实实验还可以导出 JSON。导出内容可能包含自己输入的源码，分享前请检查。
- 默认同一时刻运行一个实验子 JVM，最多 4 个实验工作线程，最大堆 128 MiB，超时 15 秒。OOM 使用 32 MiB 堆，栈溢出使用 512 KiB 线程栈。按事件刷新，播放与实时批量刷新上限约 30 帧每秒。结束后停止采集。
- 离线回放仍需 Electron 和随附的本机服务。堆上限只约束子 JVM 的 Java 堆，线程限额针对实验工作线程。[资源边界、平台差异与已知问题](KNOWN_ISSUES.md)

## 构建与验证

普通用户只需下载发行包。以下命令供维护者在云端使用，环境为 Node.js 24、含 `lib/src.zip` 的 JDK 21 和仓库中的 Gradle Wrapper。请将 `JAVA_HOME` 指向 JDK 根目录。

```bash
npm ci
./gradlew --no-daemon test installDist
npm run build
npm test
node --test scripts/window.test.mjs
node scripts/verify-lessons.mjs --check
node scripts/check-runtime.mjs
node scripts/stress.mjs
npm run smoke
```

浏览器测试使用 Chromium 或 Google Chrome。可通过 `JAVALAB_CHROMIUM` 指定可执行文件。开发桌面启动前先执行 `npx --no-install install-electron`，再执行 `npm run desktop`。Windows 构建机使用 `gradlew.bat` 或 Git Bash。发布流程详见 [GitHub Actions](.github/workflows/desktop.yml)。

| GitHub 交付文件 | 用途 |
| --- | --- |
| JavaLab-Setup-x64.exe | 当前用户安装程序 |
| JavaLab-Portable-x64.zip | 完整解压即可启动的目录 |
| JavaLab-Source.zip | 带 Gradle Wrapper、工作流、课件和同批回放的源码 |
| Experiment-Recordings.zip | 可独立导入的回放包及完整性索引 |
| TEST_REPORT.md | 本次提交的两平台测试、录制与打包后验证 |
| SHA256SUMS.txt | 其余五个文件的 SHA-256 |

在通过验证的工作流中，下载 `JavaLab-Windows-x64` Artifact 即可得到上述六项。Linux 的浏览器截图、测试报告和 Windows 的原生启动截图另附在同次运行的 Artifacts。版本标签构建验证成功后将文件发布到 GitHub Releases。

[架构与协议](ARCHITECTURE.md) · [阶段记录](PROGRESS.md) · [覆盖与核验](EXPERIMENT_COVERAGE.md) · [测试报告](TEST_REPORT.md) · [已知问题](KNOWN_ISSUES.md) · [第三方声明](THIRD_PARTY.md)
