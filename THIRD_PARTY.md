# JavaLab 第三方组件说明

安装包和便携包附带以下组件。各组件继续适用其各自的许可与版权声明。

- Eclipse Temurin OpenJDK 21 x64 随程序提供。运行时及工具为上游二进制文件，省略开发打包所用的 jmods、示例及手册。版本记录在 `resources/runtime/release`，模块许可及第三方声明保留在 `resources/runtime/legal`，Java 源码在 `resources/runtime/lib/src.zip`。OpenJDK 采用 GPL v2 并对指定文件附带 Classpath Exception。完整对应源代码可按运行环境的版本标签从 [OpenJDK 21u](https://github.com/openjdk/jdk21u/releases) 及 [Temurin 21](https://github.com/adoptium/temurin21-binaries/releases) 获取，构建脚本见 [Temurin Build](https://github.com/adoptium/temurin-build)。
- Electron 与 Chromium 的版权及许可随应用保留在安装目录的 LICENSE 文件中。发行版所用 Electron 版本可在同一构建的 TEST_REPORT.md 查看。
- React、React DOM、Scheduler、Lucide、Monaco Editor、VS Code Diff、Marked、DOMPurify、Apache ECharts、ZRender、tslib、fflate 等前端组件的许可和声明汇总在 `resources/runtime/JavaLab-Third-Party-Notices.txt`。Monaco 的第三方清单包含其内部组件。
- 服务和实验进程使用 Spring Boot、Spring Framework、Tomcat、Jackson、Xerial SQLite JDBC、Micrometer、Jakarta Annotations、SLF4J、Logback、Log4j API、SnakeYAML、ASM 及 OpenJDK JOL。各库以原版 JAR 存放在 `resources/server/lib` 与 `resources/worker/lib`，可检查文件名与 META-INF 下的声明。SQLite 引擎在公共领域。JOL 采用 GPL v2 加 Classpath Exception，源码见 [JOL](https://github.com/openjdk/jol)。[Logback](https://github.com/qos-ch/logback) 的上游提供 EPL v1.0 或 LGPL v2.1，SLF4J 采用 MIT，ASM 采用 BSD 3-Clause。
- 源码包中的 Gradle Wrapper 采用 [Apache License 2.0](https://github.com/gradle/gradle/blob/v8.14.3/LICENSE)。构建及测试工具以 package-lock.json 和 Gradle 构建文件为准。

教学示例由项目编写。源码对照采用 OpenJDK 21 GA 标签 jdk-21+35 或随附运行环境的源码，界面分别标明版本。Java、OpenJDK 和其他项目名称、商标归各自所有者。
