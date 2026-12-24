package com.rushpoint.game;

import android.content.Context;
import android.content.res.AssetManager;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.view.WindowManager;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.Comparator;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Embedded HTTP static + RFC 6455 WebSocket host server for RUSHPOINT Android local multiplayer.
 *
 * Serves the exact bundled web client (assets/public/) over http://<phone-ip>:<port> so friends
 * with OR without the APK can scan the lobby QR code and join over Wi-Fi or a mobile hotspot,
 * while relaying WebSocket frames to the host phone's in-app JS RoomManager engine.
 */
@CapacitorPlugin(name = "RushpointHost")
public class RushpointHostPlugin extends Plugin {
    private static final String WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
    private static final int MAX_WS_CLIENTS = 12;
    private static final int MAX_WS_PAYLOAD_BYTES = 8192;
    private static final int MAX_HTTP_HEADER_BYTES = 16384;

    private final Object lifecycleLock = new Object();
    private final ConcurrentHashMap<Integer, WsClient> clients = new ConcurrentHashMap<>();
    private final AtomicInteger nextClientId = new AtomicInteger(1);
    private final AtomicBoolean running = new AtomicBoolean(false);
    private volatile int activeRooms = 0;
    private volatile int boundPort = 0;
    private volatile String selectedLanIp = null;

    private ServerSocket serverSocket = null;
    private Thread acceptThread = null;
    private ExecutorService clientPool = null;
    private WifiManager.WifiLock wifiLock = null;
    private PowerManager.WakeLock wakeLock = null;

    private static final class LanEntry {
        final String name;
        final String address;
        final int score;
        final boolean preferred;

        LanEntry(String name, String address, int score, boolean preferred) {
            this.name = name;
            this.address = address;
            this.score = score;
            this.preferred = preferred;
        }
    }

    private static final class WsClient {
        final int id;
        final Socket socket;
        final BufferedOutputStream out;
        final Object writeLock = new Object();
        final AtomicBoolean closed = new AtomicBoolean(false);

        WsClient(int id, Socket socket, BufferedOutputStream out) {
            this.id = id;
            this.socket = socket;
            this.out = out;
        }

        void sendText(String text) throws IOException {
            byte[] payload = text.getBytes(StandardCharsets.UTF_8);
            sendFrame(0x1, payload);
        }

        void sendPong(byte[] payload) throws IOException {
            sendFrame(0xA, payload);
        }

        void sendClose(int code, String reason) {
            if (!closed.compareAndSet(false, true)) return;
            try {
                byte[] reasonBytes = reason == null ? new byte[0] : reason.getBytes(StandardCharsets.UTF_8);
                byte[] payload = new byte[2 + reasonBytes.length];
                payload[0] = (byte) ((code >> 8) & 0xFF);
                payload[1] = (byte) (code & 0xFF);
                System.arraycopy(reasonBytes, 0, payload, 2, reasonBytes.length);
                sendFrameRaw(0x8, payload);
            } catch (IOException ignored) {
                // Socket may already be broken
            } finally {
                try { socket.close(); } catch (IOException ignored) {}
            }
        }

        void sendFrame(int opcode, byte[] payload) throws IOException {
            if (closed.get()) throw new IOException("Socket closed");
            sendFrameRaw(opcode, payload);
        }

        private void sendFrameRaw(int opcode, byte[] payload) throws IOException {
            int len = payload.length;
            synchronized (writeLock) {
                out.write(0x80 | (opcode & 0x0F));
                if (len <= 125) {
                    out.write(len);
                } else if (len <= 65535) {
                    out.write(126);
                    out.write((len >> 8) & 0xFF);
                    out.write(len & 0xFF);
                } else {
                    out.write(127);
                    long l = len;
                    for (int shift = 56; shift >= 0; shift -= 8) {
                        out.write((int) ((l >> shift) & 0xFF));
                    }
                }
                if (len > 0) {
                    out.write(payload);
                }
                out.flush();
            }
        }

        void forceClose() {
            if (!closed.compareAndSet(false, true)) return;
            try { socket.close(); } catch (IOException ignored) {}
        }
    }

    @PluginMethod
    public void getLanInterfaces(PluginCall call) {
        List<LanEntry> list = discoverLanInterfaces();
        String picked = resolveSelectedIp(list);
        JSObject ret = new JSObject();
        ret.put("selectedIp", picked != null ? picked : JSONObject.NULL);
        ret.put("interfaces", toJsArray(list));
        call.resolve(ret);
    }

