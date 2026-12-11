package com.foliotide.app.plugins;

import android.view.KeyEvent;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;

import androidx.appcompat.app.AppCompatActivity;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * FolioReadPlugin — native reading affordances for FolioTide.
 *
 * Behaviors:
 * - setKeepAwake({ enabled }): toggles FLAG_KEEP_SCREEN_ON on the activity window.
 * - setBrightness({ value }): sets window brightness in [0.0, 1.0] (or -1 for system default).
 * - setVolumeKeyPaging({ enabled }): when enabled, intercepts volume up/down key events
 *   and emits "volumeKey" { direction: "up"|"down" } instead of changing system volume.
 *   When disabled, restores default volume-key behavior.
 *
 * Events:
 * - volumeKey { direction: "up" | "down" }
 */
@CapacitorPlugin(name = "FolioRead")
public class FolioReadPlugin extends Plugin {

    private boolean volumeKeyPagingEnabled = false;

    @Override
    public void load() {
        super.load();
        // Attach a key listener to the decor view so we can intercept volume keys.
        AppCompatActivity activity = getActivity();
        if (activity == null) return;
        activity.runOnUiThread(() -> {
            View decor = activity.getWindow().getDecorView();
            decor.setFocusableInTouchMode(true);
            decor.requestFocus();
            decor.setOnKeyListener((View v, int keyCode, KeyEvent event) -> {
                if (!volumeKeyPagingEnabled) return false;
                if (keyCode != KeyEvent.KEYCODE_VOLUME_UP && keyCode != KeyEvent.KEYCODE_VOLUME_DOWN) {
                    return false;
                }
                if (event.getAction() == KeyEvent.ACTION_DOWN) {
                    String direction = (keyCode == KeyEvent.KEYCODE_VOLUME_UP) ? "up" : "down";
                    JSObject payload = new JSObject();
                    payload.put("direction", direction);
                    notifyListeners("volumeKey", payload);
                }
                // Consume both DOWN and UP to prevent system volume change.
                return true;
            });
        });
    }

    @PluginMethod
    public void setKeepAwake(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", false);
        AppCompatActivity activity = getActivity();
        if (activity == null) {
            call.reject("No activity");
            return;
        }
        activity.runOnUiThread(() -> {
            Window window = activity.getWindow();
            if (enabled) {
                window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            } else {
                window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }
            JSObject ret = new JSObject();
            ret.put("enabled", enabled);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void setBrightness(PluginCall call) {
        Double value = call.getDouble("value");
        if (value == null) {
            call.reject("Missing 'value' (0.0-1.0, or -1 for system default)");
            return;
        }
        final float v = (value < 0) ? WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
                : (float) Math.max(0.0, Math.min(1.0, value));
        AppCompatActivity activity = getActivity();
        if (activity == null) {
            call.reject("No activity");
            return;
        }
        activity.runOnUiThread(() -> {
            Window window = activity.getWindow();
            WindowManager.LayoutParams lp = window.getAttributes();
            lp.screenBrightness = v;
            window.setAttributes(lp);
            JSObject ret = new JSObject();
            ret.put("value", v);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void setVolumeKeyPaging(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", false);
        volumeKeyPagingEnabled = enabled;
        JSObject ret = new JSObject();
        ret.put("enabled", enabled);
        call.resolve(ret);
    }

    @PluginMethod
    public void getVolumeKeyPaging(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("enabled", volumeKeyPagingEnabled);
        call.resolve(ret);
    }
}
