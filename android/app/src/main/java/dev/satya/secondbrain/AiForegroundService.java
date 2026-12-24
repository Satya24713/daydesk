package dev.satya.secondbrain;

import android.app.ActivityManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;

import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;

import java.util.HashSet;
import java.util.Set;

/**
 * Lightweight foreground service holding a lease while Daydesk AI is actively generating.
 * Gracefully degrades if the process is backgrounded or notification permissions are unavailable.
 */
public class AiForegroundService extends Service {
    public static final String CHANNEL_ID = "daydesk_ai_generation";
    public static final int NOTIFICATION_ID = 41001;
    public static final String ACTION_STOP_AI = "dev.satya.secondbrain.action.STOP_AI_GENERATION";

    private static final Object LEASE_LOCK = new Object();
    private static final Set<String> ACTIVE_OWNERS = new HashSet<>();
    private static final Handler MAIN_HANDLER = new Handler(Looper.getMainLooper());
    private static volatile AiForegroundService instance;
    private static volatile Runnable stopCallback;

    public static void setStopCallback(Runnable callback) {
        stopCallback = callback;
    }

    /**
     * Acquires a foreground-service lease for an active generation turn.
     * Returns true if the lease was registered (service start is best-effort).
     */
    public static boolean acquire(Context context, String owner) {
        if (context == null || owner == null || owner.trim().isEmpty()) return false;
        boolean shouldStart;
        synchronized (LEASE_LOCK) {
            if (!ACTIVE_OWNERS.add(owner)) return false;
            shouldStart = ACTIVE_OWNERS.size() == 1;
        }
        if (shouldStart) {
            startServiceSafely(context.getApplicationContext());
        }
        return true;
    }

    /** Releases a single owner's lease and stops the service when no owners remain. */
    public static void release(String owner) {
        if (owner == null || owner.trim().isEmpty()) return;
        boolean shouldStop;
        synchronized (LEASE_LOCK) {
            ACTIVE_OWNERS.remove(owner);
            shouldStop = ACTIVE_OWNERS.isEmpty();
        }
        if (shouldStop) {
            stopInstanceSafely();
        }
    }

    /** Releases all active leases (used on explicit cancel or bridge shutdown). */
    public static void releaseAll() {
        synchronized (LEASE_LOCK) {
            ACTIVE_OWNERS.clear();
        }
        stopInstanceSafely();
    }

    private static void startServiceSafely(Context appContext) {
        if (appContext == null) return;
        // Fail closed if the process is already backgrounded so Android 12+ does not throw
        // ForegroundServiceStartNotAllowedException / ForegroundServiceDidNotStartInTimeException.
        try {
            ActivityManager.RunningAppProcessInfo info = new ActivityManager.RunningAppProcessInfo();
            ActivityManager.getMyMemoryState(info);
            if (info.importance > ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND_SERVICE) {
                return;
            }
        } catch (Exception ignored) {
            // Proceed best-effort if process importance cannot be queried.
        }

        Intent intent = new Intent(appContext, AiForegroundService.class);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                appContext.startForegroundService(intent);
            } else {
                appContext.startService(intent);
            }
        } catch (RuntimeException ignored) {
            // Gracefully degrade when OS blocks background FGS start or notification permission is missing.
        }
    }

    private static void stopInstanceSafely() {
        final AiForegroundService svc = instance;
        if (svc == null) return;
        Runnable stop = () -> {
            synchronized (LEASE_LOCK) {
                if (!ACTIVE_OWNERS.isEmpty()) return;
            }
            try {
                svc.stopSelf();
            } catch (Exception ignored) { }
        };
        if (Looper.myLooper() == Looper.getMainLooper()) {
            stop.run();
        } else {
            MAIN_HANDLER.post(stop);
        }
    }

    public static void ensureChannel(Context ctx) {
        if (ctx == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "AI Generation",
                NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("Ongoing status while Daydesk AI is generating a reply");
        channel.setShowBadge(false);
        channel.setSound(null, null);
        nm.createNotificationChannel(channel);
    }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        ensureChannel(this);
        try {
            int fgsType = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                    ? ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                    : 0;
            ServiceCompat.startForeground(this, NOTIFICATION_ID, buildNotification(), fgsType);
        } catch (RuntimeException ignored) {
            // Degrade gracefully without crashing if startForeground is disallowed.
            try { stopSelf(); } catch (Exception ignored2) { }
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP_AI.equals(intent.getAction())) {
            Runnable cb = stopCallback;
            if (cb != null) {
                try { cb.run(); } catch (Exception ignored) { }
            }
            releaseAll();
            stopSelfResult(startId);
            return START_NOT_STICKY;
        }
        boolean empty;
        synchronized (LEASE_LOCK) {
            empty = ACTIVE_OWNERS.isEmpty();
        }
        if (empty) {
            stopSelfResult(startId);
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onTimeout(int startId, int fgsType) {
        releaseAll();
        stopSelf(startId);
    }

    @Override
    public void onDestroy() {
        if (instance == this) instance = null;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private Notification buildNotification() {
        int pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT
                | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        openIntent.putExtra("widget_action", "{\"action\":\"open_ai\"}");
        PendingIntent contentIntent = PendingIntent.getActivity(this, 41002, openIntent, pendingFlags);

        Intent stopIntent = new Intent(this, AiForegroundService.class);
        stopIntent.setAction(ACTION_STOP_AI);
        PendingIntent stopPendingIntent = PendingIntent.getService(this, 41003, stopIntent, pendingFlags);

        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_launcher)
                .setContentTitle("Daydesk AI")
                .setContentText("Daydesk AI is thinking…")
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setCategory(NotificationCompat.CATEGORY_PROGRESS)
                .setContentIntent(contentIntent)
                .addAction(0, "Stop", stopPendingIntent)
                .build();
    }
}