    @PluginMethod
    public void setSelectedLanIp(PluginCall call) {
        String addr = call.getString("address", "").trim();
        List<LanEntry> list = discoverLanInterfaces();
        boolean valid = false;
        for (LanEntry e : list) {
            if (e.address.equals(addr)) {
                valid = true;
                break;
            }
        }
        if (!valid) {
            call.reject("Selected IP is not an active local IPv4 interface.");
            return;
        }
        selectedLanIp = addr;
        JSObject ret = new JSObject();
        ret.put("selectedIp", selectedLanIp);
        call.resolve(ret);
    }

    @PluginMethod
    public void setServerMeta(PluginCall call) {
        Integer rooms = call.getInt("activeRooms");
        if (rooms != null && rooms >= 0) {
            activeRooms = rooms;
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void startServer(PluginCall call) {
        int requestedPort = call.getInt("port", 3000);
        if (requestedPort < 0 || requestedPort > 65535) requestedPort = 3000;

        synchronized (lifecycleLock) {
            if (running.get() && serverSocket != null && !serverSocket.isClosed()) {
                List<LanEntry> list = discoverLanInterfaces();
                String picked = resolveSelectedIp(list);
                JSObject ret = new JSObject();
                ret.put("port", boundPort);
                ret.put("selectedIp", picked != null ? picked : JSONObject.NULL);
                ret.put("interfaces", toJsArray(list));
                call.resolve(ret);
                return;
            }

            ServerSocket bound = null;
            IOException lastErr = null;
            if (requestedPort == 0) {
                try {
                    bound = createServerSocket(0);
                } catch (IOException e) {
                    lastErr = e;
                }
            } else {
                for (int p = requestedPort; p <= Math.min(65535, requestedPort + 10); p++) {
                    try {
                        bound = createServerSocket(p);
                        break;
                    } catch (IOException e) {
                        lastErr = e;
                    }
                }
            }

            if (bound == null) {
                call.reject("Could not bind local host server port: " + (lastErr != null ? lastErr.getMessage() : "unknown error"));
                return;
            }

            serverSocket = bound;
            boundPort = bound.getLocalPort();
            running.set(true);
            clientPool = Executors.newCachedThreadPool();
            acquireLocks();

            final ServerSocket srv = bound;
            acceptThread = new Thread(() -> acceptLoop(srv), "rushpoint-host-accept");
            acceptThread.setDaemon(true);
            acceptThread.start();
        }

        List<LanEntry> list = discoverLanInterfaces();
        String picked = resolveSelectedIp(list);
        JSObject ret = new JSObject();
        ret.put("port", boundPort);
        ret.put("selectedIp", picked != null ? picked : JSONObject.NULL);
        ret.put("interfaces", toJsArray(list));
        call.resolve(ret);
    }

    private ServerSocket createServerSocket(int port) throws IOException {
        ServerSocket ss = new ServerSocket();
        ss.setReuseAddress(true);
        ss.bind(new InetSocketAddress("0.0.0.0", port), 32);
        return ss;
    }

    @PluginMethod
    public void stopServer(PluginCall call) {
        stopInternal();
        JSObject ret = new JSObject();
        ret.put("stopped", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void sendWs(PluginCall call) {
        Integer id = call.getInt("id");
        String data = call.getString("data");
        if (id == null || data == null) {
            call.resolve(new JSObject().put("ok", false));
            return;
        }
        WsClient client = clients.get(id);
        if (client == null || client.closed.get()) {
            call.resolve(new JSObject().put("ok", false));
            return;
        }
        try {
            client.sendText(data);
            call.resolve(new JSObject().put("ok", true));
        } catch (IOException e) {
            removeAndNotifyClose(client);
            call.resolve(new JSObject().put("ok", false));
        }
    }

    @PluginMethod
    public void sendWsBatch(PluginCall call) {
        JSArray items = call.getArray("items");
        if (items != null) {
            for (int i = 0; i < items.length(); i++) {
                try {
                    JSONObject obj = items.getJSONObject(i);
                    int id = obj.getInt("id");
                    String data = obj.getString("data");
                    WsClient client = clients.get(id);
                    if (client != null && !client.closed.get()) {
                        try {
                            client.sendText(data);
                        } catch (IOException e) {
                            removeAndNotifyClose(client);
                        }
                    }
                } catch (Exception ignored) {
                    // Ignore malformed item
                }
            }
        }
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void closeWs(PluginCall call) {
        Integer id = call.getInt("id");
        int code = call.getInt("code", 1000);
        String reason = call.getString("reason", "");
        if (id != null) {
            WsClient client = clients.remove(id);
            if (client != null) {
                client.sendClose(code, reason);
            }
        }
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void setKeepScreenOn(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", true));
        if (getActivity() != null) {
            getActivity().runOnUiThread(() -> {
                if (enabled) {
                    getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                } else {
                    getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            });
        }
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void vibrate(PluginCall call) {
        int ms = call.getInt("ms", 18);
        ms = Math.max(5, Math.min(120, ms));
        try {
            Vibrator v = (Vibrator) getContext().getSystemService(Context.VIBRATOR_SERVICE);
            if (v != null && v.hasVibrator()) {
                v.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE));
            }
        } catch (Exception ignored) {}
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void exitApp(PluginCall call) {
        if (getActivity() != null) {
            getActivity().runOnUiThread(() -> getActivity().finish());
        }
        call.resolve(new JSObject().put("ok", true));
    }

    @Override
    protected void handleOnDestroy() {
        stopInternal();
        super.handleOnDestroy();
    }

    private void stopInternal() {
        synchronized (lifecycleLock) {
            running.set(false);
            if (serverSocket != null) {
                try { serverSocket.close(); } catch (IOException ignored) {}
                serverSocket = null;
            }
            for (WsClient c : clients.values()) {
                c.sendClose(1001, "Host stopped");
            }
            clients.clear();
            if (clientPool != null) {
                clientPool.shutdownNow();
                clientPool = null;
            }
            acceptThread = null;
            boundPort = 0;
            activeRooms = 0;
            releaseLocks();
        }
    }

    private void acquireLocks() {
        try {
            Context ctx = getContext().getApplicationContext();
            WifiManager wm = (WifiManager) ctx.getSystemService(Context.WIFI_SERVICE);
            if (wm != null && wifiLock == null) {
                int mode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                    ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                    : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
                wifiLock = wm.createWifiLock(mode, "rushpoint:lan-host");
                wifiLock.setReferenceCounted(false);
                wifiLock.acquire();
            }
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            if (pm != null && wakeLock == null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "rushpoint:lan-host-cpu");
                wakeLock.setReferenceCounted(false);
                wakeLock.acquire(4 * 60 * 60 * 1000L);
            }
        } catch (Exception ignored) {
            // Non-fatal if OS restricts lock acquisition
        }
    }

    private void releaseLocks() {
        try {
            if (wifiLock != null && wifiLock.isHeld()) wifiLock.release();
        } catch (Exception ignored) {}
        wifiLock = null;
        try {
            if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        } catch (Exception ignored) {}
        wakeLock = null;
    }

    private void acceptLoop(ServerSocket srv) {
        while (running.get() && !srv.isClosed()) {
            try {
                Socket sock = srv.accept();
                ExecutorService pool = clientPool;
                if (pool == null || pool.isShutdown()) {
                    sock.close();
                    break;
                }
                pool.execute(() -> handleConnection(sock));
            } catch (IOException e) {
                if (!running.get() || srv.isClosed()) break;
            }
        }
    }

    private void handleConnection(Socket socket) {
        try {
            socket.setTcpNoDelay(true);
            socket.setSoTimeout(15000);
            BufferedInputStream in = new BufferedInputStream(socket.getInputStream(), 8192);
            BufferedOutputStream out = new BufferedOutputStream(socket.getOutputStream(), 8192);

            String headerBlock = readHttpHeaders(in);
            if (headerBlock == null || headerBlock.isEmpty()) {
                socket.close();
                return;
            }

            String[] lines = headerBlock.split("\r\n");
            String[] reqParts = lines[0].split(" ");
            if (reqParts.length < 2) {
                writeSimpleHttp(out, 400, "Bad Request", "text/plain", "Bad Request".getBytes(StandardCharsets.UTF_8), false);
                socket.close();
                return;
            }

            String method = reqParts[0].toUpperCase(Locale.ROOT);
            String rawTarget = reqParts[1];
            int qIdx = rawTarget.indexOf('?');
            String rawPath = qIdx >= 0 ? rawTarget.substring(0, qIdx) : rawTarget;

            Map<String, String> headers = new HashMap<>();
            for (int i = 1; i < lines.length; i++) {
                int c = lines[i].indexOf(':');
                if (c > 0) {
                    headers.put(lines[i].substring(0, c).trim().toLowerCase(Locale.ROOT), lines[i].substring(c + 1).trim());
                }
            }

            if ("OPTIONS".equals(method)) {
                writeCorsPreflight(out);
                socket.close();
                return;
            }

            String upgrade = headers.getOrDefault("upgrade", "");
            if ("/ws".equals(rawPath) && "websocket".equalsIgnoreCase(upgrade)) {
                handleWebSocket(socket, in, out, headers);
                return;
            }

            if (!"GET".equals(method) && !"HEAD".equals(method)) {
                writeSimpleHttp(out, 405, "Method Not Allowed", "text/plain", "Method Not Allowed".getBytes(StandardCharsets.UTF_8), "HEAD".equals(method));
                socket.close();
                return;
            }

            boolean headOnly = "HEAD".equals(method);
            if ("/healthz".equals(rawPath)) {
                JSONObject json = new JSONObject();
                json.put("status", "ok");
                json.put("mode", "lan");
                json.put("host", "android");
                json.put("activeRooms", activeRooms);
                json.put("maxRooms", 1);
                json.put("port", boundPort);
                writeSimpleHttp(out, 200, "OK", "application/json; charset=utf-8", json.toString().getBytes(StandardCharsets.UTF_8), headOnly, "no-store", true);
                socket.close();
                return;
            }

            if ("/api/server-info".equals(rawPath)) {
                List<LanEntry> list = discoverLanInterfaces();
                String picked = resolveSelectedIp(list);
                JSONArray ifArr = new JSONArray();
                for (LanEntry e : list) {
                    JSONObject o = new JSONObject();
                    o.put("name", e.name);
                    o.put("address", e.address);
                    o.put("preferred", e.preferred);
                    ifArr.put(o);
                }
                JSONObject json = new JSONObject();
                json.put("mode", "lan");
                json.put("selectedLanIp", picked != null ? picked : JSONObject.NULL);
                json.put("lanInterfaces", ifArr);
                json.put("port", boundPort);
                json.put("publicOrigin", JSONObject.NULL);
                json.put("maxRooms", 1);
                json.put("activeRooms", activeRooms);
                json.put("version", 1);
                json.put("otherHostHint", "Hosted on an Android phone over local Wi-Fi or hotspot. Scan the lobby QR code from any phone or laptop on the same network.");
                writeSimpleHttp(out, 200, "OK", "application/json; charset=utf-8", json.toString().getBytes(StandardCharsets.UTF_8), headOnly, "no-store", true);
                socket.close();
                return;
            }

            serveAsset(out, rawPath, headOnly);
            socket.close();
        } catch (Exception ignored) {
            try { socket.close(); } catch (IOException ignored2) {}
        }
    }

    private void handleWebSocket(Socket socket, InputStream in, BufferedOutputStream out, Map<String, String> headers) throws Exception {
        if (clients.size() >= MAX_WS_CLIENTS) {
            writeSimpleHttp(out, 503, "Service Unavailable", "text/plain", "Server full".getBytes(StandardCharsets.UTF_8), false);
            socket.close();
            return;
        }
        String wsKey = headers.get("sec-websocket-key");
        if (wsKey == null || wsKey.isEmpty()) {
            writeSimpleHttp(out, 400, "Bad Request", "text/plain", "Missing Sec-WebSocket-Key".getBytes(StandardCharsets.UTF_8), false);
            socket.close();
            return;
        }

        MessageDigest sha1 = MessageDigest.getInstance("SHA-1");
        byte[] digest = sha1.digest((wsKey + WS_GUID).getBytes(StandardCharsets.ISO_8859_1));
        String accept = Base64.getEncoder().encodeToString(digest);

        String response = "HTTP/1.1 101 Switching Protocols\r\n"
            + "Upgrade: websocket\r\n"
            + "Connection: Upgrade\r\n"
            + "Sec-WebSocket-Accept: " + accept + "\r\n"
            + "\r\n";
        out.write(response.getBytes(StandardCharsets.ISO_8859_1));
        out.flush();

        // Clear header read timeout for persistent real-time gameplay socket
        socket.setSoTimeout(0);

        int id = nextClientId.getAndIncrement();
        WsClient client = new WsClient(id, socket, out);
        clients.put(id, client);

        JSObject openEvent = new JSObject();
        openEvent.put("id", id);
        notifyListeners("wsOpen", openEvent);

        try {
            ByteArrayOutputStream fragBuf = null;
            int fragOpcode = 0;

            while (running.get() && !client.closed.get()) {
                int b0 = in.read();
                if (b0 < 0) break;
                int b1 = in.read();
                if (b1 < 0) break;

                boolean fin = (b0 & 0x80) != 0;
                int opcode = b0 & 0x0F;
                boolean masked = (b1 & 0x80) != 0;
                long payloadLen = b1 & 0x7F;

                if (payloadLen == 126) {
                    payloadLen = ((long) readUnsignedByte(in) << 8) | readUnsignedByte(in);
                } else if (payloadLen == 127) {
                    payloadLen = 0;
                    for (int i = 0; i < 8; i++) {
                        payloadLen = (payloadLen << 8) | readUnsignedByte(in);
                    }
                }

                if (!masked || payloadLen < 0 || payloadLen > MAX_WS_PAYLOAD_BYTES) {
                    client.sendClose(1009, "Invalid frame or payload too large");
                    break;
                }

                byte[] mask = new byte[4];
                readFully(in, mask, 4);
                byte[] data = new byte[(int) payloadLen];
                if (payloadLen > 0) {
                    readFully(in, data, (int) payloadLen);
                    for (int i = 0; i < data.length; i++) {
                        data[i] ^= mask[i & 3];
                    }
                }

                if (opcode == 0x8) {
                    client.sendClose(1000, "");
                    break;
                } else if (opcode == 0x9) {
                    client.sendPong(data);
                } else if (opcode == 0xA) {
                    // Pong received
                } else if (opcode == 0x1 || opcode == 0x0) {
                    if (opcode == 0x1) {
                        if (fin) {
                            fragBuf = null;
                            String text = new String(data, StandardCharsets.UTF_8);
                            JSObject ev = new JSObject();
                            ev.put("id", id);
                            ev.put("data", text);
                            notifyListeners("wsMessage", ev);
                        } else {
                            fragOpcode = 0x1;
                            fragBuf = new ByteArrayOutputStream(data.length);
                            fragBuf.write(data);
                        }
                    } else if (fragBuf != null && fragOpcode == 0x1) {
                        if (fragBuf.size() + data.length > MAX_WS_PAYLOAD_BYTES) {
                            client.sendClose(1009, "Message too large");
                            break;
                        }
                        fragBuf.write(data);
                        if (fin) {
                            String text = new String(fragBuf.toByteArray(), StandardCharsets.UTF_8);
                            fragBuf = null;
                            JSObject ev = new JSObject();
                            ev.put("id", id);
                            ev.put("data", text);
                            notifyListeners("wsMessage", ev);
                        }
                    }
                } else if (opcode == 0x2) {
                    client.sendClose(1003, "Binary messages not supported");
                    break;
                }
            }
        } catch (IOException ignored) {
            // Normal disconnect or network loss
        } finally {
            removeAndNotifyClose(client);
        }
    }

    private void removeAndNotifyClose(WsClient client) {
        boolean removed = clients.remove(client.id, client);
        client.forceClose();
        if (removed) {
            JSObject closeEvent = new JSObject();
            closeEvent.put("id", client.id);
            notifyListeners("wsClose", closeEvent);
        }
    }

    private void serveAsset(OutputStream out, String rawPath, boolean headOnly) throws IOException {
        String decoded;
        try {
            decoded = URLDecoder.decode(rawPath, StandardCharsets.UTF_8.name());
        } catch (Exception e) {
            writeSimpleHttp(out, 400, "Bad Request", "text/plain", "Bad Path".getBytes(StandardCharsets.UTF_8), headOnly);
            return;
        }
        if (decoded.contains("..") || decoded.contains("\\") || decoded.indexOf('\0') >= 0) {
            writeSimpleHttp(out, 403, "Forbidden", "text/plain", "Forbidden".getBytes(StandardCharsets.UTF_8), headOnly);
            return;
        }

        String rel = decoded.startsWith("/") ? decoded.substring(1) : decoded;
        if (rel.isEmpty()) rel = "index.html";

        AssetManager am = getContext().getAssets();
        String assetPath = "public/" + rel;
        byte[] bytes = tryReadAsset(am, assetPath);
        boolean isSpaFallback = false;

        if (bytes == null) {
            // SPA fallback only for non-file routes (no extension) so missing assets return 404
            String lastSeg = rel.contains("/") ? rel.substring(rel.lastIndexOf('/') + 1) : rel;
            if (!lastSeg.contains(".")) {
                bytes = tryReadAsset(am, "public/index.html");
                rel = "index.html";
                isSpaFallback = true;
            }
        }

        if (bytes == null) {
            writeSimpleHttp(out, 404, "Not Found", "text/plain", "Not Found".getBytes(StandardCharsets.UTF_8), headOnly);
            return;
        }

        String mime = guessMime(rel);
        String cache = isSpaFallback || rel.equals("index.html")
            ? "no-cache"
            : rel.startsWith("assets/")
            ? "public, max-age=31536000, immutable"
            : rel.startsWith("audio/")
            ? "public, max-age=86400"
            : "no-cache";
        writeSimpleHttp(out, 200, "OK", mime, bytes, headOnly, cache, false);
    }

    private byte[] tryReadAsset(AssetManager am, String assetPath) {
        try (InputStream is = am.open(assetPath); ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = is.read(buf)) >= 0) {
                baos.write(buf, 0, n);
            }
            return baos.toByteArray();
        } catch (IOException e) {
            return null;
        }
    }

    private static String guessMime(String rel) {
        String lower = rel.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".html")) return "text/html; charset=utf-8";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript; charset=utf-8";
        if (lower.endsWith(".css")) return "text/css; charset=utf-8";
        if (lower.endsWith(".json")) return "application/json; charset=utf-8";
        if (lower.endsWith(".woff2")) return "font/woff2";
        if (lower.endsWith(".woff")) return "font/woff";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".mp3")) return "audio/mpeg";
        if (lower.endsWith(".wav")) return "audio/wav";
        if (lower.endsWith(".ogg")) return "audio/ogg";
        if (lower.endsWith(".txt")) return "text/plain; charset=utf-8";
        return "application/octet-stream";
    }

