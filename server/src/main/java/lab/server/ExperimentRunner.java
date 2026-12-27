package lab.server;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PreDestroy;
import org.springframework.stereotype.Component;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BiConsumer;
import java.util.stream.Stream;

/**
 * A reservation lasts until the child, diagnostics and temporary files have been cleaned up.
 * The timeout watchdog is independent of pipe reads, WebSocket writes and the UI thread.
 */
@Component
final class ExperimentRunner {
    private static final Ticket CLOSED = new Ticket();
    private final AtomicReference<Ticket> current = new AtomicReference<>();
    private final ScheduledExecutorService clock = Executors.newSingleThreadScheduledExecutor(
        Thread.ofPlatform().name("JavaLab-deadline").daemon().factory());
    private final ObjectMapper json;
    private final Path lib;
    private final Path scratch;
    private final int timeout;

    @org.springframework.beans.factory.annotation.Autowired
    ExperimentRunner(ObjectMapper json) {
        this(json, Path.of(System.getProperty("lab.worker", "worker/build/install/worker/lib")),
            Path.of(System.getProperty("lab.data", ".cache"), "runs"), ExperimentPlan.MAX_MS);
    }

    ExperimentRunner(ObjectMapper json, Path lib, Path scratch, int timeout) {
        this.json = json;
        this.lib = lib.toAbsolutePath();
        this.scratch = scratch.toAbsolutePath();
        this.timeout = timeout;
    }

    static final class Ticket {
        private final String id = UUID.randomUUID().toString();
        private final AtomicReference<String> reason = new AtomicReference<>();
        private final CountDownLatch cleaned = new CountDownLatch(1);
        private volatile Process child;
        private volatile Process tool;
        void cancel() { stop("cancelled"); }
        String reason() { return reason.get(); }
        private void stop(String why) {
            reason.compareAndSet(null, why);
            terminate(tool);
            terminate(child);
        }
    }

