package lab.server;

import jakarta.annotation.PreDestroy;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.IOException;
import java.nio.file.*;
import java.sql.*;
import java.time.Instant;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** Local SQLite only. Notes and preferences never enter an experiment recording. */
@RestController
@RequestMapping("/api/notebook")
final class Notebook {
    record Entry(String note, boolean favorite) {}
    private final Connection db;
    private final ObjectMapper json = new ObjectMapper();

    Notebook() throws SQLException, IOException {
        this(JavaLab.dataDirectory());
    }

    Notebook(Path path) throws SQLException, IOException {
        Files.createDirectories(path);
        db = DriverManager.getConnection("jdbc:sqlite:" + path.resolve("javalab.db"));
        try (var statement = db.createStatement()) {
            statement.execute("PRAGMA busy_timeout=3000");
            statement.execute("CREATE TABLE IF NOT EXISTS preferences(id INTEGER PRIMARY KEY, payload TEXT NOT NULL)");
            statement.execute("CREATE TABLE IF NOT EXISTS notebook(" +
                "experiment TEXT PRIMARY KEY,note TEXT NOT NULL,favorite INTEGER NOT NULL,updated TEXT NOT NULL)");
        }
    }

    @GetMapping synchronized Map<String, Entry> list() throws SQLException {
        var entries = new LinkedHashMap<String, Entry>();
        try (var query = db.prepareStatement("SELECT experiment, note, favorite FROM notebook ORDER BY updated DESC");
             var rows = query.executeQuery()) {
            while (rows.next()) entries.put(rows.getString(1), new Entry(rows.getString(2), rows.getBoolean(3)));
        }
        return entries;
    }

    @PutMapping("/{id}") synchronized Entry save(@PathVariable String id, @RequestBody Entry entry) throws SQLException {
        if (!ExperimentPlan.known(id) || entry.note() == null || entry.note().length() > 12_000)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        try (var update = db.prepareStatement(
            "INSERT INTO notebook(experiment,note,favorite,updated) VALUES (?,?,?,?) ON CONFLICT(experiment)" +
            " DO UPDATE SET note=excluded.note, favorite=excluded.favorite, updated=excluded.updated")) {
            update.setString(1, id);
            update.setString(2, entry.note());
            update.setBoolean(3, entry.favorite());
            update.setString(4, Instant.now().toString());
            update.executeUpdate();
        }
        return entry;
    }

    @GetMapping("/settings") synchronized ObjectNode settings() throws SQLException, IOException {
        try (var query = db.prepareStatement("SELECT payload FROM preferences WHERE id=1");
             var rows = query.executeQuery()) {
            return rows.next() ? json.readValue(rows.getString(1), ObjectNode.class) : json.createObjectNode();
        }
    }

    @PutMapping("/settings") synchronized ObjectNode saveSettings(@RequestBody ObjectNode payload) throws SQLException {
        if (payload.size() > 32 || payload.toString().length() > 8000)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        try (var update = db.prepareStatement("INSERT OR REPLACE INTO preferences(id, payload) VALUES(1, ?)")) {
            update.setString(1, payload.toString());
            update.executeUpdate();
        }
        return payload;
    }

    @PreDestroy synchronized void close() throws SQLException { db.close(); }
}