    private static String readHttpHeaders(InputStream in) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream(512);
        int state = 0;
        while (buf.size() < MAX_HTTP_HEADER_BYTES) {
            int b = in.read();
            if (b < 0) return buf.size() == 0 ? null : buf.toString(StandardCharsets.ISO_8859_1.name());
            buf.write(b);
            if ((state == 0 && b == '\r') || (state == 2 && b == '\r')) state++;
            else if ((state == 1 && b == '\n') || (state == 3 && b == '\n')) state++;
            else if (b == '\r') state = 1;
            else state = 0;
            if (state == 4) break;
        }
        return buf.toString(StandardCharsets.ISO_8859_1.name());
    }

    private static void writeCorsPreflight(OutputStream out) throws IOException {
        String resp = "HTTP/1.1 204 No Content\r\n"
            + "Access-Control-Allow-Origin: *\r\n"
            + "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n"
            + "Access-Control-Allow-Headers: Content-Type\r\n"
            + "Connection: close\r\n"
            + "\r\n";
        out.write(resp.getBytes(StandardCharsets.ISO_8859_1));
        out.flush();
    }

    private static void writeSimpleHttp(OutputStream out, int code, String status, String mime, byte[] body, boolean headOnly) throws IOException {
        writeSimpleHttp(out, code, status, mime, body, headOnly, "no-store", false);
    }

    private static void writeSimpleHttp(OutputStream out, int code, String status, String mime, byte[] body, boolean headOnly, String cacheControl, boolean cors) throws IOException {
        StringBuilder sb = new StringBuilder(256);
        sb.append("HTTP/1.1 ").append(code).append(' ').append(status).append("\r\n");
        sb.append("Content-Type: ").append(mime).append("\r\n");
        sb.append("Content-Length: ").append(body.length).append("\r\n");
        sb.append("Cache-Control: ").append(cacheControl).append("\r\n");
        sb.append("X-Content-Type-Options: nosniff\r\n");
        sb.append("Referrer-Policy: same-origin\r\n");
        sb.append("X-Frame-Options: DENY\r\n");
        if (cors) {
            sb.append("Access-Control-Allow-Origin: *\r\n");
        }
        sb.append("Connection: close\r\n\r\n");
        out.write(sb.toString().getBytes(StandardCharsets.ISO_8859_1));
        if (!headOnly && body.length > 0) {
            out.write(body);
        }
        out.flush();
    }

    private static int readUnsignedByte(InputStream in) throws IOException {
        int b = in.read();
        if (b < 0) throw new EOFException();
        return b & 0xFF;
    }

    private static void readFully(InputStream in, byte[] dst, int len) throws IOException {
        int off = 0;
        while (off < len) {
            int n = in.read(dst, off, len - off);
            if (n < 0) throw new EOFException();
            off += n;
        }
    }

    private List<LanEntry> discoverLanInterfaces() {
        List<LanEntry> out = new ArrayList<>();
        try {
            Enumeration<NetworkInterface> nics = NetworkInterface.getNetworkInterfaces();
            if (nics == null) return out;
            while (nics.hasMoreElements()) {
                NetworkInterface nic = nics.nextElement();
                if (!nic.isUp() || nic.isLoopback() || nic.isVirtual()) continue;
                String name = nic.getName() == null ? "net" : nic.getName().toLowerCase(Locale.ROOT);
                // Skip cellular / VPN / dummy interfaces
                if (name.startsWith("rmnet") || name.startsWith("ccmni") || name.startsWith("pdp")
                    || name.startsWith("tun") || name.startsWith("ppp") || name.startsWith("dummy")
                    || name.startsWith("v4-rmnet") || name.startsWith("lo")) {
                    continue;
                }
                Enumeration<InetAddress> addrs = nic.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress addr = addrs.nextElement();
                    if (!(addr instanceof Inet4Address) || addr.isLoopbackAddress() || addr.isLinkLocalAddress()) {
                        continue;
                    }
                    String ip = addr.getHostAddress();
                    if (ip == null || ip.startsWith("127.") || ip.equals("0.0.0.0")) continue;

                    int score = 10;
                    if (name.startsWith("ap") || name.startsWith("swlan") || name.startsWith("softap")
                        || name.startsWith("tether") || name.startsWith("rndis") || name.equals("wlan1") || name.equals("wlan2")) {
                        score = 100; // Phone mobile hotspot interface (highest priority)
                    } else if (name.startsWith("wlan") || name.startsWith("wifi")) {
                        score = 80; // Connected Wi-Fi
                    } else if (name.startsWith("eth")) {
                        score = 70;
                    }
                    if (ip.startsWith("192.168.43.") || ip.startsWith("192.168.137.")) {
                        score += 15; // Classic Android/Windows hotspot subnet
                    } else if (ip.startsWith("192.168.") || ip.startsWith("10.") || is172Private(ip)) {
                        score += 5;
                    }
                    out.add(new LanEntry(nic.getName(), ip, score, false));
                }
            }
        } catch (Exception ignored) {}

        Collections.sort(out, Comparator.comparingInt((LanEntry e) -> -e.score).thenComparing(e -> e.address));
        List<LanEntry> tagged = new ArrayList<>(out.size());
        for (int i = 0; i < out.size(); i++) {
            LanEntry e = out.get(i);
            tagged.add(new LanEntry(e.name, e.address, e.score, i == 0));
        }
        return tagged;
    }

    private static boolean is172Private(String ip) {
        if (!ip.startsWith("172.")) return false;
        String[] parts = ip.split("\\.");
        if (parts.length < 2) return false;
        try {
            int b = Integer.parseInt(parts[1]);
            return b >= 16 && b <= 31;
        } catch (NumberFormatException e) {
            return false;
        }
    }

    private String resolveSelectedIp(List<LanEntry> list) {
        if (selectedLanIp != null) {
            for (LanEntry e : list) {
                if (e.address.equals(selectedLanIp)) return selectedLanIp;
            }
        }
        if (!list.isEmpty()) {
            selectedLanIp = list.get(0).address;
            return selectedLanIp;
        }
        return null;
    }

    private static JSArray toJsArray(List<LanEntry> list) {
        JSArray arr = new JSArray();
        for (LanEntry e : list) {
            JSObject obj = new JSObject();
            obj.put("name", e.name);
            obj.put("address", e.address);
            obj.put("preferred", e.preferred);
            arr.put(obj);
        }
        return arr;
    }
}
