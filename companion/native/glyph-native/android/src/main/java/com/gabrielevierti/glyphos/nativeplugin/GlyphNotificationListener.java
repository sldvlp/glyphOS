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
    interface Sink { void posted(String app, String title, String text); }
    static Sink sink;

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        if (sink == null || sbn.isOngoing() || getPackageName().equals(sbn.getPackageName())) return;
        Notification n = sbn.getNotification();
        if ((n.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return;
        Bundle e = n.extras;
        CharSequence title = e.getCharSequence(Notification.EXTRA_TITLE);
        CharSequence text = e.getCharSequence(Notification.EXTRA_TEXT);
        String app = sbn.getPackageName();
        try {
            PackageManager pm = getPackageManager();
            ApplicationInfo info = pm.getApplicationInfo(app, 0);
            app = pm.getApplicationLabel(info).toString();
        } catch (PackageManager.NameNotFoundException ignored) {
        }
        sink.posted(app, title == null ? "" : title.toString(), text == null ? "" : text.toString());
    }
}
