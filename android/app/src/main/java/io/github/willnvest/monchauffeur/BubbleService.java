package io.github.willnvest.monchauffeur;

import android.app.ActivityManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Outline;
import android.graphics.PixelFormat;
import android.os.Build;
import android.os.IBinder;
import android.provider.Settings;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewOutlineProvider;
import android.view.WindowManager;
import android.widget.ImageView;
import android.widget.TextView;

import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;

import java.util.List;

/**
 * Bulle flottante (comme Uber ou Messenger) : toujours visible par-dessus les autres applications,
 * on la déplace du doigt, on la touche pour revenir à Mon Chauffeur, on la glisse sur la croix pour la masquer.
 */
public class BubbleService extends Service {
    private static final String PREFS = "bulle";
    private static final String KEY_ENABLED = "active";
    private static final String CHANNEL = "bulle";
    static final String ACTION_HIDE = "masquer";
    static final String ACTION_DISABLE = "desactiver";

    private WindowManager wm;
    private ImageView bubble;
    private TextView closeZone;
    private WindowManager.LayoutParams lp, closeLp;

    public static boolean isEnabled(Context c) { return c.getSharedPreferences(PREFS, MODE_PRIVATE).getBoolean(KEY_ENABLED, false); }
    public static void setEnabled(Context c, boolean on) { c.getSharedPreferences(PREFS, MODE_PRIVATE).edit().putBoolean(KEY_ENABLED, on).apply(); }
    public static boolean canDraw(Context c) { return Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(c); }

