package lab.worker;

import org.objectweb.asm.ClassReader;
import org.objectweb.asm.Opcodes;

import java.io.IOException;
import java.util.*;

import static lab.worker.JvmCompiler.shortText;

/** javac/javap facts and the subsequent teaching model are distinct event families. */
final class JvmBytecode {
    static final String DEMO = """
            class BytecodeDemo {
                static int twice(int x) {
                    return x * 2;
                }
                static int run() {
                    int a = 3;
                    int b = 4;
                    int sum = a + b;
                    return twice(sum);
                }
                public static void main(String[] args) {
                    System.out.println(run());
                }
            }
            """;

    static void run(Map<String, Object> options, Trace trace) throws IOException {
        Object input = options.getOrDefault("source", DEMO);
        if (!(input instanceof String source)) throw new IllegalArgumentException("源码应为字符串");
        compileAndModel(source, trace);
    }

    static void compileAndModel(String source, Trace trace) throws IOException {
        trace.event("compile-start", "javac", "使用 JDK 21 在内存中编译，保留行号与局部变量表，禁用注解处理器", 0,
                Map.of("release", 21, "debug", true), Trace.states(Thread.currentThread()),
                Map.of("type", "bytecode", "phase", "compile"));
        var result = JvmCompiler.compile(source);
        if (!result.diagnostics().isEmpty()) {
            var first = result.diagnostics().getFirst();
            trace.event("compile-error", "javac", "编译失败 · " + first.text(), first.line(),
                    Map.of("line", first.line(), "column", first.column()), Trace.states(Thread.currentThread()),
                    Map.of("type", "bytecode", "diagnostics", result.diagnostics()));
            return;
        }
        // An outer public type is preferred to its nested and anonymous classes.
        var selected = result.classes().entrySet().stream().min(Comparator.comparingInt(entry ->
                ((new ClassReader(entry.getValue()).getAccess() & Opcodes.ACC_PUBLIC) == 0 ? 1 : 0)
                        + (entry.getKey().contains("$") ? 2 : 0))).orElseThrow();
        byte[] bytes = selected.getValue();
        String name = shortText(selected.getKey(), 80);
        var vars = Map.<String, Object>of("class", name, "bytes", bytes.length,
                "classCount", result.classes().size(), "major", new ClassReader(bytes).readUnsignedShort(6));
        trace.event("disassemble", "javap", "已生成 " + result.classes().size() + " 个类，反汇编 " + name
                        + "。未加载或执行输入类", 0, vars, Trace.states(Thread.currentThread()),
                Map.of("type", "bytecode", "javap", JvmCompiler.javap(bytes)));
        JvmProgram program;
        try {
            program = new JvmProgram(bytes);
        } catch (IllegalArgumentException limit) {
            trace.event("model-stop", "教学模型", limit.getMessage(), 0, vars, Trace.states(Thread.currentThread()),
                    Map.of("type", "bytecode", "note", limit.getMessage()));
            return;
        }
        trace.event("code-index", "Class 文件", "读取 Code、LineNumberTable 及可用的 LocalVariableTable。下阶段为教学推演",
                0, vars, Trace.states(Thread.currentThread()), Map.of("type", "bytecode", "program", program.view));
        new JvmInterpreter(trace, program).run();
    }
}
