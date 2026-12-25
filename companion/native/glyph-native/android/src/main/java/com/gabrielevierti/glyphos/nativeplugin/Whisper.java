// SPDX-License-Identifier: GPL-3.0-or-later
package com.gabrielevierti.glyphos.nativeplugin;

import android.app.ActivityManager;
import android.content.Context;
import android.content.res.AssetManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.util.Log;
import com.getcapacitor.JSObject;
import com.k2fsa.sherpa.onnx.FeatureConfig;
import com.k2fsa.sherpa.onnx.OfflineModelConfig;
import com.k2fsa.sherpa.onnx.OfflineNemoEncDecCtcModelConfig;
import com.k2fsa.sherpa.onnx.OfflineRecognizer;
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig;
import com.k2fsa.sherpa.onnx.OfflineStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.DoubleConsumer;

/**
 * glyphOS's own speech recognition on the phone: GigaAM v4 (Sber's, MIT), the CTC E2E head — it
 * punctuates and puts capitals by itself — INT8 ONNX (242 MB), run offline by sherpa-onnx. It hears
 * Russian and English, and finds which one it is hearing. Downloaded once from Hugging Face, like
 * Whisper on the iPhone; while it is not, the phone's own recognizer listens (OnDevice).
 */
final class Whisper {
    interface Done { void ok(); void fail(String why); }

    static final String NAME = "GigaAM v4";
    private static final String MODEL = "gigaam-v4-ctc-e2e";
    private static final String SIZE = "242 MB";
    // Hugging Face's export, pinned to the one sherpa-onnx's own example is tested against.
    private static final String BASE =
        "https://huggingface.co/ai-babai/gigaam-v4-onnx/resolve/d39e2a200f596315acef7003d246b65a73e9a327/ctc-e2e/";
    private static final String SHA_MODEL = "0f61ec8ca69517cb68e24531c5000053b80ab84cf7071cc294571edfae493462";
    private static final String SHA_TOKENS = "c6a37fab667d53c37e66835c90083808daa116c3993c5e93ce518b5a3896de6e";

    /** One thread for all of it: one download, one model in memory, one sentence at a time. */
    private static final ExecutorService work = Executors.newSingleThreadExecutor();
    private static final String TAG = "glyphOS";
    private static volatile OfflineRecognizer rec; // loaded once, kept while the app runs
    private static volatile boolean preparing, downloading;
    private static volatile String error;
    private static volatile long since, loadSeconds;

    private Whisper() {}

    private static File dir(Context c) { return new File(c.getFilesDir(), "whisper/" + MODEL); }
    private static File model(Context c) { return new File(dir(c), "model.int8.onnx"); }
    private static File tokens(Context c) { return new File(dir(c), "tokens.txt"); }

    static boolean isDownloaded(Context c) { return model(c).length() > 0 && tokens(c).length() > 0; }
    static boolean isReady() { return rec != null; }

    /** Downloaded but not in memory yet: brought in now, in the background, when the app starts and
     *  when the app polls status (same as on the iPhone) — only once, and not again after a failure
     *  (a missing file would fill the log and the settings with the same error on every poll). */
    static void prepare(Context c) {
        if (rec != null || preparing || downloading || error != null || !isDownloaded(c)) return;
        work.execute(() -> {
            try { load(c); } catch (Exception ignored) {} // status() carries the error
        });
    }

    /**
     * Whether GigaAM v4 can hear this language: Russian, English, or "any" (it tells them apart by
     * itself). The app's other languages are left to the phone's system recognizer (OnDevice):
     * GigaAM hears only Russian and English, and would answer the rest with nonsense.
     */
    static boolean hears(String language) {
        String l = language.startsWith("quick:") ? language.substring(6) : language;
        if (l.isEmpty() || l.startsWith("auto")) return true;
        String code = l.substring(0, Math.min(2, l.length())).toLowerCase(Locale.ROOT);
        return code.equals("ru") || code.equals("en");
    }

    /** What the app shows in Settings, and what decides whether Juno can hear (same fields as iOS). */
    static JSObject status(Context c) {
        JSObject o = new JSObject();
        o.put("downloaded", isDownloaded(c));
        o.put("downloading", downloading);
        o.put("ready", rec != null);
        o.put("preparing", preparing);
        if (error != null) o.put("error", error);
        o.put("seconds", preparing ? (int) ((System.currentTimeMillis() - since) / 1000) : 0);
        o.put("expected", (int) Math.max(15, loadSeconds));
        o.put("model", MODEL);
        o.put("name", NAME);
        o.put("langs", "ru,en");
        o.put("size", SIZE);
        ActivityManager am = (ActivityManager) c.getApplicationContext().getSystemService(Context.ACTIVITY_SERVICE);
        if (am != null) {
            ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
            am.getMemoryInfo(mi);
            o.put("memFree", mi.availMem / 1_048_576);
        }
        return o;
    }

