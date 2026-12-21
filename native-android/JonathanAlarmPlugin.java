package com.srujan.jonathan;

import android.Manifest;
import android.app.Activity;
import android.app.AlarmManager;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.view.WindowManager;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Calendar;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(name = "JonathanAlarm")
public class JonathanAlarmPlugin extends Plugin {

    public static final String PREFS_NAME = "jedidiah_native_alarms_v1";
    private static JonathanAlarmPlugin activeInstance;
    private static JSObject pendingTrigger;

    @Override
    public void load() {
        super.load();
        activeInstance = this;
    }

    @PluginMethod
    public void schedule(PluginCall call) {
        String id = call.getString("id");
        String time = call.getString("time"); // HH:mm
        String mode = call.getString("mode", "alarm");
        String label = call.getString("label", "Jedidiah Alarm");

        if (id == null || time == null || !time.contains(":")) {
            call.reject("Missing valid id or time (HH:mm)");
            return;
        }

        try {
            Context ctx = getContext();
            saveAlarmRecord(ctx, id, time, mode, label);
            long triggerAt = scheduleAlarmInternal(ctx, id, time, mode, label, false);

            JSObject ret = new JSObject();
            ret.put("scheduled", true);
            ret.put("id", id);
            ret.put("triggerAtMillis", triggerAt);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to schedule alarm: " + e.getMessage());
        }
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        String id = call.getString("id");
        if (id == null) {
            call.reject("Missing id");
            return;
        }
        Context ctx = getContext();
        cancelAlarmInternal(ctx, id);
        removeAlarmRecord(ctx, id);

        JSObject ret = new JSObject();
        ret.put("cancelled", true);
        ret.put("id", id);
        call.resolve(ret);
    }

    @PluginMethod
    public void clearAllAlarms(PluginCall call) {
        Context ctx = getContext();
        int cleared = clearAllInternal(ctx);
        JSObject ret = new JSObject();
        ret.put("cleared", cleared);
        call.resolve(ret);
    }

    @PluginMethod
    public void syncAllAlarms(PluginCall call) {
        Context ctx = getContext();
        clearAllInternal(ctx);

        JSArray list = call.getArray("alarms");
        int scheduledCount = 0;
        if (list != null) {
            for (int i = 0; i < list.length(); i++) {
                try {
                    JSONObject item = list.getJSONObject(i);
                    String id = item.optString("id", "");
                    String time = item.optString("time", "");
                    String mode = item.optString("mode", "alarm");
                    String label = item.optString("label", "Jedidiah");
                    if (!id.isEmpty() && time.contains(":")) {
                        saveAlarmRecord(ctx, id, time, mode, label);
                        scheduleAlarmInternal(ctx, id, time, mode, label, false);
                        scheduledCount++;
                    }
                } catch (Exception ignored) {}
            }
        }

        JSObject ret = new JSObject();
        ret.put("synced", scheduledCount);
        call.resolve(ret);
    }

    @PluginMethod
    public void listScheduled(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        Map<String, ?> all = prefs.getAll();
        JSONArray arr = new JSONArray();
        for (Object val : all.values()) {
            if (val instanceof String) {
                try {
                    arr.put(new JSONObject((String) val));
                } catch (Exception ignored) {}
            }
        }
        JSObject ret = new JSObject();
        ret.put("alarms", arr);
        ret.put("count", arr.length());
        call.resolve(ret);
    }