    public static void startIfEnabled(Context c) {
        if (isEnabled(c) && canDraw(c)) {
            try { ContextCompat.startForegroundService(c, new Intent(c, BubbleService.class)); } catch (Exception ignored) { }
        }
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override
    public void onCreate() {
        super.onCreate();
        startAsForeground();
        if (!canDraw(this)) { stopSelf(); return; }
        wm = (WindowManager) getSystemService(WINDOW_SERVICE);
        addBubble();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;
        if (ACTION_DISABLE.equals(action)) setEnabled(this, false);
        if (ACTION_HIDE.equals(action) || ACTION_DISABLE.equals(action)) { stopSelf(); return START_NOT_STICKY; }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        try { if (bubble != null) wm.removeView(bubble); } catch (Exception ignored) { }
        try { if (closeZone != null && closeZone.isAttachedToWindow()) wm.removeView(closeZone); } catch (Exception ignored) { }
        super.onDestroy();
    }

    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    private int overlayType() {
        return Build.VERSION.SDK_INT >= 26 ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY : WindowManager.LayoutParams.TYPE_PHONE;
    }

    private void addBubble() {
        int size = dp(58);
        bubble = new ImageView(this);
        bubble.setImageResource(R.drawable.bubble_icon);
        bubble.setScaleType(ImageView.ScaleType.CENTER_CROP);
        bubble.setContentDescription("Ouvrir Mon Chauffeur");
        bubble.setElevation(dp(6));
        bubble.setOutlineProvider(new ViewOutlineProvider() {
            @Override public void getOutline(View v, Outline o) { o.setOval(0, 0, v.getWidth(), v.getHeight()); }
        });
        bubble.setClipToOutline(true);

        lp = new WindowManager.LayoutParams(size, size, overlayType(),
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                PixelFormat.TRANSLUCENT);
        lp.gravity = Gravity.TOP | Gravity.START;
        DisplayMetrics dm = getResources().getDisplayMetrics();
        lp.x = dm.widthPixels - size - dp(8);
        lp.y = dm.heightPixels / 3;

        closeZone = new TextView(this);
        closeZone.setText("✕");
        closeZone.setTextSize(26);
        closeZone.setTextColor(0xFFFFFFFF);
        closeZone.setGravity(Gravity.CENTER);
        closeZone.setBackgroundResource(R.drawable.bubble_close);
        closeLp = new WindowManager.LayoutParams(dp(64), dp(64), overlayType(),
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE, PixelFormat.TRANSLUCENT);
        closeLp.gravity = Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL;
        closeLp.y = dp(56);

        bubble.setOnTouchListener(new View.OnTouchListener() {
            int startX, startY; float downX, downY; boolean moved;
            @Override public boolean onTouch(View v, MotionEvent e) {
                switch (e.getAction()) {
                    case MotionEvent.ACTION_DOWN:
                        startX = lp.x; startY = lp.y; downX = e.getRawX(); downY = e.getRawY(); moved = false;
                        return true;
                    case MotionEvent.ACTION_MOVE:
                        int dx = Math.round(e.getRawX() - downX), dy = Math.round(e.getRawY() - downY);
                        if (!moved && Math.abs(dx) + Math.abs(dy) > dp(8)) { moved = true; showClose(true); }
                        if (moved) { lp.x = startX + dx; lp.y = startY + dy; wm.updateViewLayout(bubble, lp); }
                        return true;
                    case MotionEvent.ACTION_UP:
                        showClose(false);
                        if (!moved) { openApp(); return true; }
                        if (overClose(e.getRawX(), e.getRawY())) { stopSelf(); return true; }
                        snapToEdge();
                        return true;
                }
                return false;
            }
        });
        wm.addView(bubble, lp);
    }

    private void showClose(boolean show) {
        try {
            if (show && !closeZone.isAttachedToWindow()) wm.addView(closeZone, closeLp);
            if (!show && closeZone.isAttachedToWindow()) wm.removeView(closeZone);
        } catch (Exception ignored) { }
    }

    private boolean overClose(float x, float y) {
        DisplayMetrics dm = getResources().getDisplayMetrics();
        float cx = dm.widthPixels / 2f, cy = dm.heightPixels - dp(56) - dp(32);
        return Math.hypot(x - cx, y - cy) < dp(80);
    }

    private void snapToEdge() {
        DisplayMetrics dm = getResources().getDisplayMetrics();
        int size = lp.width;
        lp.x = (lp.x + size / 2 < dm.widthPixels / 2) ? dp(8) : dm.widthPixels - size - dp(8);
        lp.y = Math.max(dp(24), Math.min(lp.y, dm.heightPixels - size - dp(48)));
        wm.updateViewLayout(bubble, lp);
    }

    /** Revient à l'application là où le chauffeur l'avait laissée (sans recharger la page). */
    private void openApp() {
        try {
            ActivityManager am = (ActivityManager) getSystemService(ACTIVITY_SERVICE);
            List<ActivityManager.AppTask> tasks = am.getAppTasks();
            if (!tasks.isEmpty()) { tasks.get(0).moveToFront(); return; }
        } catch (Exception ignored) { }
        Intent i = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        startActivity(i);
    }

    private void startAsForeground() {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Bulle flottante", NotificationManager.IMPORTANCE_MIN);
            ch.setDescription("Indique que la bulle d'accès rapide est affichée");
            ch.setShowBadge(false);
            nm.createNotificationChannel(ch);
        }
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), piFlags);
        PendingIntent hide = PendingIntent.getService(this, 1, new Intent(this, BubbleService.class).setAction(ACTION_HIDE), piFlags);
        PendingIntent off = PendingIntent.getService(this, 2, new Intent(this, BubbleService.class).setAction(ACTION_DISABLE), piFlags);
        Notification n = new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle("Bulle Mon Chauffeur active")
                .setContentText("Touchez la bulle pour revenir à l'application")
                .setContentIntent(open)
                .addAction(0, "Masquer", hide)
                .addAction(0, "Désactiver", off)
                .setOngoing(true)
                .setPriority(NotificationCompat.PRIORITY_MIN)
                .build();
        int type = Build.VERSION.SDK_INT >= 34 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE : 0;
        ServiceCompat.startForeground(this, 42, n, type);
    }
}
