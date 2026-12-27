# 集合实验操作与观测边界

## 第一次上手

先打开 **HashMap 哈希定位** 的云端回放。默认哈希值 65541 写成十六进制是 `0x00010005`。展开「哈希试算」，点击第 16 位，把这位从 1 改为 0。保持表长 16，观察试算结果从 4 变成 5。下方原始快照中的键仍在 4 号桶。切换步骤后，试算会恢复到新快照的参数。

切到本机轻量实测，把初始容量设为 1。第一次 `put` 返回时表长已经是 2，插入空键后变为 4。对照 [resize](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/HashMap.java#L683) 和 [putVal](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/HashMap.java#L631) 可以解释这一步。首次分配长度 1，对应的负载阈值取整为 0，写入一条映射就超过了阈值。同一次方法调用中发生的两次分配由源码推导，实际快照只展示方法返回后的结果。

接着看 **HashMap 扩容与分桶**。在第 6 条映射写入后暂停，1、9、17 位于同一条链。先预测三者去向，再前进一步。第 7 条映射触发扩容，只有 9 的新增判断位非零。点选 1 号和 9 号桶，核对新链。

最后打开 **HashMap 树化与退化**。树图中的实线表示父子关系，底部的 `next` 串表示同一桶内的遍历顺序。点选节点可查看颜色、父子节点和从根到所选节点的黑节点数。键盘 Tab 可以移动焦点，Enter 或空格确认选择。

## 一次可复验的反例

所有键都返回 1，并通过 `Comparable` 以编号建立全序。先按编号从小到大放入 12 个不同的键，再逐个删除 11 个。切换到本机轻量实测后，可以改变初始容量及删除方向。下表是云端 Temurin 21.0.13.1+2 的观察结果，数字表示发生该事件时表内的键数。

| 初始容量 | 首次树化 | 升序删除时退回链表 | 降序删除时退回链表 |
| ---: | ---: | ---: | ---: |
| 16 | 11 | 6 | 3 |
| 32 | 10 | 6 | 3 |
| 64 | 9 | 6 | 3 |

- [putVal 的链尾判断](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/HashMap.java#L646)在已有 8 个链表节点时追加第 9 个不同键，触发树化尝试。
- [treeifyBin](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/HashMap.java#L761) 在原表长度小于 64 时优先扩容。因而从 16 开始会经历 16 → 32 → 64。
- [removeTreeNode](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/HashMap.java#L2189) 在本实验的普通删除路径上检查树形。不同的删除顺序改变了这棵树。
- [TreeNode.split](https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/java/util/HashMap.java#L2324) 在扩容拆分时，才按每一侧的节点数与 `UNTREEIFY_THRESHOLD` 比较。

这些数量取决于键、操作顺序和实现版本，不能推成所有 Java 程序都适用的阈值。

## 能直接读到什么

| 专题 | 可调输入 | 取样与推导 |
| --- | --- | --- |
| ArrayList | 追加 1–24 次 | 读 `elementData`，对照 size、槽数、尾删和主动收缩。 |
| LinkedList | 位置 0–3 | 沿 first、next 读取节点，同时读 prev。 |
| HashMap 定位 | 有符号 32 位哈希和容量 1–64 | 在写入后扫描真实 table，校验每个实际桶号与节点 hash 的关系。扰动和掩码为公式推导。 |
| HashMap 冲突 | 2–8 个同哈希键 | 每次请求创建新键，其 equals 记录真正比较的键。 |
| HashMap 扩容 | 初始容量 4–16 | 扩容前按新增判断位预测，扩容后从真实桶读取分组。 |
| HashMap 树化 | 初始容量 16–64、删除方向 | 从节点运行时类型、parent、left、right、red 与 next 还原结构。 |
| LinkedHashMap | 访问原下标 0–3 | 沿 head、before、after 读取顺序，采样不会额外调用 get。 |
| LRU | 保留 1–5 个键 | 从 `removeEldestEntry` 回调捕获实际被淘汰的键，操作完成后读取访问链。 |
| ConcurrentHashMap | 每线程 2–16 轮 | 两个线程竞争调用 merge，每轮屏障到齐后读取两个返回值与真实桶。较小返回值对应先对键 K 生效的累加。 |
| PriorityQueue | 插入 -99 到 99 的整数 | 读取 queue 数组，比较器记录实际比较的数对。二叉树由数组下标推导。 |
| TreeMap | 键 0–99 | 从真实 root、left、right、color 还原树，中序排列用于绘制坐标。 |
| ArrayDeque | 首部移除 1–4 次 | 读 elements、head、tail，按环形下标推导逻辑顺序。 |

结构快照在方法返回后取得。两帧间的移动只帮助追踪节点，不代表采集到了旋转、重新着色、分配、加锁或 CAS 的每个内部瞬态。比较器、键及屏障的观测开销会改变时序，不应用于性能基准。模拟帧由教学代码单独构造，不能作为 JVM 行为的证据。

## 实现与复核

集合工作负载位于 [CollectionsLab](../worker/src/main/java/lab/worker/CollectionsLab.java) 和 [CollectionHashLab](../worker/src/main/java/lab/worker/CollectionHashLab.java)。[CollectionSnapshots](../worker/src/main/java/lab/worker/CollectionSnapshots.java) 只读固定示例的内部字段，先复制为独立记录再返回。子 JVM 及专用测试 JVM 需要开放 `java.base/java.util` 和 `java.base/java.util.concurrent` 给未命名模块。读取失败会显式报错。

[课件与模拟](../ui/src/lessons/collections.ts) 提供 12 个带中文行解释的独立 Java 示例。示例省略了事件输出等平台逻辑。输入参数只替换对应的整数声明，保持事件行号稳定。[图形组件](../ui/src/views/CollectionsView.tsx) 使用同一份快照格式显示回放、轻量实测和教学模型。

云端完整依赖安装后运行以下命令。

```bash
./gradlew :worker:installDist :worker:test --tests lab.worker.CollectionsLabTest
npx --no-install vitest run test/collections.test.ts test/collectionViews.test.ts
node scripts/verify-lessons.mjs --group collections
```

本轮 Linux 云端 JUnit 25 项和 Vitest 34 项通过。12 个默认示例与 24 个边界参数变体均通过编译。12 个默认示例也单独在限堆 128 MiB 的子 JVM 中运行过。回放共 121 个集合事件，模拟共 64 步。更多来源位置见[实验覆盖表](../EXPERIMENT_COVERAGE.md)。

另通过 Spring Boot 的 WebSocket 接口串行运行了 28 组集合参数，包括每个专题的两组边界输入和 4 组额外的树化对照。每次结束后都检查了子进程的运行目录，未发现残留。共得到 340 个额外事件，逐帧检查了图形组件。随应用分发的默认回放不包含这些测试数据。

外部回放需通过[集合结构校验](../ui/src/lessons/collectionModel.ts)。校验覆盖桶号与哈希公式、单个快照内的树形与颜色、数组占用范围及首尾指针等约束。校验通过不能证明文件的来源或实验环境声明真实。逐个替换每一帧的快照类型后，导入器拒绝了全部 121 个测试副本。

云端 Chromium 对 620×400、410×290 和 328×230 三种图形区域逐帧检查了回放和模拟。另选 288 至 620 像素间的 11 种面板宽度，以 11、13、16 像素三档基础字号抽查哈希试算与集合图形，未见横向溢出。较窄或较矮的面板允许纵向滚动。桌面原生启动结果、操作系统差异和安装包验收应以[总测试报告](../TEST_REPORT.md)为准。
