package lab.worker;

import com.sun.management.OperatingSystemMXBean;

import java.lang.management.ManagementFactory;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.function.BiConsumer;

/** Only alive inside an experiment JVM. The application never polls an idle VM. */
final class Telemetry implements AutoCloseable {
    private final ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor(
        Thread.ofPlatform().name("JavaLab-JMX").daemon().factory());
    private final Trace trace;
    private boolean closed;
    private final BiConsumer<String, Object> output;

    Telemetry(Trace trace, BiConsumer<String, Object> output) {
        this.trace = trace;
        this.output = output;
        var runtime = ManagementFactory.getRuntimeMXBean();
        var info = new LinkedHashMap<String, Object>();
        info.put("os", System.getProperty("os.name"));
        info.put("osVersion", System.getProperty("os.version"));
        info.put("arch", System.getProperty("os.arch"));
        info.put("java", System.getProperty("java.runtime.version"));
        info.put("vendor", System.getProperty("java.vendor"));
        info.put("vm", runtime.getVmName());
        info.put("processors", Runtime.getRuntime().availableProcessors());
        info.put("heapMaxBytes", Runtime.getRuntime().maxMemory());
        info.put("collectors", ManagementFactory.getGarbageCollectorMXBeans().stream().map(b -> b.getName()).toList());
        // Only publish non-sensitive VM parameters, never paths, tokens or the command line.
        info.put("flags", runtime.getInputArguments().stream()
            .filter(a -> a.startsWith("-X") || a.startsWith("--add-") || a.startsWith("-Djdk.virtualThreadScheduler"))
            .toList());
        output.accept("environment", info);
        sample();
        timer.scheduleWithFixedDelay(this::sample, 200, 200, TimeUnit.MILLISECONDS);
    }

    private synchronized void sample() {
        if (closed) return;
        var memory = ManagementFactory.getMemoryMXBean();
        var threads = ManagementFactory.getThreadMXBean();
        var heap = memory.getHeapMemoryUsage();
        var sample = new LinkedHashMap<String, Object>();
        sample.put("atMs", trace.elapsedMs());
        sample.put("heapUsed", heap.getUsed());
        sample.put("heapCommitted", heap.getCommitted());
        sample.put("nonHeapUsed", memory.getNonHeapMemoryUsage().getUsed());
        sample.put("threads", threads.getThreadCount());
        sample.put("peak", threads.getPeakThreadCount());
        sample.put("daemon", threads.getDaemonThreadCount());
        sample.put("classes", ManagementFactory.getClassLoadingMXBean().getLoadedClassCount());
        long gcCount = 0, gcMs = 0;
        for (var gc : ManagementFactory.getGarbageCollectorMXBeans()) {
            gcCount += Math.max(0, gc.getCollectionCount());
            gcMs += Math.max(0, gc.getCollectionTime());
        }
        sample.put("gcCount", gcCount);
        sample.put("gcMs", gcMs);
        if (ManagementFactory.getOperatingSystemMXBean() instanceof OperatingSystemMXBean os) {
            sample.put("cpuMs", os.getProcessCpuTime() / 1_000_000.0);
        }
        output.accept("sample", sample);
    }

    @Override public synchronized void close() {
        timer.shutdownNow();
        sample();
        closed = true;
    }
}
