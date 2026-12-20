package com.nexatech.messages;

import android.Manifest;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.BridgeActivity;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

public class MainActivity extends BridgeActivity {
    private static final int LAUNCH_PERMISSIONS_REQUEST = 7301;
    private static final int SCREEN_CAPTURE_REQUEST = 7302;
    private static final long EXIT_CONFIRM_MS = 2000L;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final AtomicReference<String> pendingScreenFrame = new AtomicReference<>();
    private final Object screenFrameLock = new Object();
    private final AtomicBoolean screenShareRequestInFlight = new AtomicBoolean(false);

    private WebView webView;
    private ScreenShareService.Listener screenShareListener;
    private boolean screenFrameDispatchScheduled;
    private volatile boolean screenShareConsentCancelled;
    private boolean exitArmed;
    private long exitArmedAt;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView != null) {
            webView.addJavascriptInterface(new NexatechHost(), "NexatechHost");
            screenShareListener = new ScreenShareService.Listener() {
                @Override
                public void onFrame(String base64, int width, int height) {
                    queueScreenFrame(base64, width, height);
                }

                @Override
                public void onStopped() {
                    evaluateJs("window.NexatechScreenShareStopped&&window.NexatechScreenShareStopped();");
                }

                @Override
                public void onError(String message) {
                    notifyScreenShareError(message);
                }
            };
            ScreenShareService.setListener(screenShareListener);
        }
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                handleBackRequested();
            }
        });
        maybeShowPermissionPrompt();
        if (webView != null) {
            webView.post(() -> handleAuthDeepLink(getIntent()));
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleAuthDeepLink(intent);
    }

    private void handleAuthDeepLink(Intent intent) {
        if (intent == null || intent.getData() == null) return;
        Uri data = intent.getData();
        if (!"nexatechmessages".equalsIgnoreCase(data.getScheme()) || !"auth".equalsIgnoreCase(data.getHost())) return;
        String code = data.getQueryParameter("code");
        String error = data.getQueryParameter("error");
        String target;
        if (code != null && !code.isEmpty() && code.length() <= 200) {
            target = new Uri.Builder()
                .scheme("https")
                .authority("nexatechds.com")
                .path("auth/mobile")
                .appendQueryParameter("code", code)
                .build()
                .toString();
        } else {
            if (error == null || !error.matches("[a-z_]{1,40}")) error = "google_failed";
            target = new Uri.Builder()
                .scheme("https")
                .authority("nexatechds.com")
                .path("login")
                .appendQueryParameter("error", error)
                .build()
                .toString();
        }
        if (webView == null) webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView == null) return;
        intent.setData(null);
        final String url = target;
        webView.post(() -> {
            if (webView != null) webView.loadUrl(url);
        });
    }

    private void handleBackRequested() {
        if (webView == null) {
            handleRootBack();
            return;
        }
        try {
            webView.evaluateJavascript(
                "(function(){try{return !!(window.NexatechHandleBack&&window.NexatechHandleBack());}catch(e){return false;}})()",
                value -> {
                    boolean handled = "true".equals(value) || "\"true\"".equals(value);
                    if (handled) {
                        resetExitConfirm();
                    } else {
                        handleRootBack();
                    }
                }
            );
        } catch (Exception e) {
            handleRootBack();
        }
    }

    private void handleRootBack() {
        long now = SystemClock.elapsedRealtime();
        if (exitArmed && now - exitArmedAt <= EXIT_CONFIRM_MS) {
            exitArmed = false;
            finishAndRemoveTask();
            return;
        }
        exitArmed = true;
        exitArmedAt = now;
        Toast.makeText(this, "Press back again to exit", Toast.LENGTH_SHORT).show();
        mainHandler.postDelayed(() -> {
            if (exitArmed && SystemClock.elapsedRealtime() - exitArmedAt > EXIT_CONFIRM_MS) {
                exitArmed = false;
            }
        }, EXIT_CONFIRM_MS + 100);
    }

    private void resetExitConfirm() {
        exitArmed = false;
        exitArmedAt = 0L;
    }

    @Override
    public void onResume() {
        super.onResume();
        if (webView != null) {
            try {
                webView.onResume();
                webView.resumeTimers();
            } catch (Exception ignored) {}
        }
    }

    @Override
    public void onPause() {
        super.onPause();
        if (ScreenShareService.isRunning() && webView != null) {
            try {
                webView.onResume();
                webView.resumeTimers();
            } catch (Exception ignored) {}
        }
    }

    @Override
    public void onDestroy() {
        ScreenShareService.setListener(null);
        try {
            stopService(new Intent(this, ScreenShareService.class));
        } catch (Exception ignored) {}
        super.onDestroy();
    }

    public class NexatechHost {
        @JavascriptInterface
        public void openExternal(String url) {
            if (!isAllowedExternal(url)) return;
            runOnUiThread(() -> {
                Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                intent.addCategory(Intent.CATEGORY_BROWSABLE);
                try {
                    startActivity(intent);
                } catch (ActivityNotFoundException e) {
                    Toast.makeText(
                        MainActivity.this,
                        "No browser found. Please install a browser to open this link.",
                        Toast.LENGTH_LONG
                    ).show();
                }
            });
        }

        @JavascriptInterface
        public boolean startScreenShare() {
            if (ScreenShareService.isRunning()) return true;
            if (!screenShareRequestInFlight.compareAndSet(false, true)) return true;
            screenShareConsentCancelled = false;
            runOnUiThread(() -> {
                if (!isTrustedAppPage()) {
                    screenShareRequestInFlight.set(false);
                    return;
                }
                if (isFinishing() || isDestroyed()) {
                    screenShareRequestInFlight.set(false);
                    notifyScreenShareError("Screen sharing is unavailable right now.");
                    return;
                }
                try {
                    MediaProjectionManager manager =
                        (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
                    if (manager == null) throw new IllegalStateException("MediaProjection unavailable");
                    startActivityForResult(manager.createScreenCaptureIntent(), SCREEN_CAPTURE_REQUEST);
                } catch (Exception e) {
                    screenShareRequestInFlight.set(false);
                    notifyScreenShareError("Could not open screen sharing permission.");
                }
            });
            return true;
        }

        @JavascriptInterface
        public void stopScreenShare() {
            screenShareConsentCancelled = true;
            screenShareRequestInFlight.set(false);
            runOnUiThread(() -> {
                if (!isTrustedAppPage()) return;
                try {
                    stopService(new Intent(MainActivity.this, ScreenShareService.class));
                } catch (Exception ignored) {}
            });
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == SCREEN_CAPTURE_REQUEST) {
            boolean cancelled = screenShareConsentCancelled;
            screenShareConsentCancelled = false;
            screenShareRequestInFlight.set(false);
            if (cancelled) return;
            if (resultCode != RESULT_OK || data == null) {
                notifyScreenShareError("Screen sharing was cancelled.");
                return;
            }
            Intent serviceIntent = new Intent(this, ScreenShareService.class)
                .setAction(ScreenShareService.ACTION_START)
                .putExtra(ScreenShareService.EXTRA_RESULT_CODE, resultCode)
                .putExtra(ScreenShareService.EXTRA_RESULT_DATA, data);
            try {
                ContextCompat.startForegroundService(this, serviceIntent);
            } catch (Exception e) {
                notifyScreenShareError("Could not start screen sharing.");
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    private boolean isTrustedAppPage() {
        if (webView == null) return false;
        String current = webView.getUrl();
        if (current == null) return false;
        Uri uri = Uri.parse(current);
        String host = uri.getHost();
        String path = uri.getPath();
        if (host == null || path == null || !path.startsWith("/messages")) return false;
        return "nexatechds.com".equalsIgnoreCase(host)
            || "www.nexatechds.com".equalsIgnoreCase(host)
            || "dropshippingstore.dpdns.org".equalsIgnoreCase(host);
    }

    private void queueScreenFrame(String base64, int width, int height) {
        if (base64 == null || webView == null) return;
        String js = "window.NexatechScreenShareFrame&&window.NexatechScreenShareFrame('data:image/jpeg;base64,"
            + base64 + "'," + width + "," + height + ");";
        pendingScreenFrame.set(js);
        boolean schedule;
        synchronized (screenFrameLock) {
            schedule = !screenFrameDispatchScheduled;
            if (schedule) screenFrameDispatchScheduled = true;
        }
        if (schedule) mainHandler.post(this::dispatchScreenFrame);
    }

    private void dispatchScreenFrame() {
        String js = pendingScreenFrame.getAndSet(null);
        if (js != null) evaluateJsNow(js);
        boolean more;
        synchronized (screenFrameLock) {
            more = pendingScreenFrame.get() != null;
            if (!more) screenFrameDispatchScheduled = false;
        }
        if (more) mainHandler.post(this::dispatchScreenFrame);
    }

    private void notifyScreenShareError(String message) {
        evaluateJs("window.NexatechScreenShareError&&window.NexatechScreenShareError("
            + JSONObject.quote(message) + ");");
    }

    private void evaluateJs(String js) {
        if (webView == null) return;
        mainHandler.post(() -> evaluateJsNow(js));
    }

    private void evaluateJsNow(String js) {
        if (webView == null) return;
        try {
            webView.evaluateJavascript(js, null);
        } catch (Exception ignored) {}
    }

    private boolean isAllowedExternal(String url) {
        if (url == null) return false;
        Uri uri = Uri.parse(url);
        String scheme = uri.getScheme();
        String host = uri.getHost();
        String path = uri.getPath();
        if (!"https".equalsIgnoreCase(scheme) || host == null) return false;
        if ("nexatechds.com".equalsIgnoreCase(host) || "www.nexatechds.com".equalsIgnoreCase(host)) {
            return path == null || path.isEmpty() || "/".equals(path) || "/messages".equals(path)
                || "/auth/google/start".equals(path)
                || path.startsWith("/api/dm/attachments/");
        }
        if ("www.google.com".equalsIgnoreCase(host) || "maps.google.com".equalsIgnoreCase(host)) {
            return path != null && path.startsWith("/maps");
        }
        return false;
    }

    private void maybeShowPermissionPrompt() {
        SharedPreferences prefs = getSharedPreferences("nexatech", MODE_PRIVATE);
        if (prefs.getBoolean("launch_permission_prompt_shown", false)) return;
        prefs.edit().putBoolean("launch_permission_prompt_shown", true).apply();
        new AlertDialog.Builder(this)
            .setTitle("Calls, location and alerts")
            .setMessage("Nexatech Messages uses your microphone and camera for calls, your location only when you choose to share it, and notifications so you hear back from Nexatech. You can change these anytime in Android settings.")
            .setPositiveButton("Continue", (dialog, which) -> requestLaunchPermissions())
            .setNegativeButton("Not now", null)
            .show();
    }

    private void requestLaunchPermissions() {
        List<String> missing = new ArrayList<>();
        addMissingPermission(missing, Manifest.permission.CAMERA);
        addMissingPermission(missing, Manifest.permission.RECORD_AUDIO);
        addMissingPermission(missing, Manifest.permission.ACCESS_COARSE_LOCATION);
        addMissingPermission(missing, Manifest.permission.ACCESS_FINE_LOCATION);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            addMissingPermission(missing, Manifest.permission.POST_NOTIFICATIONS);
        }
        if (!missing.isEmpty()) {
            ActivityCompat.requestPermissions(this, missing.toArray(new String[0]), LAUNCH_PERMISSIONS_REQUEST);
        }
    }

    private void addMissingPermission(List<String> missing, String permission) {
        if (ContextCompat.checkSelfPermission(this, permission) != PackageManager.PERMISSION_GRANTED) {
            missing.add(permission);
        }
    }
}
