package lab.worker;

import java.util.Map;

/** The launcher creates a fresh, resource-limited JVM per experiment. */
public final class JvmLab {
    private JvmLab() {}

    public static void run(String id, Map<String, Object> options, Trace t) throws Exception {
        switch (id) {
            case "java-run" -> JvmLoading.runTrustedExample(t);
            case "bytecode" -> JvmBytecode.run(options, t);
            case "class-loading" -> JvmLoading.initialization(t);
            case "delegation" -> JvmLoading.delegation(t);
            case "jvm-stack" -> JvmStack.walk(t);
            case "stack-frame", "locals", "operand-stack", "method-call" ->
                    JvmBytecode.compileAndModel(JvmStack.snippet(id), t);
            case "object-create" -> JvmObjects.construct(t);
            case "object-layout" -> JvmObjects.layout(t);
            case "references" -> JvmObjects.aliases(t);
            case "reachability" -> JvmObjects.cycle(t);
            case "gc-roots" -> JvmObjects.roots(t);
            case "reference-types" -> JvmObjects.strengths(t);
            case "runtime-areas", "memory-leak", "generational", "g1", "jit" -> JvmDiagnostics.run(id, t);
            case "oom", "stack-overflow" -> {
                if (!Boolean.getBoolean("javalab.worker")) throw new IllegalStateException("仅允许在隔离实验 JVM 中运行");
                if (id.equals("oom")) JvmDiagnostics.heapLimit(t);
                else JvmStack.overflow(t);
            }
            default -> throw new IllegalArgumentException("未知或仅支持教学推演的 JVM 主题");
        }
    }
}
