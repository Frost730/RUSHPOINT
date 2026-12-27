package com.rushpoint.game;

import android.content.Context;
import android.content.pm.PackageManager;
import android.content.res.AssetManager;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.net.ConnectivityManager;
import android.net.DhcpInfo;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.RouteInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.view.Display;
import android.view.Surface;
import android.view.WindowManager;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.Comparator;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Embedded HTTP static + RFC 6455 WebSocket host server + zero-IP LAN room discovery
 * for RUSHPOINT Android local multiplayer.
 */
@CapacitorPlugin(
    name = "RushpointHost",
    permissions = {
        @Permission(alias = "localNetwork", strings = { "android.permission.ACCESS_LOCAL_NETWORK" })
    }
)
public class RushpointHostPlugin extends Plugin {
    private static final String PERM_LOCAL_NETWORK = "android.permission.ACCESS_LOCAL_NETWORK";
    private static final String WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
    private static final int DISCOVERY_UDP_PORT = 3001;
    private static final int DEFAULT_HTTP_PORT = 3000;
    private static final String DISCOVERY_PROBE = "RUSHPOINT_DISCOVER";
    private static final int MAX_WS_CLIENTS = 12;
    private static final int MAX_WS_PAYLOAD_BYTES = 8192;
    private static final int MAX_HTTP_HEADER_BYTES = 16384;

    private final Object lifecycleLock = new Object();
    private final ConcurrentHashMap<Integer, WsClient> clients = new ConcurrentHashMap<>();
    private final AtomicInteger nextClientId = new AtomicInteger(1);
    private final AtomicBoolean running = new AtomicBoolean(false);
    private volatile int activeRooms = 0;
    private volatile String activeRoomJson = null;
    private volatile int boundPort = 0;
    private volatile String selectedLanIp = null;
    private volatile boolean manualLanOverride = false;

    private ServerSocket serverSocket = null;
    private DatagramSocket discoverySocket = null;
    private Thread acceptThread = null;
    private Thread discoveryListenThread = null;
    private Thread discoveryBeaconThread = null;
    private ExecutorService clientPool = null;
    private WifiManager.WifiLock wifiLock = null;
    private WifiManager.MulticastLock hostMulticastLock = null;
    private PowerManager.WakeLock wakeLock = null;

    // Native gyroscope aiming (100 Hz polling, micro-batched rad deltas, zero battery draw when off/paused)
    private static final int GYRO_SAMPLING_PERIOD_US = 10_000;
    private static final long GYRO_EMIT_INTERVAL_NS = 8_000_000L;
    private static final long GYRO_ROT_REFRESH_NS = 250_000_000L;
    private final Object gyroLock = new Object();
    private SensorManager sensorManager = null;
    private Sensor gyroSensor = null;
    private final AtomicBoolean gyroEnabled = new AtomicBoolean(false);
    private boolean gyroRegistered = false;
    private boolean paused = false;
    private GyroCalibration gyroCorrection = new GyroCalibration();
    private GyroCalibration calibration;
    private PluginCall calibrationCall;
    private final Handler gyroHandler = new Handler(Looper.getMainLooper());
    private final Runnable calibrationTimeout = () -> {
        synchronized (gyroLock) {
            finishCalibrationLocked("timeout");
        }
    };
    private int cachedRotation = Surface.ROTATION_90;
    private long lastRotCheckNs = 0L;
    private long lastGyroNs = 0L;
    private long lastGyroEmitNs = 0L;
    private float gyroAccumYaw = 0f;
    private float gyroAccumPitch = 0f;
    private final SensorEventListener gyroListener = new SensorEventListener() {
        @Override
        public void onSensorChanged(SensorEvent event) {
            if (event.sensor == null || event.sensor.getType() != Sensor.TYPE_GYROSCOPE) return;
            long ts = event.timestamp;
            boolean needRot;
            int rot;
            synchronized (gyroLock) {
                if (!gyroRegistered || paused) return;
                if (calibration != null) {
                    GyroCalibration.Result result = calibration.sample(ts, event.values[0], event.values[1], event.values[2]);
                    if (result == GyroCalibration.Result.READY) {
                        gyroCorrection = calibration;
                        finishCalibrationLocked("ok");
                    } else if (result == GyroCalibration.Result.MOVED) {
                        finishCalibrationLocked("moved");
                    }
                    return;
                }
                if (!gyroEnabled.get()) return;
                needRot = (lastRotCheckNs == 0L || ts - lastRotCheckNs >= GYRO_ROT_REFRESH_NS);
                rot = cachedRotation;
            }
            if (needRot) {
                rot = readDisplayRotation(rot);
            }

            JSObject ev = null;
            synchronized (gyroLock) {
                if (!gyroEnabled.get() || !gyroRegistered || calibration != null) return;
                if (needRot) {
                    cachedRotation = rot;
                    lastRotCheckNs = ts;
                }
                if (lastGyroNs == 0L) {
                    lastGyroNs = ts;
                    lastGyroEmitNs = ts;
                    return;
                }
                float dt = (ts - lastGyroNs) * 1e-9f;
                lastGyroNs = ts;
                if (dt <= 0f || dt > 0.05f) return;

                float wx = gyroCorrection.x(event.values[0]);
                float wy = gyroCorrection.y(event.values[1]);

                // Verified via right-hand 3x3 basis mapping (turn right -> dYaw < 0, tilt up -> dPitch > 0)
                float dYaw;
                float dPitch;
                switch (rot) {
                    case Surface.ROTATION_0:
                        dYaw = wy * dt;
                        dPitch = wx * dt;
                        break;
                    case Surface.ROTATION_180:
                        dYaw = -wy * dt;
                        dPitch = -wx * dt;
                        break;
                    case Surface.ROTATION_270:
                        dYaw = -wx * dt;
                        dPitch = wy * dt;
                        break;
                    case Surface.ROTATION_90:
                    default:
                        dYaw = wx * dt;
                        dPitch = -wy * dt;
                        break;
                }

                gyroAccumYaw += dYaw;
                gyroAccumPitch += dPitch;

                if (ts - lastGyroEmitNs >= GYRO_EMIT_INTERVAL_NS && (gyroAccumYaw != 0f || gyroAccumPitch != 0f)) {
                    lastGyroEmitNs = ts;
                    float outY = gyroAccumYaw;
                    float outP = gyroAccumPitch;
                    gyroAccumYaw = 0f;
                    gyroAccumPitch = 0f;
                    ev = new JSObject();
                    ev.put("dyaw", outY);
                    ev.put("dpitch", outP);
                }
            }
            if (ev != null) {
                notifyListeners("gyro", ev);
            }
        }

        @Override
        public void onAccuracyChanged(Sensor sensor, int accuracy) {}
    };

