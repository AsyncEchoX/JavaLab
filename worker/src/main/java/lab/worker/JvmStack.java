package lab.worker;

import java.util.*;

final class JvmStack {
    record MeasuredFrame(String method, int n, int bci, int workerLine) {}
    private final Deque<Integer> observedArguments = new ArrayDeque<>();
    private final StackWalker walker = StackWalker.getInstance();
    private final Trace trace;

    private JvmStack(Trace trace) { this.trace = trace; }

    static void walk(Trace t) {
        var experiment = new JvmStack(t);
        experiment.capture("stack-ready", 8, "准备调用 sum(4)，只筛选本实验中的 sum 栈帧", null);
        int total = experiment.sum(4);
        experiment.capture("stack-empty", 8, "sum 已返回，调用方收到 " + total, total);
    }

    private int sum(int n) {
        observedArguments.push(n);
        try {
            capture("frame-push", 2, "进入 sum(" + n + ")，当前方法拥有独立栈帧", null);
            if (n == 1) {
                capture("frame-return", 3, "到达基例，准备返回 1", 1);
                return 1;
            }
            int partial = sum(n - 1);
            capture("frame-resume", 4, "下层方法已返回 " + partial + "，继续 sum(" + n + ")", partial);
            int total = n + partial;
            capture("frame-return", 5, n + " + " + partial + " = " + total + "，准备返回", total);
            return total;
        } finally {
            observedArguments.pop();
        }
    }

    private void capture(String kind, int line, String message, Integer value) {
        // StackWalker exposes method identity and BCI, not local values. The arguments are
        // instrumented explicitly and are never presented as variables read from the VM.
        var args = observedArguments.iterator();
        var frames = walker.walk(stream -> stream
                .filter(f -> f.getClassName().equals(JvmStack.class.getName()) && f.getMethodName().equals("sum"))
                .map(f -> new MeasuredFrame(f.getMethodName(), args.next(), f.getByteCodeIndex(), f.getLineNumber()))
                .toList());
        if (frames.size() != observedArguments.size()) throw new IllegalStateException("栈帧与埋点计数不符");
        Map<String, Object> vars = new LinkedHashMap<>();
        vars.put("depth", frames.size());
        if (!frames.isEmpty()) {
            vars.put("n", frames.getFirst().n);
            vars.put("workerBci", frames.getFirst().bci);
        }
        if (value != null) vars.put(kind.equals("frame-resume") ? "partial" : "result", value);
        trace.event(kind, "StackWalker", message, line, vars, Trace.states(Thread.currentThread()),
                Map.of("type", "stack", "frames", frames, "source", "StackWalker + 参数埋点"));
    }

    static String snippet(String id) {
        return switch (id) {
            case "stack-frame" -> """
                    class FrameDemo {
                        static int plus(int a, int b) {
                            int answer = a + b;
                            return answer;
                        }
                        static int run() {
                            int base = 5;
                            return plus(base, 2);
                        }
                    }
                    """;
            case "locals" -> """
                    class Slots {
                        static int run() {
                            int total = 0;
                            {
                                int first = 4;
                                total += first;
                            }
                            {
                                int second = 7;
                                total += second;
                            }
                            return total;
                        }
                    }
                    """;
            case "operand-stack" -> """
                    class Operand {
                        static int run() {
                            int a = 7;
                            int b = 3;
                            return (a + b) * (a - b);
                        }
                    }
                    """;
            case "method-call" -> """
                    class Calls {
                        static int square(int x) {
                            return x * x;
                        }
                        static int addSquares(int x, int y) {
                            return square(x) + square(y);
                        }
                        static int run() {
                            return addSquares(3, 4);
                        }
                    }
                    """;
            default -> throw new IllegalArgumentException(id);
        };
    }

    private int depth;

    private int descend() {
        depth++;
        if (depth == 100_000) return 0;
        return 1 + descend();
    }

    static void overflow(Trace t) {
        var experiment = new JvmStack(t);
        t.event("stack-limit", "JVM", "在受限栈的子 JVM 递归，设置十万层硬上限", 3, Map.of("limit", 100_000));
        try {
            experiment.descend();
            t.event("stack-cap", "JVM", "达到安全上限，未观测到 StackOverflowError", 4,
                    Map.of("depth", experiment.depth));
        } catch (StackOverflowError expected) {
            t.event("stack-overflow", "JVM", "已捕获 StackOverflowError，记录最后一次成功进入的方法层数", 8,
                    Map.of("depth", experiment.depth, "error", "StackOverflowError"));
        }
        t.event("stack-recovered", "JVM", "深层栈帧已退出，子 JVM 仍可发送记录", 9,
                Map.of("depth", 0, "lastDepth", experiment.depth));
    }
}
