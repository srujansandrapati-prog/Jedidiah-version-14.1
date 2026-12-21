package com.srujan.jonathan;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

public class JonathanAlarmService extends Service {

    public static final String ACTION_START = "com.srujan.jonathan.ACTION_START_ALARM";
    public static final String ACTION_STOP = "com.srujan.jonathan.ACTION_STOP_ALARM";
    private static final String CHANNEL_ID = "jedidiah_alarm_fg_v1";
    private static final int NOTIF_ID = 4099;

    private static volatile boolean ringing = false;

    private MediaPlayer mediaPlayer;
    private Vibrator vibrator;
    private PowerManager.WakeLock cpuWakeLock;

    public static boolean isRinging() {
        return ringing;
    }

    public static void start(Context context, String id, String mode, String label) {
        Intent intent = new Intent(context, JonathanAlarmService.class);
        intent.setAction(ACTION_START);
        intent.putExtra(AlarmReceiver.EXTRA_ALARM_ID, id);
        intent.putExtra(AlarmReceiver.EXTRA_ALARM_MODE, mode);
        intent.putExtra(AlarmReceiver.EXTRA_ALARM_LABEL, label);
        ContextCompat.startForegroundService(context, intent);
    }

    public static void stop(Context context) {
        ringing = false;
        Intent intent = new Intent(context, JonathanAlarmService.class);
        intent.setAction(ACTION_STOP);
        try {
            context.stopService(intent);
        } catch (Exception ignored) {}
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopAlarmAndSelf();
            return START_NOT_STICKY;
        }

        String id = intent != null ? intent.getStringExtra(AlarmReceiver.EXTRA_ALARM_ID) : null;
        String mode = intent != null ? intent.getStringExtra(AlarmReceiver.EXTRA_ALARM_MODE) : "alarm";
        String label = intent != null ? intent.getStringExtra(AlarmReceiver.EXTRA_ALARM_LABEL) : null;

        if (id == null) id = "alarm_" + System.currentTimeMillis();
        if (mode == null) mode = "alarm";
        if (label == null || label.isEmpty()) {
            label = "slot".equals(mode) ? "Schedule Slot Reminder" : "Wake-Up Alarm";
        }

        ringing = true;
        acquireWakeLocks();
        createSilentAlarmChannel();

        Intent fullScreenIntent = new Intent(this, MainActivity.class);
        fullScreenIntent.setFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK |
            Intent.FLAG_ACTIVITY_CLEAR_TOP |
            Intent.FLAG_ACTIVITY_SINGLE_TOP
        );
        fullScreenIntent.putExtra(AlarmReceiver.EXTRA_ALARM_ID, id);
        fullScreenIntent.putExtra(AlarmReceiver.EXTRA_ALARM_MODE, mode);
        fullScreenIntent.putExtra(AlarmReceiver.EXTRA_ALARM_LABEL, label);

        int reqCode = Math.abs(id.hashCode());
        PendingIntent fullScreenPi = PendingIntent.getActivity(
            this,
            reqCode,
            fullScreenIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        String title = "slot".equals(mode) ? "Jedidiah Schedule Slot" : "Jedidiah Wake-Up Alarm";

        Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle(title)
            .setContentText(label)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setFullScreenIntent(fullScreenPi, true)
            .setContentIntent(fullScreenPi)
            .build();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        } else {
            startForeground(NOTIF_ID, notification);
        }

        // Start native looping alarm audio & vibration (works even while locked/closed)
        startAlarmAudio();
        startVibration();

        // Attempt direct launch onto screen (lock-screen fallback is handled by fullScreenPi)
        try {
            startActivity(fullScreenIntent);
        } catch (Exception ignored) {}

        return START_NOT_STICKY;
    }

    @SuppressWarnings("deprecation")
    private void acquireWakeLocks() {
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (pm == null) return;

        if (cpuWakeLock == null || !cpuWakeLock.isHeld()) {
            cpuWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Jedidiah:AlarmServiceCPU");
            cpuWakeLock.acquire(10 * 60 * 1000L);
        }

        try {
            PowerManager.WakeLock screenWl = pm.newWakeLock(
                PowerManager.SCREEN_BRIGHT_WAKE_LOCK |
                PowerManager.ACQUIRE_CAUSES_WAKEUP |
                PowerManager.ON_AFTER_RELEASE,
                "Jedidiah:AlarmScreenWake"
            );
            screenWl.acquire(6000L);
        } catch (Exception ignored) {}
    }

    private void startAlarmAudio() {
        stopAlarmAudio();

        Uri alarmUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
        if (alarmUri == null) alarmUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
        if (alarmUri == null) alarmUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        if (alarmUri == null) return;

        try {
            mediaPlayer = new MediaPlayer();
            mediaPlayer.setDataSource(this, alarmUri);
            mediaPlayer.setAudioAttributes(
                new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()
            );
            mediaPlayer.setLooping(true);
            mediaPlayer.prepare();
            mediaPlayer.start();
        } catch (Exception e) {
            stopAlarmAudio();
        }
    }

    private void stopAlarmAudio() {
        if (mediaPlayer != null) {
            try {
                if (mediaPlayer.isPlaying()) mediaPlayer.stop();
                mediaPlayer.reset();
                mediaPlayer.release();
            } catch (Exception ignored) {}
            mediaPlayer = null;
        }
    }

    @SuppressWarnings("deprecation")
    private void startVibration() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                VibratorManager vm = (VibratorManager) getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                if (vm != null) vibrator = vm.getDefaultVibrator();
            } else {
                vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            }

            if (vibrator != null && vibrator.hasVibrator()) {
                long[] pattern = new long[]{0, 700, 400};
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0));
                } else {
                    vibrator.vibrate(pattern, 0);
                }
            }
        } catch (Exception ignored) {}
    }

    private void stopVibration() {
        if (vibrator != null) {
            try {
                vibrator.cancel();
            } catch (Exception ignored) {}
            vibrator = null;
        }
    }

    private void createSilentAlarmChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null || nm.getNotificationChannel(CHANNEL_ID) != null) return;

        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            "Jedidiah Active Alarms",
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("Full-screen wake-up alarms and schedule slot reminders");
        channel.setBypassDnd(true);
        channel.setLockscreenVisibility(NotificationCompat.VISIBILITY_PUBLIC);
        channel.setSound(null, null);
        channel.enableVibration(false);
        nm.createNotificationChannel(channel);
    }

    private void stopAlarmAndSelf() {
        ringing = false;
        stopAlarmAudio();
        stopVibration();
        if (cpuWakeLock != null && cpuWakeLock.isHeld()) {
            try {
                cpuWakeLock.release();
            } catch (Exception ignored) {}
            cpuWakeLock = null;
        }
        try {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } catch (Exception ignored) {}
        stopSelf();
    }

    @Override
    public void onDestroy() {
        ringing = false;
        stopAlarmAudio();
        stopVibration();
        if (cpuWakeLock != null && cpuWakeLock.isHeld()) {
            try {
                cpuWakeLock.release();
            } catch (Exception ignored) {}
            cpuWakeLock = null;
        }
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
