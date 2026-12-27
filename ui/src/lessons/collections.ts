import type { Lesson, Variables } from '../types'
import { spreadHash, tableIndex } from './collectionModel'
import type { ArrayView, Bucket, CollectionView, HashView, LinkView, TreeNode, TreeView } from './collectionModel'

type Option = { key: string; label: string; min: number; max: number; initial: number }
export const collectionOptions: Record<string, Option[]> = {
  arraylist: [{ key: 'count', label: '追加次数', min: 1, max: 24, initial: 16 }],
  linkedlist: [{ key: 'index', label: '插入位置', min: 0, max: 3, initial: 1 }],
  hashmap: [
    { key: 'hash', label: '原始哈希', min: -2147483648, max: 2147483647, initial: 65541 },
    { key: 'capacity', label: '初始容量', min: 1, max: 64, initial: 16 },
  ],
  'hashmap-collision': [{ key: 'count', label: '冲突键数', min: 2, max: 8, initial: 4 }],
  'hashmap-resize': [{ key: 'capacity', label: '初始容量', min: 4, max: 16, initial: 8 }],
  'hashmap-tree': [
    { key: 'capacity', label: '初始容量', min: 16, max: 64, initial: 64 },
    { key: 'descending', label: '逆序删除（1 是，0 否）', min: 0, max: 1, initial: 1 },
  ],
  linkedhashmap: [{ key: 'index', label: '访问下标', min: 0, max: 3, initial: 1 }],
  lru: [{ key: 'limit', label: '容量上限', min: 1, max: 5, initial: 3 }],
  concurrenthashmap: [{ key: 'count', label: '每线程累加次数', min: 2, max: 16, initial: 4 }],
  priorityqueue: [{ key: 'value', label: '插入值', min: -99, max: 99, initial: 2 }],
  treemap: [{ key: 'key', label: '插入键', min: 0, max: 99, initial: 7 }],
  arraydeque: [{ key: 'count', label: '首部移除次数', min: 1, max: 4, initial: 3 }],
}

// Only validated integer declarations may change. Keep source lines aligned with recorded events.
export function configuredCollectionSource(lesson: Lesson, options: Variables): string {
  const fields = collectionOptions[lesson.id]
  if (!Array.isArray(fields)) return lesson.source
  const lines = lesson.source.split('\n')
  for (const { key, min, max, initial } of fields) {
    const value = options[key]
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max || value === initial) continue
    const before = 'int ' + key + ' = ' + initial + ';'
    const index = lines.findIndex(line => line.trimStart().startsWith(before))
    if (index < 0) continue
    const explanation = key === 'hash'
      ? '原始哈希的十六进制为 0x' + (value >>> 0).toString(16).toUpperCase().padStart(8, '0')
      : lines[index].split('//')[1].trim()
    lines[index] = '        int ' + key + ' = ' + value + '; // ' + explanation
  }
  return lines.join('\n')
}

// These helpers build explicitly scripted teaching examples only. Real observations always come from Java.
function step(line: number, message: string, vars: Variables, view: CollectionView) {
  return { line, message, vars, view, actor: '教学模型' }
}
function sequence(size: number) {
  return Array.from({ length: size }, (_, i) => i + 1)
}
function array(operation: string, size: number, length: number): ArrayView {
  const slots = Array.from({ length }, (_, i) => i < size ? String(i + 1) : '')
  return { type: 'array', operation, slots, size, head: -1, tail: -1, comparisons: [] }
}
function heap(operation: string, values: number[], comparisons: string[]): ArrayView {
  const slots = Array.from({ length: 11 }, (_, i) => i < values.length ? String(values[i]) : '')
  return { type: 'heap', operation, slots, size: values.length, head: -1, tail: -1, comparisons }
}
function ring(operation: string, head: number, order: string, length = 5): ArrayView {
  const slots = Array.from({ length }, () => '')
  Array.from(order).forEach((v, i) => { slots[(head + i) % length] = v })
  const tail = (head + order.length) % length
  return { type: 'deque', operation, slots, size: order.length, head, tail, comparisons: [] }
}
function links(operation: string, order: string, focus = '', removed = '', values?: Record<string, number>): LinkView {
  const nodes = Array.from(order, (id, i) => ({
    id, value: values ? String(values[id] ?? id.charCodeAt(0) - 64) : '',
    prev: order[i - 1] ?? '', next: order[i + 1] ?? '',
  }))
  return { type: values ? 'order' : 'linked', operation, nodes, focus, removed }
}
function bin(index: number, ...entries: [string | number, number][]): Bucket {
  const nodes = entries.map(([id, value]) => ({ id: String(id), value: String(value), left: '', right: '', red: false }))
  return { index, nodes, root: '' }
}
function hash(operation: string, capacity: number, raw: number, focus: string, buckets: Bucket[],
  probes: string[] = [], concurrent = false): HashView {
  const spread = spreadHash(raw, concurrent)
  return {
    type: concurrent ? 'concurrent' : 'hash', operation, capacity, raw, spread, focus, buckets, probes,
    index: tableIndex(spread, capacity), threshold: capacity === 0 ? 16 : Math.floor(capacity * 0.75),
  }
}
function collision(operation: string, keys: number[], focus: number, probes: number[], replace = false) {
  const bucket = bin(5, ...keys.map((k): [string, number] => ['K' + k, replace && k === 2 ? 99 : k]))
  return hash(operation, 16, 5, 'K' + focus, [bucket], probes.map(k => 'K' + k))
}
type Branch = [key: number, color: 'R' | 'B', left?: number, right?: number]
function branches(entries: Branch[], prefix = '', values: Record<number, number> = {}): TreeNode[] {
  return entries.map(([key, color, left, right]) => ({
    id: prefix + key, value: String(values[key] ?? key), red: color === 'R',
    left: left === undefined ? '' : prefix + left, right: right === undefined ? '' : prefix + right,
  }))
}
function tree(operation: string, root: number, focus: number, entries: Branch[], values?: Record<number, number>): TreeView {
  return { type: 'tree', operation, nodes: branches(entries, '', values), root: String(root), focus: String(focus) }
}
function treeBin(operation: string, focus: number, order: number[], entries?: Branch[]) {
  const bucket = entries ? { index: 1, root: 'K' + entries[0][0], nodes: branches(entries, 'K') }
    : bin(1, ...order.map((k): [string, number] => ['K' + k, k]))
  return hash(operation, 64, 1, 'K' + focus, [bucket])
}
function concurrent(value: number) {
  return hash('merge("K", 1, Integer::sum) × 2', 16, 75, 'K', [bin(11, ['K', value])], [], true)
}

