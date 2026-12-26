// SPDX-License-Identifier: GPL-3.0-or-later
package com.gabrielevierti.glyphos.nativeplugin;

import android.content.ComponentName;
import android.content.Intent;
import android.provider.Settings;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.Map;

/**
 * glyphOS companion on Android: the phone's notifications for the glasses' Dashboard, and the
 * phone's own model (Gemini Nano, where there is one) and speech recognizer (Android 13+).
 */
@CapacitorPlugin(name = "GlyphNative", permissions = {
    @Permission(alias = "termux", strings = { "com.termux.permission.RUN_COMMAND" })
})
public class GlyphNativePlugin extends Plugin {

    @Override
    public void load() {
        GlyphNotificationListener.sink = new GlyphNotificationListener.Sink() {
            @Override public void posted(String app, String title, String text, String key) {
                JSObject o = new JSObject();
                o.put("app", app);
                o.put("title", title);
                o.put("text", text);
                o.put("key", key);
                notifyListeners("notification", o, true);
            }
            @Override public void removed(String key) {
                JSObject o = new JSObject();
                o.put("key", key);
                notifyListeners("notificationRemoved", o);
            }
        };
        Whisper.prepare(getContext()); // downloaded on the phone: in memory before anyone asks (the method guards itself)
    }

    /** The notifications already in the phone's list: sent again as "notification" events. */
    @PluginMethod
    public void replayNotifications(PluginCall call) {
        if (GlyphNotificationListener.instance != null) GlyphNotificationListener.instance.replay();
        call.resolve();
    }

    @PluginMethod
    public void available(PluginCall call) {
        OnDevice.modelStatus(getContext(), chat -> {
            JSObject o = new JSObject();
            o.put("chat", chat);
            // GigaAM can always be brought in (Whisper.java); the phone's own recognizer covers the
            // rest on Android 13+. "speech" here only picks whether the app can hear at all.
            o.put("speech", true);
            o.put("notifications", true);
            call.resolve(o);
        });
    }

    // ── Whisper, glyphOS's own recognizer (Whisper.java: GigaAM v4 on the phone) ──

    @PluginMethod
    public void whisperStatus(PluginCall call) {
        Whisper.prepare(getContext()); // downloaded but not in memory yet: load it in the background
        call.resolve(Whisper.status(getContext()));
    }

    @PluginMethod
    public void whisperDownload(PluginCall call) {
        boolean wifiOnly = Boolean.TRUE.equals(call.getBoolean("wifiOnly", false));
        Whisper.download(getContext(), wifiOnly, fraction -> {
            JSObject p = new JSObject();
            p.put("fraction", fraction);
            notifyListeners("whisperProgress", p);
        }, new Whisper.Done() {
            @Override public void ok() { JSObject o = new JSObject(); o.put("done", true); call.resolve(o); }
            @Override public void fail(String why) { call.reject(why); }
        });
    }

    @PluginMethod
    public void whisperDelete(PluginCall call) {
        Whisper.delete(getContext());
        call.resolve();
    }

    @PluginMethod
    public void chat(PluginCall call) {
        OnDevice.chat(call.getString("system", ""), call.getString("prompt", ""), new OnDevice.Result() {
            @Override public void ok(String text) { JSObject o = new JSObject(); o.put("text", text); call.resolve(o); }
            @Override public void fail(String why) { call.reject(why); }
        });
    }

    /**
     * Speech to text: glyphOS's own recognizer, GigaAM v4 on the phone (Whisper.java), when it is
     * there and it hears the language asked (Russian, English, or "any"); the phone's own recognizer
     * for the other languages, and while GigaAM is not downloaded (Settings → Intelligence → Who listens).
     */
    @PluginMethod
    public void transcribe(PluginCall call) {
        byte[] wav = Base64.decode(call.getString("wav", ""), Base64.DEFAULT);
        String language = call.getString("language", "it-IT");
        if (Whisper.hears(language) && Whisper.isDownloaded(getContext())) {
            // What is shown while listening: only once the model is in memory (never making the sentence wait).
            if (language.startsWith("quick:") && !Whisper.isReady()) {
                JSObject o = new JSObject();
                o.put("text", "");
                o.put("language", "");
                call.resolve(o);
                return;
            }
            Whisper.transcribe(getContext(), wav, new OnDevice.Result() {
                @Override public void ok(String text) {
                    JSObject o = new JSObject();
                    o.put("text", text);
                    o.put("language", ""); // it finds Russian and English by itself; the app does not ask
                    o.put("by", "gigaam");
                    call.resolve(o);
                }
                @Override public void fail(String why) { call.reject(why); }
            });
            return;
        }
        OnDevice.transcribe(getContext(), wav, language, new OnDevice.Result() {
            @Override public void ok(String text) { JSObject o = new JSObject(); o.put("text", text); call.resolve(o); }
            @Override public void fail(String why) { call.reject(why); }
        });
    }

    @PluginMethod
    public void notificationAccess(PluginCall call) {
        String enabled = Settings.Secure.getString(getContext().getContentResolver(), "enabled_notification_listeners");
        ComponentName me = new ComponentName(getContext(), GlyphNotificationListener.class);
        JSObject o = new JSObject();
        o.put("supported", true);
        o.put("granted", enabled != null && enabled.contains(me.flattenToString()));
        call.resolve(o);
    }

    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    /** The pi app (apps/pi): Termux runs commands for us. Termux 0.118 makes this a service,
     * RunCommandService, guarded by its own dangerous permission - so the plugin holds that
     * permission (alias "termux"), asks for it once, and starts the service. Termux itself also
     * needs allow-external-apps = true (the user sets it in Termux' settings). The command starts
     * detached inside Termux (nohup), so it outlives the call. */
    @PluginMethod
    public void runTermux(PluginCall call) {
        String command = call.getString("command", "");
        if (command.isEmpty()) { call.reject("command"); return; }
        if (getPermissionState("termux") != PermissionState.GRANTED) {
            requestPermissionForAlias("termux", call, "runTermuxAfterAsk"); // one system dialog, then on
            return;
        }
        runTermuxNow(call);
    }

    @PermissionCallback
    private void runTermuxAfterAsk(PluginCall call, Map<String, PermissionState> states) {
        if (states.get("termux") == PermissionState.GRANTED) runTermuxNow(call);
        else call.reject("Termux commands: permission not granted");
    }

    private void runTermuxNow(PluginCall call) {
        // Termux 0.118's plugin API: not a command line but an executable + arguments, run in a
        // Termux session of its own (background: no window). bash -lc gives the command a login
        // shell, so $HOME, PATH and everything are Termux' own.
        Intent i = new Intent("com.termux.RUN_COMMAND");
        i.setPackage("com.termux");                 // explicit: background starts must be (the manifest also queries it)
        i.putExtra("com.termux.RUN_COMMAND_PATH", "/data/data/com.termux/files/usr/bin/bash");
        i.putExtra("com.termux.RUN_COMMAND_ARGUMENTS", new String[] { "-lc", call.getString("command", "") });
        String cwd = call.getString("cwd", "/data/data/com.termux/files/home");
        i.putExtra("com.termux.RUN_COMMAND_WORKDIR", cwd);
        i.putExtra("com.termux.RUN_COMMAND_BACKGROUND", true);
        try {
            getContext().startService(i);
            JSObject o = new JSObject();
            o.put("sent", true);
            call.resolve(o);
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage())); // start refused: the app shows it and tries again
        }
    }
}
