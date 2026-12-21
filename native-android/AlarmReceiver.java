package com.srujan.jonathan;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.PowerManager;

public class AlarmReceiver extends BroadcastReceiver {

    public static final String EXTRA_ALARM_ID = "jonathan_alarm_id";
    public static final String EXTRA_ALARM_TIME = "jonathan_alarm_time";
    public static final String EXTRA_ALARM_MODE = "jonathan_alarm_mode";
    public static final String EXTRA_ALARM_LABEL = "jonathan_alarm_label";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;

        String id = intent.getStringExtra(EXTRA_ALARM_ID);
        String time = intent.getStringExtra(EXTRA_ALARM_TIME);
        String mode = intent.getStringExtra(EXTRA_ALARM_MODE);
        String label = intent.getStringExtra(EXTRA_ALARM_LABEL);

        if (id == null || id.isEmpty()) id = "alarm_" + System.currentTimeMillis();
        if (mode == null || mode.isEmpty()) mode = "alarm";
        if (label == null || label.isEmpty()) {
            label = "slot".equals(mode) ? "Schedule Slot Reminder" : "Wake-Up Alarm";
        }

        // Hold brief WakeLock so Foreground Service starts reliably before receiver returns
        PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        if (pm != null) {
            PowerManager.WakeLock wl = pm.newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK,
                "Jedidiah:ReceiverWakeLock"
            );
            wl.acquire(10_000L);
        }

        // Reschedule automatically for tomorrow if record is still active in SharedPreferences
        if (time != null && time.contains(":") && JonathanAlarmPlugin.hasAlarmRecord(context, id)) {
            JonathanAlarmPlugin.scheduleAlarmInternal(context, id, time, mode, label, true);
        }

        // Start Foreground Service with looping native alarm audio + full-screen intent
        JonathanAlarmService.start(context, id, mode, label);
    }
}
