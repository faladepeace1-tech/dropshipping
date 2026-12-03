package com.nexatech.inbox;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.WindowManager;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;

public class ScreenShareService extends Service {
    public static final String ACTION_START = "com.nexatech.inbox.action.START_SCREEN_SHARE";
    public static final String ACTION_STOP = "com.nexatech.inbox.action.STOP_SCREEN_SHARE";
    public static final String EXTRA_RESULT_CODE = "screen_share_result_code";
    public static final String EXTRA_RESULT_DATA = "screen_share_result_data";

    private static final String TAG = "NexatechInboxScreenShare";
    private static final String CHANNEL_ID = "nexatech_inbox_screen_share";
    private static final int NOTIFICATION_ID = 7304;
    private static final int MAX_LONG_EDGE = 960;
    private static final int JPEG_QUALITY = 58;
    private static final long MIN_FRAME_INTERVAL_MS = 125L;

    public interface Listener {
        void onFrame(String base64, int width, int height);
        void onStopped();
        void onError(String message);
    }

    private static volatile Listener listener;
    private static volatile boolean running;

    public static void setListener(Listener value) {
        listener = value;
    }

    public static boolean isRunning() {
        return running;
    }

    private MediaProjection mediaProjection;
    private MediaProjection.Callback projectionCallback;
    private VirtualDisplay virtualDisplay;
    private ImageReader imageReader;
    private HandlerThread captureThread;
    private Handler captureHandler;
    private int captureWidth;
    private int captureHeight;
    private int captureDensityDpi;
    private long lastFrameAt;
    private volatile boolean stopping;

