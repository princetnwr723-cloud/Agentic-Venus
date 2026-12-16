package com.agenticvenus.app;

import android.Manifest;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/** The bridge between the web app (JavaScript) and Venus Dive. */
@CapacitorPlugin(
    name = "VenusDive",
    permissions = { @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = "mic") }
)
public class VenusDivePlugin extends Plugin {

    private Context ctx() { return getContext().getApplicationContext(); }

    @Override
    public void load() {
        VenusDiveAgent.listener = new VenusDiveAgent.Listener() {
            @Override public void on(String state, String text) {
                JSObject o = new JSObject();
                o.put("state", state);
                o.put("text", text);
                notifyListeners("dive", o);
            }
        };
    }

    @Override
    protected void handleOnDestroy() {
        VenusDiveAgent.listener = null;
    }

    private boolean serviceEnabled() {
        try {
            String enabled = Settings.Secure.getString(ctx().getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
            String me = new ComponentName(ctx(), VenusDiveService.class).flattenToString();
            return enabled != null && enabled.contains(me);
        } catch (Exception e) {
            return false;
        }
    }

    @PluginMethod
    public void status(PluginCall call) {
        VenusDiveService s = VenusDiveService.inst;
        JSObject o = new JSObject();
        o.put("serviceEnabled", serviceEnabled());
        o.put("serviceConnected", s != null);
        o.put("mic", VenusDiveVoice.micGranted(ctx()));
        o.put("loggedIn", VenusCore.configured(ctx()));
        o.put("running", s != null && s.agent != null && s.agent.isRunning());
        o.put("state", VenusDiveAgent.lastState);
        o.put("text", VenusDiveAgent.lastText);
        o.put("sdk", Build.VERSION.SDK_INT);
        // Android 13+ blocks accessibility for apps installed outside the Play Store until "Allow restricted settings" is switched on
        o.put("restrictedLikely", Build.VERSION.SDK_INT >= 33 && !serviceEnabled());
        call.resolve(o);
    }

    @PluginMethod
    public void openAccessibilitySettings(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
        }
    }

    @PluginMethod
    public void requestMic(PluginCall call) {
        if (getPermissionState("mic") == PermissionState.GRANTED) {
            JSObject o = new JSObject();
            o.put("granted", true);
            call.resolve(o);
        } else {
            requestPermissionForAlias("mic", call, "micResult");
        }
    }

    @PermissionCallback
    private void micResult(PluginCall call) {
        JSObject o = new JSObject();
        o.put("granted", getPermissionState("mic") == PermissionState.GRANTED);
        call.resolve(o);
    }

    @PluginMethod
    public void configure(PluginCall call) {
        VenusDiveAgent.saveSettings(ctx(), call.getString("lang", "en-IN"), call.getBoolean("speak", true));
        call.resolve();
    }

    @PluginMethod
    public void start(PluginCall call) {
        VenusDiveService s = VenusDiveService.inst;
        if (s == null || s.agent == null) { call.reject("Turn on Venus Dive in Accessibility settings first."); return; }
        String goal = call.getString("goal", "");
        if (goal == null || goal.trim().isEmpty()) { call.reject("Say or type what you want done."); return; }
        if (!s.agent.start(goal)) { call.reject("Venus Dive is already working on something."); return; }
        call.resolve();
    }

    @PluginMethod
    public void listen(PluginCall call) {
        VenusDiveService s = VenusDiveService.inst;
        if (s == null || s.agent == null) { call.reject("Turn on Venus Dive in Accessibility settings first."); return; }
        s.agent.startVoice();
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        VenusDiveService s = VenusDiveService.inst;
        if (s != null && s.agent != null) s.agent.stop();
        call.resolve();
    }
}
