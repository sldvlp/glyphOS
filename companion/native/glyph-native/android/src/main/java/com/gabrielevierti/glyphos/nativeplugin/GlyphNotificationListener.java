// SPDX-License-Identifier: GPL-3.0-or-later
package com.gabrielevierti.glyphos.nativeplugin;

import android.app.Notification;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

/** Every notification the phone shows, to the plugin (and from there to the glasses' Dashboard). */
public class GlyphNotificationListener extends NotificationListenerService {
    interface Sink { void posted(String app, String title, String text, String key); void removed(String key); }
    static Sink sink;
    /** The running listener (once Android connected it): to read what is already there. */
    static GlyphNotificationListener instance;

    @Override
    public void onListenerConnected() {
        instance = this;
        replay();
    }

    @Override
    public void onListenerDisconnected() {
        instance = null;
    }

    /** Every notification already in the phone's list, as if just posted (oldest first). */
    void replay() {
        if (sink == null) return;
        try {
            StatusBarNotification[] all = getActiveNotifications();
            if (all == null) return;
            java.util.Arrays.sort(all, (a, b) -> Long.compare(a.getPostTime(), b.getPostTime()));
            for (StatusBarNotification sbn : all) onNotificationPosted(sbn);
        } catch (SecurityException ignored) {
        }
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        if (sink == null || sbn.isOngoing() || getPackageName().equals(sbn.getPackageName())) return;
        Notification n = sbn.getNotification();
        if ((n.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return;
        Bundle e = n.extras;
        CharSequence title = e.getCharSequence(Notification.EXTRA_TITLE);
        CharSequence text = e.getCharSequence(Notification.EXTRA_BIG_TEXT);
        if (text == null) text = e.getCharSequence(Notification.EXTRA_TEXT);
        String app = sbn.getPackageName();
        try {
            PackageManager pm = getPackageManager();
            ApplicationInfo info = pm.getApplicationInfo(app, 0);
            app = pm.getApplicationLabel(info).toString();
        } catch (PackageManager.NameNotFoundException ignored) {
        }
        sink.posted(app, title == null ? "" : title.toString(), text == null ? "" : text.toString(), sbn.getKey());
    }

    @Override
    public void onNotificationRemoved(StatusBarNotification sbn) {
        if (sink != null) sink.removed(sbn.getKey());
    }
}