    private int readDisplayRotation(int fallback) {
        try {
            if (getActivity() != null) {
                Display d = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                    ? getActivity().getDisplay()
                    : getActivity().getWindowManager().getDefaultDisplay();
                if (d != null) return d.getRotation();
            }
        } catch (Exception ignored) {}
        return fallback;
    }

    private static final class LanEntry {
        final String name;
        final String address;
        final String broadcast;
        final int score;
        final boolean preferred;

        LanEntry(String name, String address, String broadcast, int score, boolean preferred) {
            this.name = name;
            this.address = address;
            this.broadcast = broadcast;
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
            sendFrame(0x1, text.getBytes(StandardCharsets.UTF_8));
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
                if (len > 0) out.write(payload);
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
        manualLanOverride = true;
        call.resolve(new JSObject().put("selectedIp", selectedLanIp));
    }

    @PluginMethod
    public void setServerMeta(PluginCall call) {
        Integer rooms = call.getInt("activeRooms");
        if (rooms != null && rooms >= 0) {
            activeRooms = rooms;
        }
        JSObject roomMeta = call.getObject("activeRoom", null);
        activeRoomJson = roomMeta != null ? roomMeta.toString() : null;
        if (activeRooms == 0) {
            activeRoomJson = null;
        }
        // Trigger immediate beacon broadcast whenever a room is created or updated
        if (running.get() && activeRooms > 0) {
            final DatagramSocket ds = discoverySocket;
            if (ds != null && !ds.isClosed() && clientPool != null && !clientPool.isShutdown()) {
                clientPool.execute(() -> sendDiscoveryBeacon(ds, null));
            }
        }
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void bindNetworkForOrigin(PluginCall call) {
        String origin = call.getString("origin", null);
        boolean bound = false;
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getApplicationContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null) {
                if (origin == null || origin.trim().isEmpty()) {
                    cm.bindProcessToNetwork(null);
                } else {
                    String host = new URL(origin.trim()).getHost();
                    if (isPrivateIpv4(host)) {
                        Network match = findMatchingWifiNetwork(host);
                        if (match != null) {
                            bound = cm.bindProcessToNetwork(match);
                        } else {
                            cm.bindProcessToNetwork(null);
                        }
                    } else {
                        cm.bindProcessToNetwork(null);
                    }
                }
            }
        } catch (Exception ignored) {}
        call.resolve(new JSObject().put("bound", bound));
    }