    /** Brought in over the network (Wi-Fi, if asked), then made ready (one wait, not two). */
    static void download(Context c, boolean wifiOnly, DoubleConsumer progress, Done done) {
        if (downloading) { done.fail("already downloading"); return; }
        downloading = true;
        error = null;
        Log.i(TAG, "gigaam: downloading (" + SIZE + ")");
        work.execute(() -> {
            try {
                if (wifiOnly) awaitWifi(c);
                File d = dir(c);
                if (!d.exists() && !d.mkdirs()) throw new Exception("the model has nowhere to go");
                HttpURLConnection mc = open(BASE + "model.int8.onnx");
                HttpURLConnection tc = open(BASE + "tokens.txt");
                AtomicLong got = new AtomicLong(), total = new AtomicLong(1);
                try {
                    long ml = mc.getContentLengthLong(), tl = tc.getContentLengthLong();
                    total.set(ml > 0 ? ml : 242_080_937L);
                    total.addAndGet(tl > 0 ? tl : 4096);
                    fetch(mc, model(c), SHA_MODEL, got, total, progress);
                    fetch(tc, tokens(c), SHA_TOKENS, got, total, progress);
                } finally {
                    mc.disconnect();
                    tc.disconnect();
                }
                load(c);
                Log.i(TAG, "gigaam: downloaded and ready");
                done.ok();
            } catch (Exception e) {
                error = e.getMessage() == null ? e.toString() : e.getMessage();
                Log.w(TAG, "gigaam: download: " + error);
                done.fail("Whisper: " + error);
            } finally {
                downloading = false;
            }
        });
    }

    static void delete(Context c) {
        work.execute(() -> {
            OfflineRecognizer r = rec;
            rec = null;
            if (r != null) r.release();
            File[] left = dir(c).listFiles(); // the model, its tokens, and any half download
            if (left != null) for (File f : left) f.delete();
            dir(c).delete();
            error = null;
            loadSeconds = 0;
        });
    }

    /** 16 kHz mono 16-bit samples (a WAV's) to text: Russian or English, whichever it is. */
    static void transcribe(Context c, byte[] wav, OnDevice.Result r) {
        work.execute(() -> {
            try {
                OfflineRecognizer k = load(c);
                float[] samples = samples(wav);
                long started = System.currentTimeMillis();
                StringBuilder text = new StringBuilder();
                final int max = 28 * 16000; // the model takes about half a minute of sound at once
                for (int off = 0; off < samples.length; off += max) {
                    int len = Math.min(max, samples.length - off);
                    float[] piece = len == samples.length ? samples : Arrays.copyOfRange(samples, off, off + len);
                    OfflineStream s = k.createStream();
                    try {
                        s.acceptWaveform(piece, 16000);
                        k.decode(s);
                        String t = k.getResult(s).getText().trim();
                        if (!t.isEmpty()) {
                            if (text.length() > 0) text.append(' ');
                            text.append(t);
                        }
                    } finally {
                        s.release();
                    }
                }
                Log.d(TAG, "gigaam: " + (samples.length / 16000) + "s of sound in "
                    + (System.currentTimeMillis() - started) + "ms: " + text);
                r.ok(text.toString().trim());
            } catch (Exception e) {
                r.fail("Whisper: " + (e.getMessage() == null ? e.toString() : e.getMessage()));
            }
        });
    }

    // ── the model in memory ─────────────────────────────────────────────────────────

    /** Loaded once, kept; whoever asks while another is loading it (same thread) waits, no copy. */
    private static OfflineRecognizer load(Context c) throws Exception {
        OfflineRecognizer r = rec;
        if (r != null) return r;
        preparing = true;
        since = System.currentTimeMillis();
        error = null;
        Log.i(TAG, "gigaam: loading the model…");
        try {
            // The Android AAR's config classes are Kotlin: no builders there, setters instead.
            FeatureConfig fc = new FeatureConfig();
            fc.setSampleRate(16000);
            fc.setFeatureDim(64); // GigaAM works on 64 mel bins
            OfflineNemoEncDecCtcModelConfig nemo = new OfflineNemoEncDecCtcModelConfig();
            nemo.setModel(model(c).getAbsolutePath()); // a real path: no assets, the file the app downloaded
            OfflineModelConfig mc = new OfflineModelConfig();
            mc.setNemo(nemo);
            mc.setTokens(tokens(c).getAbsolutePath());
            // A few threads, leaving the rest to the app and the phone: GigaAM runs at
            // many times the speed of sound on two or three.
            mc.setNumThreads(Math.max(1, Math.min(4, Runtime.getRuntime().availableProcessors() - 2)));
            mc.setDebug(false);
            mc.setProvider("cpu");
            OfflineRecognizerConfig cfg = new OfflineRecognizerConfig();
            cfg.setFeatConfig(fc);
            cfg.setModelConfig(mc);
            cfg.setDecodingMethod("greedy_search"); // one pass: it is quick, and this is a live ear
            // Null, not the assets: the asset way reads the paths from inside the APK; null makes
            // sherpa take them as files on the phone, where the download went.
            r = new OfflineRecognizer((AssetManager) null, cfg);
            loadSeconds = Math.max(3, (System.currentTimeMillis() - since) / 1000);
            rec = r;
            Log.i(TAG, "gigaam: ready in " + loadSeconds + "s");
            return r;
        } catch (Exception e) {
            error = "did not load: " + (e.getMessage() == null ? e.toString() : e.getMessage());
            Log.w(TAG, "gigaam: " + error);
            throw e;
        } finally {
            preparing = false;
        }
    }