    @PreDestroy void close() {
        // Atomically block any new reservation. The socket runner is a virtual
        // thread, so VM exit must wait for its cleanup, not just Process.exit.
        var ticket = current.getAndSet(CLOSED);
        try {
            if (ticket != null && ticket != CLOSED) {
                ticket.cancel();
                if (!ticket.cleaned.await(3, TimeUnit.SECONDS))
                    System.err.println("JavaLab 关闭时等待实验文件清理超时");
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } finally {
            clock.shutdownNow();
        }
    }

    private static void terminate(Process process) {
        if (process == null || !process.isAlive()) return;
        try (var descendants = process.descendants()) {
            descendants.forEach(h -> { if (h.isAlive()) h.destroyForcibly(); });
        } finally {
            process.destroyForcibly();
        }
    }

    private static void cleanup(Path dir) throws IOException {
        if (dir == null) return;
        for (int attempt = 0; ; attempt++) {
            try (Stream<Path> stream = Files.walk(dir)) {
                for (Path entry : stream.sorted(Comparator.reverseOrder()).toList()) Files.deleteIfExists(entry);
                return;
            } catch (FileSystemException busy) {
                // Windows may retain a GC log handle briefly after process exit.
                if (attempt >= 4) throw busy;
                try { Thread.sleep(30L << attempt); }
                catch (InterruptedException e) { Thread.currentThread().interrupt(); throw busy; }
            }
        }
    }

    private static ProcessBuilder isolated(List<String> args, Path dir) {
        var process = new ProcessBuilder(args).redirectErrorStream(true).directory(dir.toFile());
        // Neither the Electron session token nor JVM overrides belong in a child process.
        process.environment().keySet().removeIf(key ->
            !Set.of("PATH", "SYSTEMROOT", "WINDIR", "HOMEDRIVE", "HOMEPATH", "USERPROFILE",
                "HOME", "LANG", "LC_ALL", "TMP", "TMPDIR", "TEMP", "SYSTEMDRIVE").contains(key.toUpperCase(Locale.ROOT)));
        return process;
    }

    private static void awaitExit(Process p) {
        if (p == null) return;
        try {
            if (p.isAlive()) terminate(p);
            p.waitFor(2, TimeUnit.SECONDS);
            p.getOutputStream().close();
            p.getInputStream().close();
            p.getErrorStream().close();
        } catch (IOException ignored) {
            // Pipes may already be closed when the process was forcibly terminated.
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    private static String diagnostic(Ticket ticket, Path dir) {
        try {
            var child = ticket.child;
            if (ticket.reason() != null || !child.isAlive()) return "";
            String tool = ExperimentPlan.jdkTool("jcmd");
            Process probe = isolated(List.of(tool, "-J-Xmx32m", "-J-XX:ActiveProcessorCount=1",
                Long.toString(child.pid()), "GC.heap_info"), dir).start();
            ticket.tool = probe;
            if (ticket.reason() != null || !probe.waitFor(1800, TimeUnit.MILLISECONDS)) {
                terminate(probe);
                return "jcmd GC.heap_info 未在限定时间内完成";
            }
            if (probe.exitValue() != 0) return "子进程已结束或 JDK Attach 不可用，未取得 jcmd 堆快照";
            String bytes = new String(probe.getInputStream().readNBytes(8192), StandardCharsets.UTF_8);
            return "jcmd GC.heap_info\n" + bytes.replaceFirst("^\\d+:\\s*", "").strip();
        } catch (Exception e) {
            return "jcmd 诊断不可用（" + e.getClass().getSimpleName() + "）";
        } finally {
            awaitExit(ticket.tool);
        }
    }

    void run(Ticket ticket, ExperimentPlan plan, BiConsumer<String, Object> send) {
        if (!current.compareAndSet(null, ticket)) {
            send.accept("end", Map.of("status", "busy", "error", current.get()==CLOSED?
                "实验服务正在关闭":"一次仅运行一个真实实验，请先停止当前实验"));
            return;
        }
        Path dir = null;
        ScheduledFuture<?> alarm = null;
        CompletableFuture<String> probe = null;
        String error = null;
        String status = "failed";
        long started = System.nanoTime();
        int events = 0;
        try {
            if (ticket.reason() != null) throw new CancellationException();
            Files.createDirectories(scratch);
            dir = Files.createTempDirectory(scratch, "exp-");
            var header = new LinkedHashMap<String, Object>();
            header.put("schema", 1);
            header.put("runId", ticket.id);
            header.put("experimentId", plan.id());
            header.put("origin", "local");
            header.put("options", plan.options());
            header.put("startedAt", Instant.now().toString());
            header.put("limits", Map.of("heapMb", plan.heapMb(), "timeoutMs", timeout,
                "workers", ExperimentPlan.MAX_WORKERS, "bytes", ExperimentPlan.OUTPUT_BYTES));
            send.accept("start", header);
            Process child = isolated(plan.command(lib), dir).start();
            ticket.child = child;
            alarm = clock.schedule(() -> ticket.stop("timeout"), timeout, TimeUnit.MILLISECONDS);
            if (ticket.reason() != null) throw new CancellationException();
            var input = new DataOutputStream(child.getOutputStream());
            byte[] args = json.writeValueAsBytes(plan.options());
            input.writeInt(args.length);
            input.write(args);
            input.flush(); // keep stdin open: EOF stops an orphaned VM
            var stream = new BufferedInputStream(child.getInputStream());
            int total = 0, lines = 0;
            boolean result = false;
            int currentByte;
            var row = new ByteArrayOutputStream(2048);
            while ((currentByte = stream.read()) >= 0) {
                if (++total > ExperimentPlan.OUTPUT_BYTES || row.size() >= ExperimentPlan.LINE_BYTES) {
                    ticket.stop("output-limit");
                    break;
                }
                if (currentByte != '\n') {
                    row.write(currentByte);
                    continue;
                }
                String line = row.toString(StandardCharsets.UTF_8).stripTrailing();
                row.reset();
                if (!line.startsWith("@JL")) {
                    if (!line.isBlank() && ++lines <= 16)
                        send.accept("diagnostic", line.substring(0, Math.min(1024, line.length())));
                    continue;
                }
                JsonNode frame = json.readTree(line.substring(3));
                JsonNode data = frame.required("data");
                String kind = frame.required("type").textValue();
                switch (kind) {
                    case "event" -> {
                        if (++events > 1500 || data.path("seq").asInt() != events)
                            throw new IOException("实验事件序号错误");
                        send.accept(kind, data);
                    }
                    case "environment" -> {
                        send.accept(kind, data);
                        if (Set.of("g1", "memory-leak", "runtime-areas", "jit").contains(plan.id()) && probe == null) {
                            Path target = dir;
                            probe = CompletableFuture.supplyAsync(() -> diagnostic(ticket, target),
                                task -> Thread.startVirtualThread(task));
                        }
                    }
                    case "sample" -> send.accept(kind, data);
                    case "problem" -> error = data.asText();
                    case "result" -> result = events > 0 && events == data.path("count").asInt();
                    default -> throw new IOException("未知实验消息");
                }
            }
            int exit = child.waitFor();
            alarm.cancel(false);
            if (probe != null) {
                String out = probe.get(2500, TimeUnit.MILLISECONDS);
                if (!out.isBlank()) send.accept("diagnostic", out);
            }
            for (var gc : GcLog.read(dir)) send.accept("gc", gc);
            if (exit == 0 && result && error == null) status = "completed";
            else if (error == null) error = "子 JVM 未完整结束（退出码 " + exit + "）";
        } catch (Exception e) {
            if (e instanceof InterruptedException) Thread.currentThread().interrupt();
            if (error == null) error = "实验中断 · " + e.getClass().getSimpleName();
        } finally {
            if (alarm != null) alarm.cancel(false);
            awaitExit(ticket.tool);
            awaitExit(ticket.child);
            if (probe != null && !probe.isDone()) {
                try { probe.get(2, TimeUnit.SECONDS); } catch (Exception ignored) { probe.cancel(true); }
            }
            if (ticket.reason() != null) {
                status = ticket.reason();
                error = switch (status) {
                    case "timeout" -> "达到实验超时上限，子 JVM 已终止";
                    case "output-limit" -> "实验输出超限，子 JVM 已终止";
                    default -> "实验已停止";
                };
            }
            try {
                cleanup(dir);
            } catch (IOException e) {
                status = "failed";
                error = "临时文件清理失败，请关闭占用文件的程序";
            } finally {
                current.compareAndSet(ticket, null);
                ticket.cleaned.countDown();
            }
        }
        var end = new LinkedHashMap<String, Object>();
        end.put("status", status);
        end.put("durationMs", (System.nanoTime() - started) / 1_000_000.0);
        end.put("eventCount", events);
        if (error != null) end.put("error", error);
        send.accept("end", end);
    }
}