    private boolean isLocalNetworkPermissionDefined() {
        try {
            getContext().getPackageManager().getPermissionInfo(PERM_LOCAL_NETWORK, 0);
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    private boolean hasLocalNetworkAccess() {
        // Only enforced on Android 16+/17+ when the platform defines ACCESS_LOCAL_NETWORK.
        if (Build.VERSION.SDK_INT < 36 || !isLocalNetworkPermissionDefined()) return true;
        try {
            return ContextCompat.checkSelfPermission(getContext(), PERM_LOCAL_NETWORK) == PackageManager.PERMISSION_GRANTED;
        } catch (Exception ignored) {
            return true;
        }
    }

    @PermissionCallback
    private void localNetworkCallback(PluginCall call) {
        String method = call.getMethodName();
        if ("discoverRooms".equals(method)) {
            if (!hasLocalNetworkAccess()) {
                JSObject res = new JSObject();
                res.put("rooms", new JSArray());
                res.put("gatewayIp", JSONObject.NULL);
                res.put("diag", "LOCAL_NET_PERM_DENIED");
                call.resolve(res);
                return;
            }
            runDiscoverRooms(call);
        } else if ("startServer".equals(method)) {
            if (!hasLocalNetworkAccess()) {
                call.reject("Allow Nearby Devices / Local Network permission in App Settings to host local games.");
                return;
            }
            runStartServer(call);
        } else {
            call.resolve(new JSObject().put("ok", hasLocalNetworkAccess()));
        }
    }

    @PluginMethod
    public void discoverRooms(PluginCall call) {
        if (!hasLocalNetworkAccess()) {
            requestPermissionForAlias("localNetwork", call, "localNetworkCallback");
            return;
        }
        runDiscoverRooms(call);
    }

    private void runDiscoverRooms(PluginCall call) {
        final String targetCode = call.getString("code", "").trim().toUpperCase(Locale.ROOT);
        final int scanPort = call.getInt("port", DEFAULT_HTTP_PORT);
        ExecutorService exec = Executors.newSingleThreadExecutor();
        exec.execute(() -> {
            WifiManager.MulticastLock mLock = acquireMulticastLock("rushpoint:discover");
            try {
                List<LanEntry> localIfs = discoverLanInterfaces();
                Set<String> selfIps = new HashSet<>();
                List<String> ifSummary = new ArrayList<>();
                for (LanEntry e : localIfs) {
                    selfIps.add(e.address);
                    ifSummary.add(e.address);
                }
                ConcurrentHashMap<String, JSONObject> found = new ConcurrentHashMap<>();
                AtomicInteger udpSent = new AtomicInteger(0);
                AtomicInteger udpPermErr = new AtomicInteger(0);
                AtomicInteger httpErr = new AtomicInteger(0);

                // Layer 1: Per-interface bound UDP broadcast probe on port 3001
                probeUdpBeacons(localIfs, selfIps, found, udpSent, udpPermErr);

                // Layer 2: Direct hotspot/router gateway probe using ConnectivityManager LinkProperties
                Set<String> gateways = getWifiGatewayIps();
                String firstGw = null;
                for (String gw : gateways) {
                    if (gw == null || selfIps.contains(gw) || gw.equals("0.0.0.0")) continue;
                    if (firstGw == null) firstGw = gw;
                    probeHttpHost(gw, scanPort, found, 320, findMatchingWifiNetwork(gw), httpErr);
                }

                // Layer 3: Fast parallel /24 HTTP subnet fallback across active Wi-Fi/Hotspot subnets
                boolean matchedTarget = !targetCode.isEmpty() && containsRoomCode(found, targetCode);
                if (!matchedTarget && (found.isEmpty() || !targetCode.isEmpty())) {
                    scanLocalSubnets(localIfs, selfIps, scanPort, targetCode, found, httpErr);
                }

                JSArray roomsArr = new JSArray();
                List<JSONObject> sorted = new ArrayList<>(found.values());
                Collections.sort(sorted, Comparator.comparing(o -> o.optString("origin", "")));
                for (JSONObject obj : sorted) {
                    roomsArr.put(obj);
                }

                String diag = ifSummary.isEmpty()
                    ? "NO_WIFI_IFACE"
                    : (udpPermErr.get() > 0 ? "EPERM " : "")
                        + "if=" + String.join(",", ifSummary)
                        + " udp=" + udpSent.get()
                        + " gw=" + (firstGw != null ? firstGw : "none")
                        + " rooms=" + found.size();

                JSObject res = new JSObject();
                res.put("rooms", roomsArr);
                res.put("gatewayIp", firstGw != null ? firstGw : JSONObject.NULL);
                res.put("diag", diag);
                call.resolve(res);
            } catch (Exception e) {
                call.resolve(new JSObject().put("rooms", new JSArray()).put("diag", "ERR:" + e.getClass().getSimpleName()));
            } finally {
                releaseMulticastLock(mLock);
                exec.shutdown();
            }
        });
    }

    private boolean containsRoomCode(Map<String, JSONObject> found, String targetCode) {
        for (JSONObject o : found.values()) {
            if (targetCode.equalsIgnoreCase(o.optString("code", ""))) return true;
        }
        return false;
    }

    private void probeUdpBeacons(List<LanEntry> localIfs, Set<String> selfIps, ConcurrentHashMap<String, JSONObject> found, AtomicInteger udpSent, AtomicInteger udpPermErr) {
        byte[] probeBytes = DISCOVERY_PROBE.getBytes(StandardCharsets.UTF_8);
        List<DatagramSocket> sockets = new ArrayList<>();
        try {
            if (localIfs.isEmpty()) {
                DatagramSocket s = new DatagramSocket(null);
                s.setReuseAddress(true);
                s.setBroadcast(true);
                s.bind(new InetSocketAddress(0));
                s.setSoTimeout(200);
                sockets.add(s);
                try {
                    s.send(new DatagramPacket(probeBytes, probeBytes.length, InetAddress.getByName("255.255.255.255"), DISCOVERY_UDP_PORT));
                    udpSent.incrementAndGet();
                } catch (IOException ex) {
                    if (ex.getMessage() != null && ex.getMessage().contains("EPERM")) udpPermErr.incrementAndGet();
                }
            } else {
                for (LanEntry e : localIfs) {
                    try {
                        DatagramSocket s = new DatagramSocket(null);
                        s.setReuseAddress(true);
                        s.setBroadcast(true);
                        s.bind(new InetSocketAddress(e.address, 0));
                        s.setSoTimeout(160);
                        Network net = findMatchingWifiNetwork(e.address);
                        if (net != null) {
                            try { net.bindSocket(s); } catch (IOException ignored) {}
                        }
                        sockets.add(s);
                        Set<String> targets = new HashSet<>();
                        targets.add("255.255.255.255");
                        if (e.broadcast != null && !e.broadcast.isEmpty()) {
                            targets.add(e.broadcast);
                        } else {
                            String prefix = ipv4Prefix24(e.address);
                            if (prefix != null) targets.add(prefix + ".255");
                        }
                        for (int round = 0; round < 2; round++) {
                            for (String t : targets) {
                                try {
                                    s.send(new DatagramPacket(probeBytes, probeBytes.length, InetAddress.getByName(t), DISCOVERY_UDP_PORT));
                                    udpSent.incrementAndGet();
                                } catch (IOException ex) {
                                    if (ex.getMessage() != null && ex.getMessage().contains("EPERM")) udpPermErr.incrementAndGet();
                                }
                            }
                        }
                    } catch (Exception ignored) {}
                }
            }

            long deadline = System.currentTimeMillis() + 550;
            byte[] buf = new byte[2048];
            while (System.currentTimeMillis() < deadline) {
                boolean gotAny = false;
                for (DatagramSocket sock : sockets) {
                    try {
                        DatagramPacket pkt = new DatagramPacket(buf, buf.length);
                        sock.receive(pkt);
                        gotAny = true;
                        String senderIp = pkt.getAddress() != null ? pkt.getAddress().getHostAddress() : "";
                        if (senderIp == null || senderIp.isEmpty() || selfIps.contains(senderIp)) continue;
                        String text = new String(pkt.getData(), pkt.getOffset(), pkt.getLength(), StandardCharsets.UTF_8);
                        if (!text.startsWith("{")) continue;
                        JSONObject j = new JSONObject(text);
                        if (!"rushpoint".equals(j.optString("app"))) continue;
                        int port = j.optInt("port", DEFAULT_HTTP_PORT);
                        String origin = "http://" + senderIp + ":" + port;
                        JSONObject entry = new JSONObject();
                        entry.put("origin", origin);
                        entry.put("ip", senderIp);
                        entry.put("port", port);
                        entry.put("code", j.optString("code", ""));
                        entry.put("hostName", j.optString("hostName", "Host"));
                        entry.put("mapId", j.optString("mapId", "net-yard"));
                        entry.put("mode", j.optString("mode", "tdm"));
                        entry.put("players", j.optInt("players", 1));
                        entry.put("maxPlayers", j.optInt("maxPlayers", 2));
                        entry.put("phase", j.optString("phase", "lobby"));
                        entry.put("hostType", j.optString("hostType", "android"));
                        found.put(origin, entry);
                    } catch (IOException ignored) {
                    } catch (Exception ignored) {}
                }
                if (gotAny && !found.isEmpty()) {
                    deadline = Math.min(deadline, System.currentTimeMillis() + 140);
                }
            }
        } catch (Exception ignored) {
        } finally {
            for (DatagramSocket sock : sockets) {
                try { sock.close(); } catch (Exception ignored) {}
            }
        }
    }

    private void scanLocalSubnets(List<LanEntry> localIfs, Set<String> selfIps, int port, String targetCode, ConcurrentHashMap<String, JSONObject> found, AtomicInteger httpErr) {
        Map<String, Network> prefixNets = new HashMap<>();
        for (LanEntry e : localIfs) {
            String p = ipv4Prefix24(e.address);
            if (p != null && !prefixNets.containsKey(p)) {
                prefixNets.put(p, findMatchingWifiNetwork(e.address));
            }
        }
        if (prefixNets.isEmpty()) return;

        ExecutorService pool = Executors.newFixedThreadPool(64);
        AtomicBoolean stopEarly = new AtomicBoolean(false);
        for (Map.Entry<String, Network> entry : prefixNets.entrySet()) {
            final String prefix = entry.getKey();
            final Network net = entry.getValue();
            for (int last = 1; last <= 254; last++) {
                final String ip = prefix + "." + last;
                if (selfIps.contains(ip)) continue;
                pool.execute(() -> {
                    if (stopEarly.get()) return;
                    JSONObject item = probeHttpHost(ip, port, found, 180, net, httpErr);
                    if (item != null && !targetCode.isEmpty() && targetCode.equalsIgnoreCase(item.optString("code", ""))) {
                        stopEarly.set(true);
                    }
                });
            }
        }
        pool.shutdown();
        try {
            pool.awaitTermination(5500, TimeUnit.MILLISECONDS);
        } catch (InterruptedException ignored) {}
        pool.shutdownNow();
    }

    private JSONObject probeHttpHost(String ip, int port, ConcurrentHashMap<String, JSONObject> found, int connectTimeoutMs, Network network, AtomicInteger httpErr) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL("http://" + ip + ":" + port + "/api/server-info");
            conn = (HttpURLConnection) (network != null ? network.openConnection(url) : url.openConnection());
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(connectTimeoutMs);
            conn.setReadTimeout(300);
            conn.setUseCaches(false);
            if (conn.getResponseCode() != 200) return null;
            try (InputStream is = conn.getInputStream(); ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
                byte[] buf = new byte[1024];
                int n;
                while ((n = is.read(buf)) >= 0) {
                    baos.write(buf, 0, n);
                    if (baos.size() > 8192) break;
                }
                JSONObject j = new JSONObject(baos.toString(StandardCharsets.UTF_8.name()));
                if (!"lan".equals(j.optString("mode")) || j.optInt("version", 0) != 1) return null;
                String origin = "http://" + ip + ":" + port;
                JSONObject entry = new JSONObject();
                entry.put("origin", origin);
                entry.put("ip", ip);
                entry.put("port", port);
                JSONObject ar = j.optJSONObject("activeRoom");
                if (ar != null) {
                    entry.put("code", ar.optString("code", ""));
                    entry.put("hostName", ar.optString("hostName", "Host"));
                    entry.put("mapId", ar.optString("mapId", "net-yard"));
                    entry.put("mode", ar.optString("mode", "tdm"));
                    entry.put("players", ar.optInt("players", 1));
                    entry.put("maxPlayers", ar.optInt("maxPlayers", 2));
                    entry.put("phase", ar.optString("phase", "lobby"));
                    entry.put("hostType", "android");
                } else {
                    entry.put("code", "");
                    entry.put("hostName", "LAN Server");
                    entry.put("mapId", "net-yard");
                    entry.put("mode", "tdm");
                    entry.put("players", j.optInt("activeRooms", 0));
                    entry.put("maxPlayers", 8);
                    entry.put("phase", "lobby");
                    entry.put("hostType", "lan-server");
                }
                found.put(origin, entry);
                return entry;
            }
        } catch (Exception e) {
            if (httpErr != null) httpErr.incrementAndGet();
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static boolean isPrivateIpv4(String ip) {
        if (ip == null) return false;
        String[] parts = ip.split("\\.");
        if (parts.length != 4) return false;
        try {
            int a = Integer.parseInt(parts[0]);
            int b = Integer.parseInt(parts[1]);
            int c = Integer.parseInt(parts[2]);
            int d = Integer.parseInt(parts[3]);
            if (a < 0 || a > 255 || b < 0 || b > 255 || c < 0 || c > 255 || d < 0 || d > 255) return false;
            return a == 10 || (a == 192 && b == 168) || (a == 172 && b >= 16 && b <= 31);
        } catch (NumberFormatException e) {
            return false;
        }
    }

    private static int ipv4ToInt(String ip) {
        String[] parts = ip.split("\\.");
        return (Integer.parseInt(parts[0]) << 24)
            | (Integer.parseInt(parts[1]) << 16)
            | (Integer.parseInt(parts[2]) << 8)
            | Integer.parseInt(parts[3]);
    }

    private Network findMatchingWifiNetwork(String targetIp) {
        if (targetIp == null || !isPrivateIpv4(targetIp)) return null;
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getApplicationContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return null;
            int target = ipv4ToInt(targetIp);
            for (Network net : cm.getAllNetworks()) {
                NetworkCapabilities nc = cm.getNetworkCapabilities(net);
                if (nc == null || !nc.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) continue;
                LinkProperties lp = cm.getLinkProperties(net);
                if (lp == null) continue;
                for (LinkAddress la : lp.getLinkAddresses()) {
                    InetAddress addr = la.getAddress();
                    if (!(addr instanceof Inet4Address)) continue;
                    int prefix = la.getPrefixLength();
                    int mask = prefix <= 0 ? 0 : (0xFFFFFFFF << (32 - Math.min(32, prefix)));
                    int netAddr = ipv4ToInt(addr.getHostAddress());
                    if ((netAddr & mask) == (target & mask)) return net;
                }
            }
        } catch (Exception ignored) {}
        return null;
    }

    private String getActiveWifiInterfaceName() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getApplicationContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return null;
            Network active = cm.getActiveNetwork();
            if (active == null) return null;
            NetworkCapabilities nc = cm.getNetworkCapabilities(active);
            if (nc == null || !nc.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) return null;
            LinkProperties lp = cm.getLinkProperties(active);
            return lp != null ? lp.getInterfaceName() : null;
        } catch (Exception ignored) {
            return null;
        }
    }

    @SuppressWarnings("deprecation")
    private Set<String> getWifiGatewayIps() {
        Set<String> gateways = new HashSet<>();
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getApplicationContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null) {
                for (Network net : cm.getAllNetworks()) {
                    NetworkCapabilities nc = cm.getNetworkCapabilities(net);
                    if (nc == null || !nc.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) continue;
                    LinkProperties lp = cm.getLinkProperties(net);
                    if (lp == null) continue;
                    for (RouteInfo ri : lp.getRoutes()) {
                        InetAddress gw = ri.getGateway();
                        if (gw instanceof Inet4Address && !gw.isAnyLocalAddress() && !gw.isLoopbackAddress()) {
                            String gip = gw.getHostAddress();
                            if (gip != null && !"0.0.0.0".equals(gip)) gateways.add(gip);
                        }
                    }
                }
            }
        } catch (Exception ignored) {}
        try {
            WifiManager wm = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                DhcpInfo info = wm.getDhcpInfo();
                if (info != null && info.gateway != 0) {
                    int g = info.gateway;
                    gateways.add((g & 0xFF) + "." + ((g >> 8) & 0xFF) + "." + ((g >> 16) & 0xFF) + "." + ((g >> 24) & 0xFF));
                }
            }
        } catch (Exception ignored) {}
        return gateways;
    }

    @PluginMethod
    public void startServer(PluginCall call) {
        if (!hasLocalNetworkAccess()) {
            requestPermissionForAlias("localNetwork", call, "localNetworkCallback");
            return;
        }
        runStartServer(call);
    }

    private void runStartServer(PluginCall call) {
        int requestedPort = call.getInt("port", DEFAULT_HTTP_PORT);
        if (requestedPort < 0 || requestedPort > 65535) requestedPort = DEFAULT_HTTP_PORT;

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

            startDiscoveryResponder();
        }

        List<LanEntry> list = discoverLanInterfaces();
        String picked = resolveSelectedIp(list);
        JSObject ret = new JSObject();
        ret.put("port", boundPort);
        ret.put("selectedIp", picked != null ? picked : JSONObject.NULL);
        ret.put("interfaces", toJsArray(list));
        call.resolve(ret);
    }

    private void startDiscoveryResponder() {
        try {
            DatagramSocket ds = new DatagramSocket(null);
            ds.setReuseAddress(true);
            ds.setBroadcast(true);
            ds.bind(new InetSocketAddress("0.0.0.0", DISCOVERY_UDP_PORT));
            discoverySocket = ds;

            discoveryListenThread = new Thread(() -> {
                byte[] buf = new byte[512];
                while (running.get() && !ds.isClosed()) {
                    try {
                        DatagramPacket pkt = new DatagramPacket(buf, buf.length);
                        ds.receive(pkt);
                        String msg = new String(pkt.getData(), pkt.getOffset(), pkt.getLength(), StandardCharsets.UTF_8).trim();
                        if (msg.startsWith(DISCOVERY_PROBE) && activeRooms > 0) {
                            sendDiscoveryBeacon(ds, pkt.getSocketAddress());
                        }
                    } catch (IOException e) {
                        if (!running.get() || ds.isClosed()) break;
                    }
                }
            }, "rushpoint-udp-listen");
            discoveryListenThread.setDaemon(true);
            discoveryListenThread.start();

            discoveryBeaconThread = new Thread(() -> {
                while (running.get() && !ds.isClosed()) {
                    if (activeRooms > 0) {
                        sendDiscoveryBeacon(ds, null);
                    }
                    try {
                        Thread.sleep(1500);
                    } catch (InterruptedException e) {
                        break;
                    }
                }
            }, "rushpoint-udp-beacon");
            discoveryBeaconThread.setDaemon(true);
            discoveryBeaconThread.start();
        } catch (Exception ignored) {
            // Non-fatal: HTTP gateway + /24 subnet scan still works even if UDP 3001 is unavailable
        }
    }

    private void sendDiscoveryBeacon(DatagramSocket ds, java.net.SocketAddress directTarget) {
        String roomStr = activeRoomJson;
        if (roomStr == null || activeRooms <= 0 || ds == null || ds.isClosed()) return;
        try {
            JSONObject r = new JSONObject(roomStr);
            JSONObject beacon = new JSONObject();
            beacon.put("app", "rushpoint");
            beacon.put("v", 1);
            beacon.put("port", boundPort);
            beacon.put("hostType", "android");
            beacon.put("code", r.optString("code", ""));
            beacon.put("hostName", r.optString("hostName", "Host"));
            beacon.put("mapId", r.optString("mapId", "net-yard"));
            beacon.put("mode", r.optString("mode", "tdm"));
            beacon.put("players", r.optInt("players", 1));
            beacon.put("maxPlayers", r.optInt("maxPlayers", 2));
            beacon.put("phase", r.optString("phase", "lobby"));
            byte[] payload = beacon.toString().getBytes(StandardCharsets.UTF_8);

            if (directTarget != null) {
                ds.send(new DatagramPacket(payload, payload.length, directTarget));
                return;
            }
            Set<String> targets = new HashSet<>();
            targets.add("255.255.255.255");
            for (LanEntry e : discoverLanInterfaces()) {
                Set<String> perIfTargets = new HashSet<>(targets);
                if (e.broadcast != null && !e.broadcast.isEmpty()) {
                    perIfTargets.add(e.broadcast);
                } else {
                    String prefix = ipv4Prefix24(e.address);
                    if (prefix != null) perIfTargets.add(prefix + ".255");
                }
                DatagramSocket outSock = null;
                try {
                    outSock = new DatagramSocket(null);
                    outSock.setReuseAddress(true);
                    outSock.setBroadcast(true);
                    outSock.bind(new InetSocketAddress(e.address, 0));
                    Network net = findMatchingWifiNetwork(e.address);
                    if (net != null) {
                        try { net.bindSocket(outSock); } catch (IOException ignored) {}
                    }
                    for (String t : perIfTargets) {
                        try {
                            outSock.send(new DatagramPacket(payload, payload.length, InetAddress.getByName(t), DISCOVERY_UDP_PORT));
                        } catch (IOException ignored) {}
                    }
                } catch (Exception ignored) {
                } finally {
                    if (outSock != null) outSock.close();
                }
            }
        } catch (Exception ignored) {}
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
        call.resolve(new JSObject().put("stopped", true));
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
                } catch (Exception ignored) {}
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
            if (client != null) client.sendClose(code, reason);
        }
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void getPowerState(PluginCall call) {
        PowerManager power = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        JSObject state = new JSObject();
        state.put("saver", power != null && power.isPowerSaveMode());
        state.put("thermal", power != null && Build.VERSION.SDK_INT >= 29 ? power.getCurrentThermalStatus() : 0);
        call.resolve(state);
    }

    @PluginMethod
    public void setKeepScreenOn(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", true));
        if (getActivity() != null) {
            getActivity().runOnUiThread(() -> {
                if (enabled) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void vibrate(PluginCall call) {
        int ms = Math.max(5, Math.min(120, call.getInt("ms", 18)));
        try {
            Vibrator v = (Vibrator) getContext().getSystemService(Context.VIBRATOR_SERVICE);
            if (v != null && v.hasVibrator()) {
                v.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE));
            }
        } catch (Exception ignored) {}
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void isGyroAvailable(PluginCall call) {
        boolean available;
        synchronized (gyroLock) {
            ensureGyroSensorLocked();
            available = gyroSensor != null;
        }
        call.resolve(new JSObject().put("available", available));
    }

    @PluginMethod
    public void calibrateGyro(PluginCall call) {
        synchronized (gyroLock) {
            ensureGyroSensorLocked();
            if (paused || calibration != null || gyroEnabled.get() || !registerGyroListenerLocked(cachedRotation)) {
                call.resolve(new JSObject().put("status", "unavailable"));
                return;
            }
            // Only publish a complete stationary sample. Failed retries keep the previous correction.
            calibration = new GyroCalibration();
            calibrationCall = call;
            gyroHandler.postDelayed(calibrationTimeout, 4000);
        }
    }

    @PluginMethod
    public void cancelGyroCalibration(PluginCall call) {
        synchronized (gyroLock) {
            finishCalibrationLocked("cancelled");
            if (Boolean.TRUE.equals(call.getBoolean("reset", false))) gyroCorrection = new GyroCalibration();
        }
        call.resolve();
    }

    private void finishCalibrationLocked(String status) {
        if (calibration == null) return;
        gyroHandler.removeCallbacks(calibrationTimeout);
        calibration = null;
        PluginCall pending = calibrationCall;
        calibrationCall = null;
        unregisterGyroListenerLocked();
        pending.resolve(new JSObject().put("status", status));
    }

    @PluginMethod
    public void setGyroEnabled(PluginCall call) {
        boolean want = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        int initRot = want ? readDisplayRotation(Surface.ROTATION_90) : Surface.ROTATION_90;
        boolean active;
        synchronized (gyroLock) {
            finishCalibrationLocked("cancelled");
            ensureGyroSensorLocked();
            if (want && gyroSensor != null) {
                gyroEnabled.set(true);
                if (!paused && !registerGyroListenerLocked(initRot)) {
                    gyroEnabled.set(false);
                }
            } else {
                gyroEnabled.set(false);
                unregisterGyroListenerLocked();
            }
            active = gyroEnabled.get() && gyroRegistered;
        }
        call.resolve(new JSObject().put("enabled", active));
    }

    private void ensureGyroSensorLocked() {
        if (sensorManager == null) {
            sensorManager = (SensorManager) getContext().getApplicationContext().getSystemService(Context.SENSOR_SERVICE);
        }
        if (sensorManager != null && gyroSensor == null) {
            gyroSensor = sensorManager.getDefaultSensor(Sensor.TYPE_GYROSCOPE);
        }
    }

    private boolean registerGyroListenerLocked(int initRot) {
        if (sensorManager == null || gyroSensor == null) return false;
        if (gyroRegistered) return true;
        cachedRotation = initRot;
        lastRotCheckNs = 0L;
        lastGyroNs = 0L;
        lastGyroEmitNs = 0L;
        gyroAccumYaw = 0f;
        gyroAccumPitch = 0f;
        gyroRegistered = sensorManager.registerListener(gyroListener, gyroSensor, GYRO_SAMPLING_PERIOD_US);
        return gyroRegistered;
    }

    private void unregisterGyroListenerLocked() {
        if (gyroRegistered && sensorManager != null) {
            try {
                sensorManager.unregisterListener(gyroListener);
            } catch (Exception ignored) {}
        }
        gyroRegistered = false;
        lastRotCheckNs = 0L;
        lastGyroNs = 0L;
        lastGyroEmitNs = 0L;
        gyroAccumYaw = 0f;
        gyroAccumPitch = 0f;
    }

    @Override
    protected void handleOnPause() {
        synchronized (gyroLock) {
            paused = true;
            finishCalibrationLocked("cancelled");
            unregisterGyroListenerLocked();
        }
        super.handleOnPause();
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        synchronized (gyroLock) {
            paused = false;
        }
        if (gyroEnabled.get()) {
            int initRot = readDisplayRotation(Surface.ROTATION_90);
            synchronized (gyroLock) {
                if (gyroEnabled.get()) {
                    ensureGyroSensorLocked();
                    if (!registerGyroListenerLocked(initRot)) {
                        gyroEnabled.set(false);
                    }
                }
            }
        }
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
        synchronized (gyroLock) {
            paused = true;
            finishCalibrationLocked("cancelled");
            gyroEnabled.set(false);
            unregisterGyroListenerLocked();
        }
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getApplicationContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null) cm.bindProcessToNetwork(null);
        } catch (Exception ignored) {}
        stopInternal();
        super.handleOnDestroy();
    }

    private void stopInternal() {
        synchronized (lifecycleLock) {
            running.set(false);
            if (discoveryBeaconThread != null) {
                discoveryBeaconThread.interrupt();
                discoveryBeaconThread = null;
            }
            if (discoverySocket != null) {
                discoverySocket.close();
                discoverySocket = null;
            }
            discoveryListenThread = null;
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
            activeRoomJson = null;
            releaseLocks();
        }
    }

    private WifiManager.MulticastLock acquireMulticastLock(String tag) {
        try {
            WifiManager wm = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                WifiManager.MulticastLock ml = wm.createMulticastLock(tag);
                ml.setReferenceCounted(false);
                ml.acquire();
                return ml;
            }
        } catch (Exception ignored) {}
        return null;
    }

    private void releaseMulticastLock(WifiManager.MulticastLock ml) {
        try {
            if (ml != null && ml.isHeld()) ml.release();
        } catch (Exception ignored) {}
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
            if (hostMulticastLock == null) {
                hostMulticastLock = acquireMulticastLock("rushpoint:lan-host-udp");
            }
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            if (pm != null && wakeLock == null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "rushpoint:lan-host-cpu");
                wakeLock.setReferenceCounted(false);
                wakeLock.acquire(4 * 60 * 60 * 1000L);
            }
        } catch (Exception ignored) {}
    }

    private void releaseLocks() {
        try { if (wifiLock != null && wifiLock.isHeld()) wifiLock.release(); } catch (Exception ignored) {}
        wifiLock = null;
        releaseMulticastLock(hostMulticastLock);
        hostMulticastLock = null;
        try { if (wakeLock != null && wakeLock.isHeld()) wakeLock.release(); } catch (Exception ignored) {}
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
                String arStr = activeRoomJson;
                if (arStr != null && activeRooms > 0) {
                    try { json.put("activeRoom", new JSONObject(arStr)); } catch (Exception ignored) {}
                }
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
                    for (int i = 0; i < 8; i++) payloadLen = (payloadLen << 8) | readUnsignedByte(in);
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
                    for (int i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
                }

                if (opcode == 0x8) {
                    client.sendClose(1000, "");
                    break;
                } else if (opcode == 0x9) {
                    client.sendPong(data);
                } else if (opcode == 0xA) {
                    // Pong
                } else if (opcode == 0x1 || opcode == 0x0) {
                    if (opcode == 0x1) {
                        if (fin) {
                            fragBuf = null;
                            notifyListeners("wsMessage", new JSObject().put("id", id).put("data", new String(data, StandardCharsets.UTF_8)));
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
                            notifyListeners("wsMessage", new JSObject().put("id", id).put("data", text));
                        }
                    }
                } else if (opcode == 0x2) {
                    client.sendClose(1003, "Binary messages not supported");
                    break;
                }
            }
        } catch (IOException ignored) {
        } finally {
            removeAndNotifyClose(client);
        }
    }

    private void removeAndNotifyClose(WsClient client) {
        boolean removed = clients.remove(client.id, client);
        client.forceClose();
        if (removed) notifyListeners("wsClose", new JSObject().put("id", client.id));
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
        byte[] bytes = tryReadAsset(am, "public/" + rel);
        boolean isSpaFallback = false;
        if (bytes == null) {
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
        String cache = isSpaFallback || rel.equals("index.html")
            ? "no-cache"
            : rel.startsWith("assets/")
            ? "public, max-age=31536000, immutable"
            : rel.startsWith("audio/") || rel.startsWith("textures/")
            ? "public, max-age=86400"
            : "no-cache";
        writeSimpleHttp(out, 200, "OK", guessMime(rel), bytes, headOnly, cache, false);
    }

    private byte[] tryReadAsset(AssetManager am, String assetPath) {
        try (InputStream is = am.open(assetPath); ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = is.read(buf)) >= 0) baos.write(buf, 0, n);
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
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".ico")) return "image/x-icon";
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
        out.write(("HTTP/1.1 204 No Content\r\n"
            + "Access-Control-Allow-Origin: *\r\n"
            + "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n"
            + "Access-Control-Allow-Headers: Content-Type\r\n"
            + "Connection: close\r\n\r\n").getBytes(StandardCharsets.ISO_8859_1));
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
        if (cors) sb.append("Access-Control-Allow-Origin: *\r\n");
        sb.append("Connection: close\r\n\r\n");
        out.write(sb.toString().getBytes(StandardCharsets.ISO_8859_1));
        if (!headOnly && body.length > 0) out.write(body);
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

    private static String ipv4Prefix24(String ip) {
        if (ip == null) return null;
        int idx = ip.lastIndexOf('.');
        return idx > 0 ? ip.substring(0, idx) : null;
    }

    private List<LanEntry> discoverLanInterfaces() {
        List<LanEntry> out = new ArrayList<>();
        String activeWifiIf = getActiveWifiInterfaceName();
        try {
            Enumeration<NetworkInterface> nics = NetworkInterface.getNetworkInterfaces();
            if (nics == null) return out;
            while (nics.hasMoreElements()) {
                NetworkInterface nic = nics.nextElement();
                if (!nic.isUp() || nic.isLoopback()) continue;
                String name = nic.getName() == null ? "net" : nic.getName().toLowerCase(Locale.ROOT);
                if (name.startsWith("rmnet") || name.startsWith("ccmni") || name.startsWith("pdp")
                    || name.startsWith("tun") || name.startsWith("ppp") || name.startsWith("dummy")
                    || name.startsWith("v4-rmnet") || name.startsWith("lo")) {
                    continue;
                }
                for (InterfaceAddress ia : nic.getInterfaceAddresses()) {
                    InetAddress addr = ia.getAddress();
                    if (!(addr instanceof Inet4Address) || addr.isLoopbackAddress() || addr.isLinkLocalAddress()) continue;
                    String ip = addr.getHostAddress();
                    if (ip == null || ip.startsWith("127.") || ip.equals("0.0.0.0")) continue;
                    String bcast = ia.getBroadcast() != null ? ia.getBroadcast().getHostAddress() : null;

                    int score = 10;
                    if (name.startsWith("ap") || name.startsWith("swlan") || name.startsWith("softap")
                        || name.startsWith("ap_br_") || name.startsWith("tether") || name.startsWith("rndis")
                        || name.equals("wlan1") || name.equals("wlan2")) {
                        score = 100;
                    } else if (name.startsWith("wlan") || name.startsWith("wifi")) {
                        score = 80;
                    } else if (name.startsWith("eth")) {
                        score = 70;
                    }
                    // If the phone is actively connected to a Wi-Fi router (e.g. wlan0), prefer it
                    // over an idle/concurrent hotspot interface (e.g. wlan2) for QR & invite links.
                    if (activeWifiIf != null && activeWifiIf.equalsIgnoreCase(nic.getName())) {
                        score += 35;
                    }
                    if (ip.startsWith("192.168.43.") || ip.startsWith("192.168.137.")) score += 15;
                    else if (ip.startsWith("192.168.") || ip.startsWith("10.") || is172Private(ip)) score += 5;
                    out.add(new LanEntry(nic.getName(), ip, bcast, score, false));
                }
            }
        } catch (Exception ignored) {}

        Collections.sort(out, Comparator.comparingInt((LanEntry e) -> -e.score).thenComparing(e -> e.address));
        List<LanEntry> tagged = new ArrayList<>(out.size());
        for (int i = 0; i < out.size(); i++) {
            LanEntry e = out.get(i);
            tagged.add(new LanEntry(e.name, e.address, e.broadcast, e.score, i == 0));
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
        if (manualLanOverride && selectedLanIp != null) {
            for (LanEntry e : list) {
                if (e.address.equals(selectedLanIp)) return selectedLanIp;
            }
            manualLanOverride = false;
        }
        if (!list.isEmpty()) {
            selectedLanIp = list.get(0).address;
            return selectedLanIp;
        }
        selectedLanIp = null;
        return null;
    }

    private static JSArray toJsArray(List<LanEntry> list) {
        JSArray arr = new JSArray();
        for (LanEntry e : list) {
            arr.put(new JSObject().put("name", e.name).put("address", e.address).put("preferred", e.preferred));
        }
        return arr;
    }
}