    @Override
    public void onCreate() {
        super.onCreate();
        createNotificationChannel();
        startForegroundCompat(buildNotification());
        captureThread = new HandlerThread("NexatechScreenCapture");
        captureThread.start();
        captureHandler = new Handler(captureThread.getLooper());
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;
        if (ACTION_STOP.equals(action)) {
            stopCapture(true);
            return START_NOT_STICKY;
        }
        if (!ACTION_START.equals(action)) {
            stopCapture(false);
            return START_NOT_STICKY;
        }
        if (mediaProjection != null) return START_NOT_STICKY;
        int resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, 0);
        Intent resultData = intent.getParcelableExtra(EXTRA_RESULT_DATA);
        if (resultData == null) {
            fail("Could not start screen sharing.");
            return START_NOT_STICKY;
        }
        startCapture(resultCode, resultData);
        return START_NOT_STICKY;
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void startCapture(int resultCode, Intent resultData) {
        MediaProjectionManager manager =
            (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        MediaProjection projection;
        try {
            projection = manager.getMediaProjection(resultCode, resultData);
        } catch (Exception e) {
            Log.w(TAG, "getMediaProjection failed", e);
            fail("Could not start screen sharing.");
            return;
        }
        if (projection == null) {
            fail("Could not start screen sharing.");
            return;
        }
        mediaProjection = projection;
        projectionCallback = new MediaProjection.Callback() {
            @Override
            public void onStop() {
                stopCapture(true);
            }
        };
        projection.registerCallback(projectionCallback, new Handler(Looper.getMainLooper()));
        updateCaptureSize();
        if (!createVirtualDisplay()) {
            fail("Could not start screen sharing.");
            return;
        }
        lastFrameAt = 0L;
        running = true;
    }

    private boolean createVirtualDisplay() {
        if (mediaProjection == null || captureHandler == null) return false;
        ImageReader reader = ImageReader.newInstance(
            captureWidth,
            captureHeight,
            PixelFormat.RGBA_8888,
            2
        );
        reader.setOnImageAvailableListener(this::onImageAvailable, captureHandler);
        VirtualDisplay display;
        try {
            display = mediaProjection.createVirtualDisplay(
                "Nexatech screen sharing",
                captureWidth,
                captureHeight,
                captureDensityDpi,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                reader.getSurface(),
                null,
                captureHandler
            );
        } catch (Exception e) {
            Log.w(TAG, "createVirtualDisplay failed", e);
            reader.close();
            return false;
        }
        if (display == null) {
            reader.close();
            return false;
        }
        synchronized (this) {
            imageReader = reader;
            virtualDisplay = display;
        }
        return true;
    }

    @SuppressWarnings("deprecation")
    private void updateCaptureSize() {
        WindowManager windowManager = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
        DisplayMetrics metrics = new DisplayMetrics();
        int screenWidth = 0;
        int screenHeight = 0;
        int densityDpi = getResources().getDisplayMetrics().densityDpi;
        if (windowManager != null && windowManager.getDefaultDisplay() != null) {
            windowManager.getDefaultDisplay().getRealMetrics(metrics);
            screenWidth = metrics.widthPixels;
            screenHeight = metrics.heightPixels;
            if (metrics.densityDpi > 0) densityDpi = metrics.densityDpi;
        }
        if (screenWidth <= 0 || screenHeight <= 0) {
            screenWidth = 720;
            screenHeight = 1280;
        }
        float scale = Math.min(1f, (float) MAX_LONG_EDGE / Math.max(screenWidth, screenHeight));
        captureWidth = makeEven(Math.round(screenWidth * scale));
        captureHeight = makeEven(Math.round(screenHeight * scale));
        captureDensityDpi = Math.max(1, densityDpi);
    }

    private static int makeEven(int value) {
        int even = Math.max(2, value);
        return even % 2 == 0 ? even : even - 1;
    }

    private void onImageAvailable(ImageReader reader) {
        Image image = null;
        try {
            image = reader.acquireLatestImage();
            if (image == null) return;
            long now = SystemClock.elapsedRealtime();
            if (now - lastFrameAt < MIN_FRAME_INTERVAL_MS) return;
            lastFrameAt = now;
            Listener target = listener;
            if (target == null) return;
            Image.Plane plane = image.getPlanes()[0];
            int pixelStride = plane.getPixelStride();
            int rowStride = plane.getRowStride();
            int width = image.getWidth();
            int height = image.getHeight();
            int rowPadding = Math.max(0, rowStride - pixelStride * width);
            int paddedWidth = Math.max(width, width + rowPadding / pixelStride);
            ByteBuffer buffer = plane.getBuffer();
            buffer.rewind();
            Bitmap padded = Bitmap.createBitmap(paddedWidth, height, Bitmap.Config.ARGB_8888);
            padded.copyPixelsFromBuffer(buffer);
            Bitmap frame = padded;
            if (paddedWidth != width) {
                frame = Bitmap.createBitmap(padded, 0, 0, width, height);
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            frame.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, out);
            if (frame != padded) frame.recycle();
            padded.recycle();
            String encoded = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
            target.onFrame(encoded, width, height);
        } catch (Exception e) {
            Log.w(TAG, "frame capture failed", e);
        } finally {
            if (image != null) {
                try {
                    image.close();
                } catch (Exception ignored) {}
            }
        }
    }

    private void fail(String message) {
        Listener target = listener;
        if (target != null) target.onError(message);
        stopCapture(false);
    }

    private void stopCapture(boolean notifyStopped) {
        if (stopping) return;
        stopping = true;
        running = false;
        VirtualDisplay display;
        ImageReader reader;
        MediaProjection projection;
        MediaProjection.Callback callback;
        synchronized (this) {
            display = virtualDisplay;
            reader = imageReader;
            projection = mediaProjection;
            callback = projectionCallback;
            virtualDisplay = null;
            imageReader = null;
            mediaProjection = null;
            projectionCallback = null;
        }
        if (display != null) {
            try {
                display.release();
            } catch (Exception ignored) {}
        }
        if (reader != null) {
            try {
                reader.close();
            } catch (Exception ignored) {}
        }
        if (projection != null && callback != null) {
            try {
                projection.unregisterCallback(callback);
            } catch (Exception ignored) {}
        }
        if (projection != null) {
            try {
                projection.stop();
            } catch (Exception ignored) {}
        }
        try {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } catch (Exception ignored) {}
        stopSelf();
        if (notifyStopped) {
            Listener target = listener;
            if (target != null) target.onStopped();
        }
    }

    @Override
    public void onDestroy() {
        stopCapture(false);
        if (captureThread != null) {
            captureThread.quitSafely();
            captureThread = null;
            captureHandler = null;
        }
        super.onDestroy();
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager =
            (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            "Screen sharing",
            NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("Shown while your screen is shared in a Nexatech call.");
        channel.setShowBadge(false);
        manager.createNotificationChannel(channel);
    }

    private Notification buildNotification() {
        Intent stopIntent = new Intent(this, ScreenShareService.class);
        stopIntent.setAction(ACTION_STOP);
        PendingIntent stopPendingIntent = PendingIntent.getService(
            this,
            1,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_menu_share)
            .setContentTitle("Nexatech Inbox screen sharing")
            .setContentText("Your screen is visible in the call. Tap to stop sharing.")
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setOngoing(true)
            .setSilent(true)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop sharing", stopPendingIntent)
            .build();
    }

    private void startForegroundCompat(Notification notification) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
            );
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }
}
