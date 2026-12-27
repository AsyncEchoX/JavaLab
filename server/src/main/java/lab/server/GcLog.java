package lab.server;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import java.util.regex.Pattern;

/** Parser for our own JDK 21 -Xlog:gc:...:uptime,level,tags output. Unmatched rows are preserved. */
final class GcLog {
    private static final Pattern TIME = Pattern.compile("^\\[([\\d.,]+)s\\]");
    private static final Pattern EVENT = Pattern.compile("GC\\((\\d+)\\)\\s+(.+?)\\s+(\\d+)([BKMG])->(\\d+)([BKMG])\\((\\d+)([BKMG])\\)\\s+([\\d.,]+)ms");
    private static double number(String input) { return Double.parseDouble(input.replace(',', '.')); }
    private static long bytes(String size, String unit) {
        return Long.parseLong(size) << (10 * "BKMG".indexOf(unit));
    }

    static Map<String, Object> parse(String row) {
        var parsed = new LinkedHashMap<String, Object>();
        parsed.put("raw", row);
        var time = TIME.matcher(row);
        if (time.find()) parsed.put("uptimeMs", number(time.group(1)) * 1_000);
        var m = EVENT.matcher(row);
        if (m.find()) {
            parsed.put("id", Integer.parseInt(m.group(1)));
            parsed.put("phase", m.group(2));
            parsed.put("before", bytes(m.group(3), m.group(4)));
            parsed.put("after", bytes(m.group(5), m.group(6)));
            parsed.put("capacity", bytes(m.group(7), m.group(8)));
            parsed.put("pauseMs", number(m.group(9)));
        }
        return parsed;
    }

    static List<Map<String, Object>> read(Path dir) throws IOException {
        var rows = new ArrayList<Map<String, Object>>();
        for (String name : List.of("gc.log.0", "gc.log")) {
            Path path = dir.resolve(name);
            if (!Files.isRegularFile(path)) continue;
            try (var stream = Files.lines(path, StandardCharsets.UTF_8)) {
                stream.limit(2_048 - rows.size()).forEach(row -> rows.add(parse(row)));
            }
        }
        return rows;
    }
}
