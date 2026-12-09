// SPDX-License-Identifier: GPL-3.0-or-later
package com.gabrielevierti.glyphos.nativeplugin;

import android.content.ComponentName;
import android.content.Intent;
import android.provider.Settings;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * glyphOS companion on Android: the phone's notifications for the glasses' Dashboard, and the
 * phone's own model (Gemini Nano, where there is one) and speech recognizer (Android 13+).
 */
@CapacitorPlugin(name = "GlyphNative")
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
            o.put("speech", OnDevice.canTranscribe(getContext()));
            o.put("notifications", true);
            call.resolve(o);
        });
    }

    @PluginMethod
    public void chat(PluginCall call) {
        OnDevice.chat(call.getString("system", ""), call.getString("prompt", ""), new OnDevice.Result() {
            @Override public void ok(String text) { JSObject o = new JSObject(); o.put("text", text); call.resolve(o); }
            @Override public void fail(String why) { call.reject(why); }
        });
    }

    @PluginMethod
    public void transcribe(PluginCall call) {
        byte[] wav = Base64.decode(call.getString("wav", ""), Base64.DEFAULT);
        OnDevice.transcribe(getContext(), wav, call.getString("language", "it-IT"), new OnDevice.Result() {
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
}
