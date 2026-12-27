# JavaLab 测试记录

本文保留开发过程中的实际观测。每次 Windows 构建还会从同一提交的两套测试结果、回放索引和两个打包程序的启动报告生成独立的 TEST_REPORT.md，与安装包一同交付。请用[发行页](https://github.com/AsyncEchoX/JavaLab/releases)中与下载文件同批的报告和校验和核验该版本。

## 云端 Linux 回归

2026-12-27 UTC 在 Linux x64、Temurin 21.0.13.1+2-LTS、Node 24.22.3 下复查提交 `b119ee8`。Gradle 使用 `--no-build-cache --rerun-tasks` 重新执行。

| 检查 | 实际结果 |
| --- | --- |
| Spring Boot 服务与 SQLite | 10 项 JUnit 通过，含请求鉴权、预算、并发准入、异常退出和工作目录清理 |
| 子 JVM | 113 项 JUnit 通过，覆盖并发、集合、字节码、JVM 与异常恢复 |
| 渲染与模型 | 102 项 Vitest 通过。另有 2 项窗口几何和缩放测试通过 |
| 课件 | 91 个 Java 示例编译通过，校验 62 个专题、602 个教学步骤和内置记录 |
| 浏览器 | 在生产构建中逐一打开 62 个实验，验证播放控制、AQS 分支、线程池参数、真实 CAS、编译、JFR、持久化和导入导出。保存 10 张截图 |
| Electron | 云端 Linux 无头启动，检查内置离线记录、Monaco、Java 子进程、中文笔记写入与退出确认 |
| 退出竞争 | 修复服务与工作进程退出顺序后，连续 4 次完整运行 `scripts/check-runtime.mjs` 通过 |

独立执行 `node scripts/verify-lessons.mjs --online --check` 复核引用，覆盖 44 项 Java 源码位置、6 项 HotSpot C++ 位置和 12 项 Java 语言或虚拟机规范锚点。AQS 另校对 14 个 OpenJDK 21 GA 源码锚点。补丁版本与 GA 的位置分别标注，参见[覆盖表](EXPERIMENT_COVERAGE.md)。

### 回放计时与低功耗

提交 `bd4b337` 增加原始间隔播放与缺失 CPU 时间的回归检查。106 个 Vitest 用例通过。紧凑视口逐帧检查了 130 条路径，包括 757 个实测事件与 602 个模拟步骤。每帧均对照选中日志、当前事件、时间轴、变量面板与画面。此项已纳入 `npm run smoke`，之后每批录制按实际事件数校验。

另在云端 Linux 无头 Electron 中使用独立目录连续启动两次。默认回放暂停 12.135 秒，页面请求数为 0，实验子 JVM 数为 0，应用进程树的累计 CPU 时间约 0.07 秒。第一次写入中文笔记后立即关闭，第二次打开核对了原标签、主题、收藏与笔记。随后启动慢任务并在运行期间关闭，确认实验进程退出、工作目录清空。这里的 CPU 数据仅描述这一段观测窗口。

### 资源限制与恢复

[云端三轮原始数据](docs/verification/concurrency-linux.json)由 `node scripts/stress.mjs --rounds=3 --matrix` 产生，包含 201 次请求、195 次受限子 JVM 启动、195 次清理、6,487 条事件及 612 条采样，耗时约 234 秒。以下结果均满足测试断言。

| 结果 | 次数 | 预期 |
| --- | ---: | --- |
| completed | 183 | 正常执行，包括受控 OOM 与栈溢出恢复、死锁解除及 66 组线程池参数 |
| busy | 3 | 重叠请求被拦截 |
| cancelled | 3 | 主动停止，随后能再次运行 |
| invalid | 3 | 禁止注入额外工作线程参数 |
| failed | 9 | 每轮各一次超出线程预算、直接移交配合丢弃最老任务、预计耗时超预算。均在实验事件产生前终止 |

三种队列、四种拒绝策略、三种核心线程数、两种核心超时选项交叉测试，剔除直接移交与丢弃最老任务的无效组合。每组 16 个任务。检查结束时的守恒关系、队列容量与拒绝处理语义。实际时间和调度顺序允许变化。详见[并发报告](docs/concurrency.md)。

## Windows 原生验证

[首次完整通过的工作流](https://github.com/AsyncEchoX/JavaLab/actions/runs/52043900468)使用提交 `0f780b6`。Windows Server 2025 x64 托管机与 Linux 各通过当时的 122 项 JUnit。Windows 使用随包 Temurin 21.0.13.1+2-LTS 和 Electron 45.8.2。测试清除系统 Java 查找路径，在含中文和空格的目录中静默安装或完整解压后运行。

| 实际启动 | 离线回放、CAS、SQLite、源码 | javac、javap 与整数推演 | G1 日志行 | JFR 展示行 |
| --- | --- | ---: | ---: | ---: |
| 安装版 | 通过 | 42 | 29 | 100 |
| 便携版 | 通过 | 42 | 35 | 100 |

[早期失败记录](https://github.com/AsyncEchoX/JavaLab/actions/runs/52042302000)暴露出 Windows JDK 启动器加载非系统代码页路径中的 DLL 失败。修复后，[原生路径复测](https://github.com/AsyncEchoX/JavaLab/actions/runs/52043900468/job/160918822101)在同一组文件上确认直接启动退出码为 2、兼容路径退出码为 0，且 java.dll 摘要一致。之后又增加了服务退出、笔记提交及窗口缩放测试。请以对应版本的构建报告为准。

## 如何核查

- [工作流](.github/workflows/desktop.yml)在 Linux 重新录制真实事件，Windows 仅使用本次录制。自动验证每份 JSON 的提交、状态、事件数及 SHA-256，并用同次产物构建安装版和便携版。
- 下载 `JavaLab-Windows-x64` 可取齐六个文件。`JavaLab-Linux-tests` 与 `JavaLab-Windows-tests` 保留测试结果和截图。实际录制时间、JVM 补丁、提交与参数以文件内记录为准。
- 在独立 Linux Runner 上重新下载六项交付文件，[核验脚本](scripts/audit-package.py)检查归档 CRC、校验和、PE 架构、内置工具、源码包与 Git 提交。独立回放包、便携包与源码包的回放文件必须逐字节相同。
- Windows 托管机与 Windows 11 个人电脑的显示、签名信任、杀毒和组策略可能不同。没有使用个人设备运行测试。GC 选择、递归深度、等待时间、吞吐量和采样数不能直接从云端推断本机结果。[使用边界](KNOWN_ISSUES.md)
