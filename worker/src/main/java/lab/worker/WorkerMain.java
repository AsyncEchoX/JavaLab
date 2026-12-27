package lab.worker;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.io.*;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Exactly one bounded experiment per JVM. The parent owns stdin until the experiment terminates.
 * stdout is a line protocol, with a prefix to distinguish warnings emitted by the VM and libraries.
 */
public final class WorkerMain {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final PrintStream WIRE = System.out;
    private static final AtomicBoolean FINISHED = new AtomicBoolean();
    private static int total;

    private static synchronized void write(String type, Object payload) {
        try {
            byte[] data = JSON.writeValueAsBytes(Map.of("type", type, "data", payload));
            if (data.length + 4 > 256 * 1024 || (total += data.length + 4) > 8 * 1024 * 1024)
                throw new IllegalStateException("实验记录超过输出预算");
            WIRE.writeBytes(new byte[] {'@','J','L'});
            WIRE.writeBytes(data);
            WIRE.write('\n');
            WIRE.flush();
            if (WIRE.checkError()) throw new EOFException("父进程管道已关闭");
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    public static void main(String[] args) {
        System.setOut(System.err);
        int exit = 1;
        try {
            if (args.length != 2) throw new IllegalArgumentException("缺少实验编号");
            var input = new DataInputStream(new BufferedInputStream(System.in));
            int size = input.readInt();
            if (size < 2 || size > 100_000) throw new IllegalArgumentException("参数长度不合法");
            byte[] payload = new byte[size];
            input.readFully(payload);
            Map<String, Object> options = JSON.readValue(payload, new TypeReference<>() {});
            Thread.ofPlatform().name("JavaLab-parent").daemon().start(() -> {
                try {
                    input.read();
                } catch (IOException ignored) {
                    // Pipe close is also a cancellation signal on Windows.
                }
                if (!FINISHED.get()) Runtime.getRuntime().halt(125);
            });
            var trace = new Trace(row -> write("event", row));
            try (var telemetry = new Telemetry(trace, WorkerMain::write)) {
                switch (args[0]) {
                    case "pool" -> PoolLab.run(args[1], options, trace);
                    case "concurrency" -> ConcurrencyLab.run(args[1], options, trace);
                    case "jvm" -> JvmLab.run(args[1], options, trace);
                    case "collections" -> CollectionsLab.run(args[1], options, trace);
                    default -> throw new IllegalArgumentException("未知专题");
                }
            }
            if (trace.count() == 0) throw new IllegalStateException("实验未产生事件");
            write("result", Map.of("count", trace.count(), "elapsedMs", trace.elapsedMs()));
            exit = 0;
        } catch (Throwable failure) {
            String message = failure instanceof IllegalArgumentException || failure instanceof IllegalStateException
                ? failure.getMessage() : failure.getClass().getSimpleName() + " · " + failure.getMessage();
            if (message == null) message = "子 JVM 发生异常";
            write("problem", message.substring(0, Math.min(2048, message.length())));
        } finally {
            FINISHED.set(true);
            System.exit(exit);
        }
    }
}
