package com.nexatech.messages;

import android.Manifest;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.BridgeActivity;

import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {
    private static final int LAUNCH_PERMISSIONS_REQUEST = 7301;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView != null) {
            webView.addJavascriptInterface(new NexatechHost(), "NexatechHost");
        }
        maybeShowPermissionPrompt();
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
    }

    private boolean isAllowedExternal(String url) {
        if (url == null) return false;
        Uri uri = Uri.parse(url);
        String scheme = uri.getScheme();
        String host = uri.getHost();
        String path = uri.getPath();
        if (!"https".equalsIgnoreCase(scheme) || host == null) return false;
        if ("dropshipping-qef3.onrender.com".equalsIgnoreCase(host)) {
            return path == null || path.isEmpty() || "/".equals(path) || "/messages".equals(path)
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
