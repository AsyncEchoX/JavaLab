package lab.server;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.Map;
import java.util.zip.ZipFile;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** Only the Java platform source archive shipped with this JDK can be read. */
@RestController
class RuntimeSource {
    @GetMapping("/api/source")
    Map<String,String> source(@RequestParam String path) throws IOException {
        if (path.length() > 230 || !path.matches("(?:java|javax|jdk|sun)/(?:[A-Za-z0-9_]+/)+[A-Za-z0-9_$]+\\.java"))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        var file = Path.of(System.getProperty("java.home"), "lib", "src.zip");
        try (var archive = new ZipFile(file.toFile())) {
            var entry = archive.getEntry("java.base/" + path);
            if (entry == null || entry.getSize() > 1_048_576) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
            try (var input = archive.getInputStream(entry)) {
                return Map.of("source", new String(input.readAllBytes(), StandardCharsets.UTF_8),
                    "version", System.getProperty("java.runtime.version"));
            }
        }
    }
}