    // ── the download ────────────────────────────────────────────────────────────────

    private static HttpURLConnection open(String url) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15_000);
        c.setReadTimeout(30_000);
        c.setInstanceFollowRedirects(true); // Hugging Face answers with a redirect to its CDN
        c.setRequestProperty("User-Agent", "glyphOS");
        return c;
    }

    /** One file whole: through a .part (a half file never looks downloaded), checksum and all. */
    private static void fetch(HttpURLConnection c, File to, String sha,
                              AtomicLong got, AtomicLong total, DoubleConsumer progress) throws Exception {
        File tmp = new File(to.getAbsolutePath() + ".part");
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(tmp)) {
            byte[] buf = new byte[1 << 16];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
                md.update(buf, 0, n);
                progress.accept(Math.min(1.0, (double) got.addAndGet(n) / total.get()));
            }
        } catch (Exception e) {
            tmp.delete(); // a half file left behind is two hundred megabytes gone from the phone
            throw e;
        }
        if (!hex(md.digest()).equals(sha)) {
            tmp.delete();
            throw new Exception("the download came broken: try again");
        }
        if (to.exists() && !to.delete()) throw new Exception("the old model would not go away");
        if (!tmp.renameTo(to)) {
            tmp.delete();
            throw new Exception("no room on the phone for the model");
        }
    }

    private static String hex(byte[] digest) {
        StringBuilder s = new StringBuilder();
        for (byte b : digest) s.append(String.format(Locale.ROOT, "%02x", b));
        return s.toString();
    }

    /** The Wi-Fi wait for the gigabytes: off the phone's own data, until the Wi-Fi arrives. */
    private static void awaitWifi(Context c) throws InterruptedException {
        ConnectivityManager cm = (ConnectivityManager) c.getApplicationContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) return;
        final Object gate = new Object();
        ConnectivityManager.NetworkCallback cb = new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(Network n) { synchronized (gate) { gate.notifyAll(); } }
        };
        NetworkRequest req = new NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_ROAMING)
            .build();
        cm.registerNetworkCallback(req, cb);
        try {
            while (!wifi(cm)) synchronized (gate) { gate.wait(5_000); }
        } finally {
            cm.unregisterNetworkCallback(cb);
        }
    }

    private static boolean wifi(ConnectivityManager cm) {
        Network n = cm.getActiveNetwork();
        if (n == null) return false;
        NetworkCapabilities ca = cm.getNetworkCapabilities(n);
        return ca != null && ca.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_ROAMING)
            && (ca.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || ca.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET));
    }

    /** The WAV's samples, its header read and not assumed (as on the iPhone). */
    private static float[] samples(byte[] wav) {
        int p = 12, at = -1, size = 0;
        while (p + 8 <= wav.length) {
            String id = new String(wav, p, 4, StandardCharsets.US_ASCII);
            int len = (wav[p + 4] & 0xff) | (wav[p + 5] & 0xff) << 8 | (wav[p + 6] & 0xff) << 16 | (wav[p + 7] & 0xff) << 24;
            if (id.equals("data")) {
                at = p + 8;
                size = Math.min(len, wav.length - at);
                break;
            }
            p += 8 + len + (len & 1);
        }
        if (at < 0 && wav.length > 44) { at = 44; size = wav.length - 44; } // no chunks: the usual header
        if (at < 0) return new float[0];
        int n = size / 2;
        float[] out = new float[n];
        for (int i = 0; i < n; i++) {
            int lo = wav[at + i * 2] & 0xff, hi = wav[at + i * 2 + 1];
            out[i] = (short) (hi << 8 | lo) / 32768f;
        }
        return out;
    }
}