    @PluginMethod
    public void startRinging(PluginCall call) {
        String id = call.getString("id", "test_alarm");
        String mode = call.getString("mode", "alarm");
        String label = call.getString("label", "Wake-Up Alarm");
        JonathanAlarmService.start(getContext(), id, mode, label);
        JSObject ret = new JSObject();
        ret.put("started", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopRinging(PluginCall call) {
        JonathanAlarmService.stop(getContext());
        JSObject ret = new JSObject();
        ret.put("stopped", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void isRinging(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("ringing", JonathanAlarmService.isRinging());
        call.resolve(ret);
    }

    @PluginMethod
    public void checkPendingTrigger(PluginCall call) {
        if (pendingTrigger != null) {
            JSObject out = pendingTrigger;
            pendingTrigger = null;
            call.resolve(out);
        } else {
            call.resolve(new JSObject());
        }
    }

    @PluginMethod
    public void setKeepScreenOn(PluginCall call) {
        final boolean enabled = call.getBoolean("enabled", false);
        final Activity act = getActivity();
        if (act != null) {
            act.runOnUiThread(() -> {
                if (enabled) {
                    act.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                } else {
                    act.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            });
        }
        JSObject ret = new JSObject();
        ret.put("enabled", enabled);
        call.resolve(ret);
    }

    @PluginMethod
    public void getPermissionStatus(PluginCall call) {
        Context ctx = getContext();
        boolean notifications = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            notifications = ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
        }

        boolean exactAlarm = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            exactAlarm = am != null && am.canScheduleExactAlarms();
        }

        boolean fullScreenIntent = true;
        if (Build.VERSION.SDK_INT >= 34) {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            fullScreenIntent = nm != null && nm.canUseFullScreenIntent();
        }

        JSObject ret = new JSObject();
        ret.put("notifications", notifications);
        ret.put("exactAlarm", exactAlarm);
        ret.put("fullScreenIntent", fullScreenIntent);
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        call.resolve(ret);
    }

    @PluginMethod
    public void openAlarmSettings(PluginCall call) {
        String target = call.getString("target", "exact");
        Context ctx = getContext();
        Intent intent = null;

        try {
            if ("fullscreen".equals(target) && Build.VERSION.SDK_INT >= 34) {
                intent = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT);
                intent.setData(Uri.parse("package:" + ctx.getPackageName()));
            } else if ("exact".equals(target) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                intent = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM);
                intent.setData(Uri.parse("package:" + ctx.getPackageName()));
            } else if ("notifications".equals(target) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                intent.putExtra(Settings.EXTRA_APP_PACKAGE, ctx.getPackageName());
            } else {
                intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.parse("package:" + ctx.getPackageName()));
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not open settings: " + e.getMessage());
        }
    }

    public static void handleAlarmIntent(Intent intent) {
        if (intent == null || !intent.hasExtra(AlarmReceiver.EXTRA_ALARM_ID)) {
            return;
        }
        String id = intent.getStringExtra(AlarmReceiver.EXTRA_ALARM_ID);
        String mode = intent.getStringExtra(AlarmReceiver.EXTRA_ALARM_MODE);
        String label = intent.getStringExtra(AlarmReceiver.EXTRA_ALARM_LABEL);
        if (mode == null) mode = "alarm";

        intent.removeExtra(AlarmReceiver.EXTRA_ALARM_ID);

        JSObject payload = new JSObject();
        payload.put("id", id);
        payload.put("mode", mode);
        payload.put("label", label != null ? label : "Jedidiah");
        payload.put("fromNative", true);
        payload.put("nativeRinging", JonathanAlarmService.isRinging());
        payload.put("triggeredAt", System.currentTimeMillis());
        if ("slot".equals(mode)) {
            payload.put("slotId", id);
        } else {
            payload.put("alarmId", id);
        }

        if (activeInstance != null) {
            pendingTrigger = payload;
            activeInstance.notifyListeners("alarmTriggered", payload, true);
        } else {
            pendingTrigger = payload;
        }
    }

    public static long scheduleAlarmInternal(
        Context ctx,
        String id,
        String timeHHMM,
        String mode,
        String label,
        boolean forceTomorrow
    ) {
        String[] parts = timeHHMM.split(":");
        int hour = Integer.parseInt(parts[0].trim());
        int minute = Integer.parseInt(parts[1].trim());

        Calendar cal = Calendar.getInstance();
        cal.set(Calendar.HOUR_OF_DAY, hour);
        cal.set(Calendar.MINUTE, minute);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);

        if (forceTomorrow || cal.getTimeInMillis() <= System.currentTimeMillis() + 1000L) {
            cal.add(Calendar.DAY_OF_YEAR, 1);
        }

        long triggerAt = cal.getTimeInMillis();
        int requestCode = id.hashCode();

        Intent receiverIntent = new Intent(ctx, AlarmReceiver.class);
        receiverIntent.putExtra(AlarmReceiver.EXTRA_ALARM_ID, id);
        receiverIntent.putExtra(AlarmReceiver.EXTRA_ALARM_TIME, timeHHMM);
        receiverIntent.putExtra(AlarmReceiver.EXTRA_ALARM_MODE, mode);
        receiverIntent.putExtra(AlarmReceiver.EXTRA_ALARM_LABEL, label);

        PendingIntent alarmPi = PendingIntent.getBroadcast(
            ctx,
            requestCode,
            receiverIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return triggerAt;

        try {
            boolean canExact = true;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                canExact = am.canScheduleExactAlarms();
            }

            if (canExact) {
                Intent showIntent = new Intent(ctx, MainActivity.class);
                PendingIntent showPi = PendingIntent.getActivity(
                    ctx,
                    requestCode + 1,
                    showIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
                );
                AlarmManager.AlarmClockInfo clockInfo = new AlarmManager.AlarmClockInfo(triggerAt, showPi);
                am.setAlarmClock(clockInfo, alarmPi);
            } else {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, alarmPi);
            }
        } catch (SecurityException se) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, alarmPi);
        }

        return triggerAt;
    }

    public static void cancelAlarmInternal(Context ctx, String id) {
        Intent receiverIntent = new Intent(ctx, AlarmReceiver.class);
        PendingIntent pi = PendingIntent.getBroadcast(
            ctx,
            id.hashCode(),
            receiverIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am != null) {
            am.cancel(pi);
        }
    }

    public static int clearAllInternal(Context ctx) {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        Map<String, ?> all = prefs.getAll();
        int count = 0;
        for (String key : all.keySet()) {
            cancelAlarmInternal(ctx, key);
            count++;
        }
        prefs.edit().clear().apply();
        return count;
    }

    public static boolean hasAlarmRecord(Context ctx, String id) {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        return prefs.contains(id);
    }

    public static void saveAlarmRecord(Context ctx, String id, String time, String mode, String label) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("id", id);
            obj.put("time", time);
            obj.put("mode", mode);
            obj.put("label", label);
            SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().putString(id, obj.toString()).apply();
        } catch (Exception ignored) {}
    }

    public static void removeAlarmRecord(Context ctx, String id) {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().remove(id).apply();
    }

    public static void rescheduleAll(Context ctx) {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        Map<String, ?> all = prefs.getAll();
        for (Object val : all.values()) {
            if (!(val instanceof String)) continue;
            try {
                JSONObject obj = new JSONObject((String) val);
                scheduleAlarmInternal(
                    ctx,
                    obj.getString("id"),
                    obj.getString("time"),
                    obj.optString("mode", "alarm"),
                    obj.optString("label", "Jedidiah"),
                    false
                );
            } catch (Exception ignored) {}
        }
    }
}