export const collectionsLessons: Lesson[] = [
  {
    id: 'arraylist', group: 'collections', title: 'ArrayList 扩容',
    summary: '连续追加 16 次，再删除和收缩。盯住第 1、11、16 次追加，比较元素数量和底层数组长度。',
    reference: { path: 'java/util/ArrayList.java', symbol: 'grow(int)', line: 231 },
    source: `import java.util.ArrayList; // 导入可变长顺序表
class Demo { // 用一个类容纳演示入口
    public static void main(String[] args) { // 从这里开始执行
        int count = 16; // 设定追加次数，默认跨过两个扩容边界
        var list = new ArrayList<Integer>(); // 无参构造复用空数组，初始 size 为 0
        for (int i = 1; i <= count; i++) { // 依次写入 1 到 count
            list.add(i); // 槽位不足时先扩容，再把整数放到末尾
        }
        list.removeLast(); // JDK 21 的尾删会清空原槽位，保留数组
        list.trimToSize(); // 主动把底层数组缩到当前 size
        System.out.println(list); // 打印逻辑元素，不能从这里直接读出容量
    }
}`,
    steps: [
      step(5, '无参构造后，共享空数组还没有元素槽。', { size: 0, capacity: 0 }, array('new ArrayList<>()', 0, 0)),
      step(7, '第一次写入，请求 1 个位置，默认路径分配 10 个槽。', { size: 1, capacity: 10 }, array('add(1)', 1, 10)),
      step(7, '省略中间追加。第 10 个元素写入最后一个空槽。', { size: 10, capacity: 10 }, array('add(10)', 10, 10)),
      step(7, '第 11 个元素无处安放，按首选增量 10 >> 1 扩到 15。', { size: 11, capacity: 15 }, array('add(11)', 11, 15)),
      step(7, '追加到第 16 个元素，15 + (15 >> 1) 得到 22。', { size: 16, capacity: 22 }, array('add(16)', 16, 22)),
      step(9, '尾删只减少 size，数组没有缩小。', { size: 15, capacity: 22 }, array('removeLast()', 15, 22)),
      step(10, '主动收缩，数组长度与 size 相同。', { size: 15, capacity: 15 }, array('trimToSize()', 15, 15)),
    ],
    conclusion: '在 OpenJDK 21 的这条追加路径上，数组长度依次是 0、10、15、22。通常首选增加旧长度的一半，还要满足最小需求和数组长度上限。',
    questions: [
      ['为什么一次 add 有时很慢？', '普通尾部写入只修改一个位置。扩容时还需分配新数组并复制已有引用，单次可能是 O(n)，多次追加的均摊成本为 O(1)。'],
      ['new ArrayList<>(0) 的首次追加也分配 10 个槽吗？', '不会。显式容量 0 使用另一份空数组，首次追加按实际需求增长到 1。'],
      ['知道即将插入的数量时怎么减少复制？', '构造时给出预计容量，或提前调用 ensureCapacity。预留容量不会增加 size。'],
    ],
    pitfalls: ['size 统计逻辑元素个数，无法直接表示底层数组长度。', '每次删除后都 trimToSize 可能造成频繁复制，紧接着再插入还会重新扩容。'],
  },
  {
    id: 'linkedlist', group: 'collections', title: 'LinkedList 节点操作',
    summary: '在 A、B、C 之间插入 X，摘掉 B，再操作两端。逐步核对每个节点的 prev 和 next。',
    reference: { path: 'java/util/LinkedList.java', symbol: 'linkBefore(E, Node) · unlink(Node)', line: 166 },
    source: `import java.util.*; // 使用 LinkedList 和 List.of
class Demo { // 链表实验入口类
    public static void main(String[] args) { // 运行一次插入与删除
        int index = 1; // 插入下标允许从 0 到原长度 3
        var list = new LinkedList<>(List.of("A", "B", "C")); // 按顺序创建三个互相连接的节点
        list.add(index, "X"); // 非尾插要先找到该位置的原节点，再把 X 放在它前面
        list.remove("B"); // 从头寻找第一个值为 B 的节点并断开链接
        list.addFirst("H"); // 更新 first 指向新节点 H
        list.removeLast(); // 摘下尾节点并更新 last
        System.out.println(list); // 沿 next 从头到尾查看结果
    }
}`,
    steps: [
      step(5, '先找头尾，A.prev 和 C.next 都为空。', { first: 'A', last: 'C', size: 3 }, links('new LinkedList<>(…)', 'ABC')),
      step(6, '在下标 1 插入 X，A.next 与 B.prev 同时指向 X。', { first: 'A', last: 'C', size: 4 }, links('add(1, "X")', 'AXBC', 'X')),
      step(7, '摘下 B，X 和 C 成为直接邻居。', { first: 'A', last: 'C', size: 3 }, links('remove("B")', 'AXC', '', 'B')),
      step(8, 'H 接到 A 的左侧，成为新首节点。', { first: 'H', last: 'C', size: 4 }, links('addFirst("H")', 'HAXC', 'H')),
      step(9, '移除 C 后，X 的 next 为空。', { first: 'H', last: 'X', size: 3 }, links('removeLast()', 'HAX', '', 'C')),
    ],
    conclusion: '双向链表可以从最近的一端定位。已持有节点时，修改周围几个引用就能完成摘链或插入。按下标查找仍需逐个经过节点。',
    questions: [
      ['为什么按下标插入不一定比 ArrayList 快？', 'LinkedList 需要先找到目标节点，最坏要走 O(n) 步。ArrayList 搬移连续引用时可使用批量复制。'],
      ['unlink 为什么清除被摘节点的 item 和链接？', '断开引用可以避免仍被迭代器等对象持有的旧节点继续关联元素及其邻居，有利于回收。'],
      ['能在遍历时直接用 list.remove 删除吗？', '普通迭代器可能在后续检查时抛出 ConcurrentModificationException。遍历时按迭代器的约定调用 remove。'],
    ],
    pitfalls: ['remove(1) 对 List<Integer> 表示按下标删除。按值删除应传入 Integer.valueOf(1)。', '头插和尾删是常数时间，随机访问中间位置没有这个保证。'],
  },
  {
    id: 'hashmap', group: 'collections', title: 'HashMap 哈希定位',
    summary: '从一个 32 位哈希值推到实际桶号。尝试更改高 16 位，观察为什么低位也会跟着变。',
    reference: { path: 'java/util/HashMap.java', symbol: 'hash(Object) · putVal', line: 336 },
    source: `import java.util.HashMap; // 使用 JDK 的散列表
class Demo { // 将可控哈希键与演示放在一起
    record Key(int raw) { // 相同 raw 的两个记录按值相等
        public int hashCode() { return raw; } // 直接指定原始 32 位哈希值
    }
    public static void main(String[] args) { // 运行定位、查找与覆盖
        int hash = 65541; // 十六进制 0x00010005，高低各有非零位
        int capacity = 16; // 初始容量请求，实际桶数取适合的 2 的幂
        var map = new HashMap<Key, Integer>(capacity); // 暂存首次分配目标，尚未分配桶
        map.put(new Key(hash), 10); // 按 h ^ (h >>> 16) 扰动，再用 n - 1 取低位
        int found = map.get(new Key(hash)); // 用另一个等价对象查找同一条记录
        int old = map.put(new Key(hash), 20); // 覆盖旧值并取回 10
        map.put(null, 0); // HashMap 单独处理空键，其扰动值为 0
        System.out.println(found + " / " + old + " / " + map.size()); // 输出命中值、旧值和条目数
    }
}`,
    steps: [
      step(9, '先保存目标长度 16。此时 table 为空，无法读取桶。', { size: 0, threshold: 16 }, hash('new HashMap<>(16)', 0, 65541, 'K', [])),
      step(10, '65541 无符号右移 16 位得到 1。异或得到 65540，再与 15 按位与，桶号为 4。', { size: 1, hash: 65540, index: 4 }, hash('put(K, 10)', 16, 65541, 'K', [bin(4, ['K', 10])])),
      step(11, '新建了另一个等价键，命中 4 号桶的原记录。', { size: 1, found: 10, index: 4 }, hash('get(K) → 10', 16, 65541, 'K', [bin(4, ['K', 10])], ['K'])),
      step(12, '覆盖键对应的值，size 保持为 1。', { size: 1, old: 10, value: 20 }, hash('put(K, 20)', 16, 65541, 'K', [bin(4, ['K', 20])], ['K'])),
      step(13, 'null 键直接使用扰动值 0，写入 0 号桶。', { size: 2, hash: 0, index: 0 }, hash('put(null, 0)', 16, 0, 'null', [bin(0, ['null', 0]), bin(4, ['K', 20])])),
    ],
    conclusion: '非空键先做 h ^ (h >>> 16)，让高位信息影响低位。桶数 n 为 2 的幂，用 (n - 1) & hash 定位桶，再匹配完整哈希与键。桶号相同仍可能对应多个不同键。',
    questions: [
      ['容量为什么常用 2 的幂？', 'n - 1 的低位全为 1，可以直接提取低位。扩容翻倍时只多看一位，就能决定节点留在原桶还是移到原桶号加旧容量的位置。'],
      ['只覆盖 equals，不覆盖 hashCode 会怎样？', '相等的对象可能得到不同哈希值，查找时可能连原桶都到不了。相等对象必须具有相同的 hashCode。'],
      ['可变对象作为键有什么风险？', '修改参与 hashCode 或 equals 的字段后，原节点仍保留插入时的哈希值。即使用原对象查找也可能失败。'],
    ],
    pitfalls: ['无符号右移 >>> 会在高位补 0。负数用 >> 会得到不同的高位。', '空键可以和其他键同在 0 号桶，0 号桶并未专门保留给 null。'],
  },
  {
    id: 'hashmap-collision', group: 'collections', title: 'HashMap 冲突与查找',
    summary: '让所有键返回 5，用键自身记录每次 equals 比较。比较查链尾、查不存在的键和覆盖旧值的路径。',
    reference: { path: 'java/util/HashMap.java', symbol: 'putVal · getNode', line: 631 },
    source: `import java.util.*; // 使用哈希表及比较日志
class Demo { // 把冲突键的行为暴露出来
    static final class Key { // 身份由 id 决定
        final int id; // 各个键的逻辑编号
        final List<String> probes = new ArrayList<>(); // 每个请求键单独记录比较对象
        Key(int id) { this.id = id; } // 新请求使用新对象，避免引用相同而跳过 equals
        public int hashCode() { return 5; } // 故意使全部键发生哈希冲突
        public boolean equals(Object other) { // HashMap 会用请求键比较已有键
            if (!(other instanceof Key key)) return false; // 排除空值和其他类型
            probes.add("K" + key.id); // 记录实际进入 equals 的次序
            return id == key.id; // 日志不参与相等性判断
        }
    }
    public static void main(String[] args) { // 开始实验
        int count = 4; // 让冲突键数保持在链表阶段
        var map = new HashMap<Key, Integer>(16); // 首次分配 16 个桶
        for (int i = 1; i <= count; i++) { // 构造互不相等的键
            map.put(new Key(i), i); // 比较同哈希节点，没有命中就接到链尾
        }
        Key last = new Key(count); // 构造与链尾等价的请求键
        int hit = map.get(last); // 命中前需要走完整条链
        Key missing = new Key(0); // 构造表中不存在的键
        Integer miss = map.get(missing); // 未命中时返回 null，保留包装类型
        map.put(new Key(2), 99); // 找到 K2 后覆盖其值
        map.remove(new Key(1)); // 删除首个节点，桶入口指向后继
        System.out.println(hit + " / " + miss + " / " + last.probes); // 对照命中和未命中
    }
}`,
    steps: [
      step(18, 'K1 进入空桶，无须执行 equals。', { size: 1, equals: 0 }, collision('put(K1, 1)', [1], 1, [])),
      step(18, 'K2 的哈希虽然相同，编号不同，保留两个键。', { size: 2, equals: 1 }, collision('put(K2, 2)', [1, 2], 2, [1])),
      step(21, '继续写入 K3、K4。新键查找 K4 时依次比较四个已有节点。', { size: 4, equals: 4, hit: 4 }, collision('get(K4) → 4', sequence(4), 4, sequence(4))),
      step(23, 'K0 不存在，逐一比较后返回 null。', { size: 4, equals: 4, miss: 'null' }, collision('get(K0) → null', sequence(4), 0, sequence(4))),
      step(24, '遇到第二个节点就命中，覆盖其值后停止。', { size: 4, equals: 2 }, collision('put(K2, 99)', sequence(4), 2, [1, 2], true)),
      step(25, '移除 K1 后 K2 变为桶入口。', { size: 3, equals: 1 }, collision('remove(K1)', [2, 3, 4], 1, [1], true)),
    ],
    conclusion: '冲突只表示几个键竞争同一个桶。在链表路径中，先匹配完整哈希，再判断引用相同或 equals 相等。这里每次传入新键，所以能看到 equals 的调用顺序。',
    questions: [
      ['同一个桶里的节点一定都调用 equals 吗？', '不会。哈希值不同就直接跳过。引用相同也能短路命中。本实验故意让完整哈希一致并使用不同对象。'],
      ['链表查询最坏需要多久？', '需要逐个检查该桶的 k 个节点，最坏 O(k)。本实验最多放入 8 个冲突键，避免走树化路径。'],
      ['get 返回 null 一定表示键不存在吗？', 'HashMap 允许 null 值，可以用 containsKey 区分键缺失和键映射到 null。'],
    ],
    pitfalls: ['哈希值相同并不要求 equals 返回 true。', '这种有日志副作用的 equals 只用于观察。生产代码应保持相等性判断简单、稳定。'],
  },
  {
    id: 'hashmap-resize', group: 'collections', title: 'HashMap 扩容与分桶',
    summary: '本例初始容量设为 8 时，1、9、17 会进入同一桶。根据旧容量对应的那一位，预测扩容时哪个键会迁走。',
    reference: { path: 'java/util/HashMap.java', symbol: 'resize()', line: 683 },
    source: `import java.util.HashMap; // 使用整数键直接观察低位
class Demo { // 单独观察负载触发的扩容
    public static void main(String[] args) { // 启动演示
        int capacity = 8; // 在 4 到 16 之间试验不同的初始请求
        var map = new HashMap<Integer, Integer>(capacity); // 使用默认负载因子 0.75
        map.put(1, 1); // 首次插入分配桶，1 落在 1 号桶
        int n = Integer.highestOneBit(capacity - 1) << 1; // 对本实验范围算出初次分配长度
        map.put(n + 1, 2); // 与 1 的低位相同，新增判断位为 1
        map.put(2 * n + 1, 3); // 仍与 1 冲突，但新增判断位为 0
        for (int k = 2; map.size() <= n * 3 / 4; k++) { // 补充不同键直到越过旧阈值
            map.put(k, k); // 新映射使 size 大于 threshold 时触发扩容
        }
        System.out.println(map.size()); // 表长为 8 时，第 7 条映射触发扩容
    }
}`,
    steps: [
      step(6, '首次分配长度 8，1 号桶装入键 1。', { capacity: 8, threshold: 6, size: 1 }, hash('put(1, 1)', 8, 1, '1', [bin(1, [1, 1])])),
      step(8, '9 和 1 的低 3 位都是 001，因此落在同一个桶。', { capacity: 8, size: 2 }, hash('put(9, 2)', 8, 9, '9', [bin(1, [1, 1], [9, 2])])),
      step(9, '键 17 也落在 1 号桶，排在 9 后面。', { capacity: 8, size: 3 }, hash('put(17, 3)', 8, 17, '17', [bin(1, [1, 1], [9, 2], [17, 3])])),
      step(11, '继续加入 2、3、4，刚好达到 6，暂时保留旧表。', { capacity: 8, threshold: 6, size: 6 }, hash('put(4, 4)', 8, 4, '4', [bin(1, [1, 1], [9, 2], [17, 3]), bin(2, [2, 2]), bin(3, [3, 3]), bin(4, [4, 4])])),
      step(11, '第 7 条映射触发翻倍。只有 9 & 8 非零，键 9 迁至 9 号桶。', { oldCapacity: 8, capacity: 16, threshold: 12, size: 7 }, hash('put(5, 5)', 16, 5, '5', [bin(1, [1, 1], [17, 3]), bin(2, [2, 2]), bin(3, [3, 3]), bin(4, [4, 4]), bin(5, [5, 5]), bin(9, [9, 2])])),
    ],
    conclusion: '翻倍后多出一位掩码。链表中 (hash & oldCapacity) 为 0 的节点留在原桶，其余移动到原下标加旧容量的桶。两组分别保留原来的相对顺序。',
    questions: [
      ['扩容需要重新调用每个键的 hashCode 吗？', '这条路径读取节点中已保存的扰动哈希。通过新增的那一位判断迁移方向，无须重新调用用户的 hashCode。'],
      ['本例表长为 8 时，插入第 6 条为何还没有扩容？', '默认负载因子为 0.75，表长为 8 时阈值为 6。putVal 新增映射后检查 ++size > threshold，因此第 7 条才会触发这次扩容。无参构造的 HashMap 首次分配通常有 16 个桶。'],
      ['只有超过负载阈值才扩容吗？', '容量小于 64 时，过长冲突链触发 treeifyBin 也可能优先扩容。请对照树化实验。'],
    ],
    pitfalls: ['覆盖已有键通常不会增加 size，也不会走上述新增映射的阈值判断。', '扩容保留的是链表拆分后各组的相对顺序，HashMap 没有全表迭代顺序承诺。'],
  },
  {
    id: 'hashmap-tree', group: 'collections', title: 'HashMap 树化与退化',
    summary: '让 12 个可比较的键落在一个桶。改变初始容量和删除方向，在节点类型切换时暂停，比较链表和红黑树。',
    reference: { path: 'java/util/HashMap.java', symbol: 'treeifyBin · TreeNode.removeTreeNode · split', line: 761 },
    source: `import java.util.HashMap; // 使用真实 HashMap 节点
class Demo { // 为同哈希的键提供确定的比较顺序
    record Key(int id) implements Comparable<Key> { // 每个编号对应一个独立键
        public int hashCode() { return 1; } // 所有键都落到 1 号桶
        public int compareTo(Key other) { return Integer.compare(id, other.id); } // 比较编号，避免依赖对象身份哈希
    }
    public static void main(String[] args) { // 先建树，再删键
        int capacity = 64; // 改成 16 可先观察两次优先扩容
        int descending = 1; // 1 从大到小删除，0 从小到大删除
        var map = new HashMap<Key, Integer>(capacity); // 创建尚未分配桶的表
        for (int i = 1; i <= 12; i++) { // 依次准备 12 个不同键
            map.put(new Key(i), i); // 桶足够大且冲突链够长时可转成树
        }
        for (int i = 1; i <= 11; i++) { // 每次只删除一个键
            map.remove(new Key(descending == 1 ? 13 - i : i)); // 删除前的树形会影响何时退回链表
        }
        System.out.println(map.size()); // 还剩一条映射
    }
}`,
    steps: [
      step(12, '放入第 8 个同哈希键后，桶内仍是一条链表。', { size: 8, capacity: 64, 节点类型: 'Node' }, treeBin('put(K8, 8)', 8, sequence(8))),
      step(12, '第 9 个不同键进入，容量为 64，满足树化条件。', { size: 9, capacity: 64, 节点类型: 'TreeNode' }, treeBin('put(K9, 9)', 9, [], [[4, 'B', 2, 6], [1, 'B'], [2, 'R', 1, 3], [3, 'B'], [5, 'B'], [6, 'R', 5, 8], [7, 'R'], [8, 'B', 7, 9], [9, 'R']])),
      step(15, '插满 12 个再逆序删除到剩 6 个。此时仍然有左右子树。', { size: 6, 节点类型: 'TreeNode' }, treeBin('remove(K7)', 7, [], [[4, 'B', 2, 6], [1, 'B'], [2, 'R', 1, 3], [3, 'B'], [5, 'R'], [6, 'B', 5]])),
      step(15, '继续删到余下四个节点。根的左孩子已没有左孩子。', { size: 4, 节点类型: 'TreeNode' }, treeBin('remove(K5)', 5, [], [[2, 'B', 1, 4], [4, 'B', 3], [1, 'B'], [3, 'R']])),
      step(15, '再删除 K4 时满足小树判断，剩余节点恢复为链表。', { size: 3, 节点类型: 'Node' }, treeBin('remove(K4)', 4, [2, 1, 3])),
    ],
    conclusion: '在本例的 put 路径上，第 9 个不同冲突键触发树化尝试，表长不足 64 时优先扩容。普通 remove 依树形决定是否退化。扩容拆分树桶时才直接比较每一侧节点数是否不超过 6。',
    questions: [
      ['TREEIFY_THRESHOLD 为 8，为何放第 9 个才树化？', 'putVal 在已有 8 个节点的链尾追加新节点时，binCount 达到 7，满足 TREEIFY_THRESHOLD - 1。其他写入方法还需查看各自路径。'],
      ['为什么两种删除顺序会在不同数量时退化？', 'OpenJDK 21 的普通 remove 会检查根的右孩子、左孩子以及左孩子的左孩子等结构。删除顺序改变了树形。本例升序删到 6 个、降序删到 3 个才退化。'],
      ['树化后还保留 next 吗？', '保留。TreeNode 同时具有树的父子关系和桶内的链式关系，按 next 遍历不等于中序遍历。'],
    ],
    pitfalls: ['比较多个 JDK 版本时先核对具体方法和常量，阈值与结构属于实现细节。', '这些键提供稳定的 compareTo。对同哈希且不可比较的键，查找可能需要探索两个子树，不能机械保证每次都是对数时间。'],
  },
  {
    id: 'linkedhashmap', group: 'collections', title: 'LinkedHashMap 访问顺序',
    summary: '比较读取、查询存在性、覆盖旧值和显式调整位置。找出哪些操作真的改变了链表顺序。',
    reference: { path: 'java/util/LinkedHashMap.java', symbol: 'afterNodeAccess', line: 336 },
    source: `import java.util.LinkedHashMap; // 哈希表之外还维护一条双向链
class Demo { // 对比几种常见访问
    public static void main(String[] args) { // 运行访问顺序实验
        int index = 1; // 选择原始顺序中要访问的键，0 代表 A
        var map = new LinkedHashMap<String, Integer>(16, .75f, true); // 最后一个参数开启访问顺序
        for (int i = 0; i < 4; i++) { // 准备 A、B、C、D
            map.put(Character.toString('A' + i), i + 1); // 新节点默认接到链尾
        }
        String key = Character.toString('A' + index); // 从下标生成键名
        map.get(key); // 成功读取的节点成为最近访问节点
        map.containsKey("B"); // 只判断是否存在，不产生访问顺序调整
        map.put("C", 30); // 更新已有键也计为访问
        map.putFirst("D", 40); // JDK 21 允许直接指定遇见顺序的开头
        System.out.println(map.keySet()); // 查看最终顺序
    }
}`,
    steps: [
      step(7, '连续插入四个键，初始顺序与插入顺序相同。', { head: 'A', tail: 'D' }, links('put("D", 4)', 'ABCD', 'D', '', {})),
      step(10, 'B 命中，移到链尾，A 和 C 直接相邻。', { head: 'A', tail: 'B' }, links('get("B")', 'ACDB', 'B', '', {})),
      step(11, 'containsKey 只判断存在性，没有移动节点。', { head: 'A', tail: 'B' }, links('containsKey("B")', 'ACDB', 'B', '', {})),
      step(12, '更新已有键 C，值变为 30，节点移到链尾。', { head: 'A', tail: 'C' }, links('put("C", 30)', 'ADBC', 'C', '', { C: 30 })),
      step(13, '显式调用 putFirst，D 移到整条链的开头。', { head: 'D', tail: 'C' }, links('putFirst("D", 40)', 'DABC', 'D', '', { C: 30, D: 40 })),
    ],
    conclusion: '访问顺序模式把最近访问的节点放到链尾。读取命中和覆盖旧键都会产生访问，containsKey 不会。JDK 21 的 putFirst 可以显式覆盖常规位置选择。',
    questions: [
      ['默认构造为什么读完没有移动？', '默认按插入顺序维护。使用带 accessOrder 参数的构造器并传 true 才启用访问顺序。'],
      ['迭代时 get 也可能导致异常吗？', '会。访问顺序模式下，若节点移动到尾端，modCount 会发生变化，已有迭代器随后可能检测到结构修改。'],
      ['桶内 next 和访问链 after 有什么区别？', 'next 连接一个桶内的冲突节点，after 沿着整张表的遇见顺序前进。一次访问可能只改变全表访问链。'],
    ],
    pitfalls: ['读取已位于尾端的节点不需要再次搬动。', 'LinkedHashMap 不提供并发访问安全保证，访问顺序模式的读操作也可能修改结构。'],
  },
  {
    id: 'lru', group: 'collections', title: 'LRU 缓存淘汰',
    summary: '缓存满后先访问 A，再插入新键。把容量调到 1，检查为什么再次读取 A 会未命中。',
    reference: { path: 'java/util/LinkedHashMap.java', symbol: 'afterNodeInsertion · removeEldestEntry', line: 322 },
    source: `import java.util.*; // 使用访问顺序哈希表和 Map.Entry
class Demo { // 容量固定的小缓存
    public static void main(String[] args) { // 演示最近使用与淘汰
        int limit = 3; // 缓存最多保留的键数，与桶数组长度不同
        var cache = new LinkedHashMap<String, Integer>(16, .75f, true) { // 开启访问顺序并覆写回调
            protected boolean removeEldestEntry(Map.Entry<String, Integer> eldest) { // 新条目插入后检查链首
                return size() > limit; // 只有超出容量时才允许移除最久未用的节点
            }
        };
        for (int i = 0; i < limit; i++) { // 将缓存填至上限
            cache.put(Character.toString('A' + i), i + 1); // A 先进入，之后是 B、C 等
        }
        cache.get("A"); // 把 A 标记为最近访问
        cache.put("X", 100); // 超过容量，触发一次链首淘汰
        cache.get("A"); // 再次命中可更新位置，未命中则不移动
        cache.put("Y", 200); // 观察第二次淘汰的对象
        System.out.println(cache); // 按最久未用到最近使用的顺序输出
    }
}`,
    steps: [
      step(11, '容量刚好为 3，链首 A 最久未使用。', { limit: 3, LRU: 'A', MRU: 'C' }, links('put("C", 3)', 'ABC', 'C', '', {})),
      step(13, '访问 A 后它移至队尾，B 现在最久未使用。', { LRU: 'B', MRU: 'A' }, links('get("A")', 'BCA', 'A', '', {})),
      step(14, '插入 X 后回调检查到 4 > 3，移除 B。', { LRU: 'C', MRU: 'X', evicted: 'B' }, links('put("X", 100)', 'CAX', 'X', 'B', { X: 100 })),
      step(15, 'A 仍在缓存，命中后成为最新访问。', { LRU: 'C', MRU: 'A' }, links('get("A")', 'CXA', 'A', '', { X: 100 })),
      step(16, '插入 Y 后移除 C，保留 X、A、Y。', { LRU: 'X', MRU: 'Y', evicted: 'C' }, links('put("Y", 200)', 'XAY', 'Y', 'C', { X: 100, Y: 200 })),
    ],
    conclusion: '访问链首保存最久未使用的条目，尾部保存最近使用的条目。新增条目后触发回调，只有 size > limit 才应淘汰。',
    questions: [
      ['为什么回调条件用大于而非大于等于？', '回调执行时新条目已经插入。使用大于等于会在刚好装满时就删掉一个，实际容量少一。'],
      ['把初始容量设为 3 能自动限制缓存大小吗？', '不能。初始容量影响桶数组分配和扩容策略，缓存上限需要单独维护。'],
      ['这段缓存可以直接给多个请求线程共享吗？', '不能直接无同步共享。读命中也可能修改链表。可使用适当的外部同步，或选择具备并发和淘汰策略的缓存实现。'],
    ],
    pitfalls: ['LRU 关注最后一次使用的先后，与历史访问总次数无关。', 'removeEldestEntry 处理新增条目，不会定时清除过期数据。'],
  },
  {
    id: 'concurrenthashmap', group: 'collections', title: 'ConcurrentHashMap 原子更新',
    summary: '两个线程同时累加同一个键。每轮都在屏障处读取返回值和桶内容，比较单键原子更新与复合读写。',
    reference: { path: 'java/util/concurrent/ConcurrentHashMap.java', symbol: 'merge', line: 2026 },
    resource: '2 个实验工作线程，每轮最多等待 3 秒',
    source: `import java.util.concurrent.*; // 包含并发映射、闭锁和屏障
class Demo { // 两名写入者共享一张表
    public static void main(String[] args) throws Exception { // 主线程负责发令与等待
        int count = 4; // 每个线程独立执行 count 次更新
        var map = new ConcurrentHashMap<String, Integer>(); // 共享同一个键 K
        int[] results = new int[2]; // 每个写入者独占一个返回值槽
        var barrier = new CyclicBarrier(2, () -> { // 每轮两次更新都完成后再观察
            System.out.println(results[0] + " / " + results[1] + " / " + map.get("K")); // 输出返回值和当前累计值
        });
        var start = new CountDownLatch(1); // 两个工作线程等待同一次发令
        Thread[] writers = new Thread[2]; // 保留引用以便最后 join
        for (int i = 0; i < writers.length; i++) { // 生成 A 与 B
            int slot = i; // 局部副本可供 lambda 捕获
            writers[i] = new Thread(() -> { // 定义每个线程的工作
                try { // 处理等待超时或中断
                    if (!start.await(3, TimeUnit.SECONDS)) throw new TimeoutException(); // 限时等候发令
                    for (int n = 0; n < count; n++) { // 每轮恰好执行一次单键更新
                        results[slot] = map.merge("K", 1, Integer::sum); // 不存在就写入 1，存在就原子地累加
                        barrier.await(3, TimeUnit.SECONDS); // 等另一方完成，再进入下一轮
                    }
                } catch (Exception failure) { // 将屏障异常或中断显式报告
                    throw new IllegalStateException(failure); // 结束该写入者
                }
            }, i == 0 ? "更新 A" : "更新 B"); // 让日志中的线程易于辨认
            writers[i].start(); // 线程开始后先在闭锁等待
        }
        start.countDown(); // 放行两名写入者，实际顺序由调度决定
        for (var writer : writers) writer.join(); // 等待写入线程全部结束
        System.out.println(map.get("K")); // 无异常时应当得到 2 × count
    }
}`,
    steps: [
      step(18, '示意第一轮先由 B 建立映射，A 随后累加。两个调用返回值不同。', { round: 1, A: 2, B: 1, value: 2 }, concurrent(2)),
      step(18, '第二轮交换次序，A 先得到 3，B 再得到 4。', { round: 2, A: 3, B: 4, value: 4 }, concurrent(4)),
      step(18, '第三轮两次原子更新都生效。', { round: 3, A: 5, B: 6, value: 6 }, concurrent(6)),
      step(18, '第四轮到齐后，K 累加到 8，键总数仍为 1。', { round: 4, A: 8, B: 7, value: 8, size: 1 }, concurrent(8)),
    ],
    conclusion: 'merge 对指定键的整次调用具有原子性。示例用屏障划定观察时刻，屏障前两次更新可以竞争。每轮返回值的大小说明累加生效的先后，无法据此得知内部 CAS 的尝试次数。',
    questions: [
      ['为什么不能直接 put(k, get(k) + 1)？', '两个线程可能读到相同的旧值，随后各自写回相同结果，丢失一次累加。单个方法线程安全无法自动合并两个方法的操作。'],
      ['JDK 21 的 merge 是否始终无锁？', '空桶路径可用 CAS 安装节点，已有普通桶的更新可进入 synchronized(f) 并重新检查桶首。这里的快照只在屏障处观察最终桶。'],
      ['为什么回调函数应当简短？', '同桶的其他更新可能被阻塞。函数也不能递归修改这张表，应把长耗时操作移到回调之外。'],
    ],
    pitfalls: ['JDK 21 不应沿用早期版本的分段锁结构解释普通读写路径。', '线程先启动不保证先完成更新。这里的屏障用于分轮采样，时间不能用于吞吐量比较。'],
  },
  {
    id: 'priorityqueue', group: 'collections', title: 'PriorityQueue 堆操作',
    summary: '把底层数组与完全二叉树对照起来。比较器记录插入和删除时真正参与比较的值。',
    reference: { path: 'java/util/PriorityQueue.java', symbol: 'siftUpUsingComparator · siftDownUsingComparator', line: 655 },
    source: `import java.util.PriorityQueue; // 使用 JDK 优先队列
class Demo { // 数值越小，出队优先级越高
    public static void main(String[] args) { // 观察上浮和下沉
        int value = 2; // 尝试换成 99，比较插入路径
        var queue = new PriorityQueue<Integer>(Integer::compare); // 采用整数升序比较器
        for (int item : new int[]{8, 4, 6, 9, 5}) { // 按给定次序插入
            queue.offer(item); // 从末尾位置开始，与父节点比较并上浮
        }
        queue.offer(value); // 插入可调数值，可能逐层移到堆顶
        int top = queue.peek(); // 读最小值，保留原堆
        int first = queue.poll(); // 移除最小值，用末元素补位后下沉
        int second = queue.poll(); // 再取当前最小值
        System.out.println(top + " / " + first + " / " + second); // 对比只读和删除操作的返回值
    }
}`,
    steps: [
      step(7, '先插入 8、4、6，根为 4。下标 1、2 的兄弟节点不必有序。', { size: 3, peek: 4 }, heap('offer(6)', [4, 8, 6], ['6 > 4'])),
      step(7, '再插入 9 和 5，5 上浮到 8 原来的位置。', { size: 5, peek: 4 }, heap('offer(5)', [4, 5, 6, 9, 8], ['5 < 8', '5 > 4'])),
      step(9, '2 从下标 5 开始，依次小于父节点 6 和 4，成为新根。', { size: 6, peek: 2 }, heap('offer(2)', [2, 5, 4, 9, 8, 6], ['2 < 6', '2 < 4'])),
      step(10, '查看堆顶 2，没有比较或移动。', { size: 6, peek: 2 }, heap('peek()', [2, 5, 4, 9, 8, 6], [])),
      step(11, '移除 2，选择更小的孩子 4 上移，末元素 6 落到下标 2。', { size: 5, peek: 4 }, heap('poll() → 2', [4, 5, 6, 9, 8], ['5 > 4', '6 > 4'])),
      step(12, '再移除 4，5 成为根，8 在 9 上面停止下沉。', { size: 4, peek: 5 }, heap('poll() → 4', [5, 8, 6, 9], ['5 < 6', '8 > 5', '8 < 9'])),
    ],
    conclusion: '小顶堆要求父节点不大于任意孩子。下标 i 的左右孩子在 2i + 1 和 2i + 2。堆顶读取为 O(1)，上浮和下沉最多经过树高个层次。',
    questions: [
      ['为什么打印队列得到的顺序不完全递增？', '底层数组按层次存放堆，只保证父子关系。要按优先级得到全部元素，可复制队列再反复 poll。'],
      ['怎样实现大顶堆？', '传入 Comparator.reverseOrder() 等反向比较器。不要简单返回 b - a，极端整数相减可能溢出。'],
      ['两个元素优先级相同会依次出队吗？', '队列不保证相同优先级的稳定顺序。需要先到先出时，可以再比较递增的序号。'],
    ],
    pitfalls: ['修改堆中可变对象的排序字段不会自动恢复堆序。', 'peek 和 poll 在空队列返回 null，解包成 int 前应确认队列非空。'],
  },
  {
    id: 'treemap', group: 'collections', title: 'TreeMap 红黑树',
    summary: '插入 10、5、1 后暂停，看看根为何变成 5。继续插入和删除，检查颜色、子树与中序顺序。',
    reference: { path: 'java/util/TreeMap.java', symbol: 'fixAfterInsertion · fixAfterDeletion', line: 2611 },
    source: `import java.util.TreeMap; // 使用按键排序的映射
class Demo { // 观察红黑树每次操作完成后的形态
    public static void main(String[] args) { // 运行插入与删除序列
        int key = 7; // 可改成已有键 5，比较新增与覆盖
        var map = new TreeMap<Integer, Integer>(); // 使用 Integer 的自然顺序
        for (int k : new int[]{10, 5, 1, 15, 20, 6, 8}) { // 选择可以触发平衡调整的插入次序
            map.put(k, k); // 插入不同的键，必要时旋转或重新着色
        }
        map.put(key, 99); // 若比较结果为 0，更新已有条目的值
        map.remove(5); // 删除键 5，并在需要时修复红黑性质
        map.remove(10); // 再次改变局部结构
        System.out.println(map.keySet()); // 依照键的顺序输出
    }
}`,
    steps: [
      step(7, '根为黑色，左侧新节点 5 为红色。', { size: 2, root: 10 }, tree('put(5, 5)', 10, 5, [[5, 'R'], [10, 'B', 5]])),
      step(7, '插入 1 后需要修复连续红色，调整完成后根变为 5。', { size: 3, root: 5 }, tree('put(1, 1)', 5, 1, [[1, 'R'], [5, 'B', 1, 10], [10, 'R']])),
      step(7, '加入 15 后父节点和叔节点变黑，各条路径上的黑节点数一致。', { size: 4, root: 5 }, tree('put(15, 15)', 5, 15, [[1, 'B'], [5, 'B', 1, 10], [10, 'B', undefined, 15], [15, 'R']])),
      step(9, '继续插入 20、6、8 和指定键 7，当前根为 8。', { size: 8, root: 8 }, tree('put(7, 99)', 8, 7, [[1, 'B'], [5, 'R', 1, 6], [6, 'B', undefined, 7], [7, 'R'], [8, 'B', 5, 15], [10, 'B'], [15, 'R', 10, 20], [20, 'B']], { 7: 99 })),
      step(11, '依次删除 5 与 10 后，键的顺序仍然递增。', { size: 6, root: 8 }, tree('remove(10)', 8, 10, [[1, 'B'], [6, 'R', 1, 7], [7, 'B'], [8, 'B', 6, 15], [15, 'B', undefined, 20], [20, 'R']], { 7: 99 })),
    ],
    conclusion: '红黑树同时维护搜索树顺序与颜色约束。根为黑色，红节点不能紧邻红孩子，从同一节点到各个空叶的路径黑节点数相同，因此树高受到对数级约束。',
    questions: [
      ['为什么插入 10、5、1 后根变成 5？', '新节点触发左左情形，父节点为红、叔节点为空。修复过程中调整颜色并对祖父节点右旋，保留中序顺序。'],
      ['TreeMap 如何认定两个键相同？', '它使用比较器或自然顺序的比较结果。比较结果为 0 时会更新原映射，即使两个对象的 equals 不同。比较顺序最好与 equals 一致。'],
      ['红黑树是完全平衡的吗？', '各路径长度可以不同。相同黑高且没有连续红节点，使最长路径受最短路径的常数倍约束。'],
    ],
    pitfalls: ['动画取每次方法返回后的结构。旋转和重新着色的中间瞬态没有被采集。', '图中省略了所有黑色 NIL 空叶，统计路径时需要统一口径。'],
  },
  {
    id: 'arraydeque', group: 'collections', title: 'ArrayDeque 环形数组',
    summary: '先从头部腾出空间，再从尾部写到数组末端。对照物理下标和出队顺序，观察回绕与扩容。',
    reference: { path: 'java/util/ArrayDeque.java', symbol: 'grow · addLast · pollFirst', line: 139 },
    source: `import java.util.ArrayDeque; // 双端队列使用环形数组
class Demo { // 构造一次可见的回绕与扩容
    public static void main(String[] args) { // 运行演示
        int count = 3; // 调节前面要腾出的槽位数量
        var deque = new ArrayDeque<String>(4); // 本版本初始数组长度为 5，保留一个空槽
        for (char c = 'A'; c <= 'D'; c++) { // 准备四个字母
            deque.addLast(String.valueOf(c)); // 写入 tail 所指位置，然后向前移动
        }
        for (int i = 0; i < count; i++) { // 从前面释放空间
            deque.pollFirst(); // 返回头部元素，清空当前槽并移动 head
        }
        for (int i = 0; i <= count; i++) { // 比腾出的空位多追加一个
            deque.addLast(Character.toString('E' + i)); // 先发生回绕，最终触发扩容
        }
        deque.addFirst("X"); // 在队首反向腾出位置写入 X
        deque.pollLast(); // 从队尾移除最近的尾插元素
        System.out.println(deque); // 按出队顺序显示，可能跨越数组边界
    }
}`,
    steps: [
      step(7, '底层长度 5，先放入四项。tail 指向空槽 4。', { head: 0, tail: 4, size: 4 }, ring('addLast("D")', 0, 'ABCD')),
      step(10, '取出 A、B、C 后，head 移到 3。', { head: 3, tail: 4, size: 1 }, ring('pollFirst()', 3, 'D')),
      step(13, 'E 写入 4 号槽，tail 从数组末端回到 0。', { head: 3, tail: 0, size: 2 }, ring('addLast("E")', 3, 'DE')),
      step(13, '继续写入 F、G，逻辑顺序越过了数组边界。', { head: 3, tail: 2, size: 4 }, ring('addLast("G")', 3, 'DEFG')),
      step(13, '追加 H 后扩到 12 个槽，原来的 D、E 移到 10、11。', { head: 10, tail: 3, size: 5 }, ring('addLast("H")', 10, 'DEFGH', 12)),
      step(16, '先头插 X，再尾删 H，观察首尾两端独立移动。', { head: 9, tail: 2, size: 5 }, ring('pollLast()', 9, 'XDEFG', 12)),
    ],
    conclusion: 'head 指向队首，tail 指向下次尾插的位置。索引到达数组末端后回到 0。OpenJDK 21 为这条路径保留一个空槽，扩容时可以移动一段数据以恢复空间。',
    questions: [
      ['为什么 ArrayDeque 不允许存 null？', '实现使用 null 区分未占用的槽，poll 和 peek 也以 null 表示空队列。'],
      ['队列长度可以直接用 tail - head 吗？', '回绕后差值可能为负。使用 (tail - head + length) % length，本例在每次操作完成后都成立。'],
      ['为什么这里数组长度从 5 变成了 12？', '在这个版本的常规小数组增长路径，旧长度小于 64 时增量为旧长度加 2，因此 5 + 7 得到 12。'],
    ],
    pitfalls: ['JDK 21 的 ArrayDeque 内部长度并不要求是 2 的幂。', '队尾元素位于 tail 的前一个环形位置，不能把 tail 当作最后一个元素的下标。'],
  },
]
