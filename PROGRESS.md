# JavaLab 阶段记录

开发分支为 `dev/javalab-20261227`。按阶段提交，主分支合入通过 Pull Request 审查。每次开发分支推送触发 [JavaLab Desktop](https://github.com/AsyncEchoX/JavaLab/actions/workflows/desktop.yml)。

| 阶段 | 已完成的工作 | 复核入口 |
| --- | --- | --- |
| 工程与隔离 | Gradle Wrapper、Java 21 子进程、Spring Boot、回环 WebSocket、SQLite、JMX、GC 日志、受限执行和父进程退出处理 | [架构](ARCHITECTURE.md) |
| 七个重点实验 | 线程池事件与任务路径、AQS 独占与共享队列、CAS、线程状态、递归栈、GC Roots、HashMap 哈希位与桶 | [实操指引](README.md#建议先做这七个实验) |
| 教学扩展 | 线程池和 24 项并发、25 项 JVM、12 项集合，含 Java 示例、逐行解释、变量和线程观察、结论、问答、误区与源码出处 | [62 项核验表](EXPERIMENT_COVERAGE.md) |
| 离线交付 | 59 个实测专题的 63 份记录，含五种线程池场景。三个经典 GC 算法单列为模拟。可回退、定位、倍速播放、导入回放和导出 HTML 报告 | [回放索引](recordings/index.json) |
| 桌面与诊断 | Electron、React、Monaco、SVG 和 ECharts，内置编译器和 JDK 源码，支持深浅色、多标签、笔记、收藏、布局与窗口恢复 | [操作说明](README.md#操作与数据) |
| 跨平台构建 | Linux 构建 UI、压力测试、截图和实测录制。Windows 安装并启动两种发行包，核查工具链、回放、数据库和 JFR | [Windows 首次完整验证](https://github.com/AsyncEchoX/JavaLab/actions/runs/52043900468) |
| 可靠性 | 修正中文目录 JDK 启动、AQS 补丁行号、GC 文件清理、窗口缩放、关闭时笔记写入等。扩展 66 组线程池参数检查 | [两种原生包的退出与保存验证](https://github.com/AsyncEchoX/JavaLab/actions/runs/52045462451) |
| 回放与交付核验 | 按原始时间统一计时，缺失 CPU 采样留空。自动遍历全部播放帧，再从独立构建机核查下载包 | [实测与边界](TEST_REPORT.md) |

## 交付与复查

- 仓库保留云端录制样本、真实截图和三轮压力明细。Linux Runner 每次重新录制，发行包中的回放会保留本次构建的环境与提交。
- Windows Runner 将六个文件作为同一个 Artifact 上传。版本标签构建通过后，发布任务逐个验证 SHA-256 并在 [GitHub Releases](https://github.com/AsyncEchoX/JavaLab/releases) 提供单独下载。
- 发行包针对 Windows 11 x64。当前 Windows 实测来自托管 Runner。签名、实机环境与教学模型的范围见[已知问题](KNOWN_ISSUES.md)。
